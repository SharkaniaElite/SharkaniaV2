-- B06 additive candidate, after publisher and guest SQL. No hosted apply.
-- Only authenticated publisher capabilities can be longer than the old 15s
-- storage admission. Existing signatures, ACLs, live checks and dedup remain.
begin;
alter table marketing_v2_private.measurement_admission_keys
 drop constraint measurement_admission_keys_check,
 add constraint measurement_admission_keys_check check(expires_at>issued_at and expires_at<=issued_at+interval '5 minutes');
alter table marketing_v2_private.publisher_measurement_admissions
 drop constraint publisher_measurement_admissions_check,
 drop constraint publisher_measurement_admissions_check1,
 add constraint publisher_measurement_admissions_check check(expires_at>issued_at and expires_at<=issued_at+interval '5 minutes'),
 add constraint publisher_measurement_admissions_check1 check(retain_until>=expires_at and retain_until<=issued_at+interval '5 minutes');

create or replace function marketing_v2_private.issue_publisher_measurement(
 p_subject uuid,p_session uuid,p_display uuid,p_measurement uuid,p_country text,p_path text,p_meta jsonb,p_scope uuid,p_deadline timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ctx jsonb; ts timestamptz; expires timestamptz; bucket bigint; rate_hash text; scope_hash text; cap uuid; epoch uuid;
begin
 if p_scope is null or p_deadline is null or not isfinite(p_deadline) then return null;end if;
 ctx:=marketing_v2_private.publisher_measurement_context(p_subject,p_session,p_display,p_measurement,p_country,p_path,p_meta);
 if ctx is null then return null;end if;
 ts:=clock_timestamp();expires:=least(p_deadline,(ctx->>'deadline')::timestamptz,ts+interval '5 minutes');
 if expires<=ts+interval '1 second' then return null;end if;
 epoch:=(ctx->>'epoch')::uuid;bucket:=floor(extract(epoch from ts)/60)::bigint;
 -- Per-minute salted-by-time pseudonymous rate key, never a raw session ID.
 rate_hash:=encode(sha256(convert_to(jsonb_build_array(p_session,bucket)::text,'UTF8')),'hex');
 scope_hash:=encode(sha256(convert_to(jsonb_build_array(p_scope,p_session,p_meta->>'placement',p_meta->>'campaignId')::text,'UTF8')),'hex');
 -- One transaction lock per minute protects both actor and overall admission limits.
 -- Conservative pilot limits (24/session/minute, 120 total/minute); fail closed on contention.
 if not pg_try_advisory_xact_lock(1760593041, (bucket%2147483647)::integer) then return null;end if;
 if (select count(*) from marketing_v2_private.publisher_measurement_admissions where rate_bucket=bucket)>=120
 or (select count(*) from marketing_v2_private.publisher_measurement_admissions where rate_bucket=bucket and rate_sha256=rate_hash)>=24 then return null;end if;
 cap:=gen_random_uuid();
 insert into marketing_v2_private.publisher_measurement_admissions(id,binding_sha256,scope_sha256,rate_bucket,rate_sha256,storage_epoch,issued_at,expires_at,retain_until)
 values(cap,encode(sha256(convert_to(jsonb_build_array(cap,p_subject,p_session,p_display,p_measurement,epoch,p_country,p_path,p_meta)::text,'UTF8')),'hex'),
 scope_hash,bucket,rate_hash,epoch,ts,expires,greatest(expires,to_timestamp((bucket+1)*60)))
 on conflict(scope_sha256) do nothing;
 if not found then return null;end if;
 return jsonb_build_object('capability',cap,'expiresAt',to_char(expires at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end$$;

create or replace function marketing_v2_private.record_admitted_measurement(
 p_subject uuid,p_session uuid,p_display_generation uuid,p_measurement_generation uuid,
 p_storage_epoch uuid,p_admission uuid,p_issued timestamptz,p_expires timestamptz,
 p_country text,p_event text,p_selection jsonb
) returns uuid language plpgsql security invoker set search_path='' as $$
declare
 pol marketing_v2_private.measurement_storage_control%rowtype;
 keyrow marketing_v2_private.measurement_admission_keys%rowtype;
 d jsonb; m jsonb; ts timestamptz; commercial_until timestamptz; session_until timestamptz; new_key uuid; sig text; cid uuid; crid uuid; crev integer; rrev integer;
 par text; place text; fam text; dev text; ah text; th text; dest text; eid uuid; imp uuid; inserted uuid;
begin
 if p_subject is null or p_session is null or p_display_generation is null or p_measurement_generation is null
    or p_storage_epoch is null or p_admission is null or p_issued is null or p_expires is null
    or not isfinite(p_issued) or not isfinite(p_expires) or p_expires<=p_issued or p_expires>p_issued+interval '5 minutes'
    or p_country is null or p_country !~ '^[A-Z]{2}$'
    or p_event is null or p_event not in ('partner_promotion_impression','partner_promotion_click','partner_promotion_terms_click')
    or p_selection is null or jsonb_typeof(p_selection)<>'object' then return null;end if;
 -- The older owner-only admission path remains limited to 15 seconds.
 -- Longer capabilities must correspond to an existing publisher admission.
 if p_expires>p_issued+interval '15 seconds' and not exists(
   select 1 from marketing_v2_private.publisher_measurement_admissions a
   where a.id=p_admission and a.storage_epoch=p_storage_epoch and a.issued_at=p_issued and a.expires_at=p_expires
 ) then return null;end if;
 if not (p_selection ?& array['campaignId','creativeId','campaignRevision','creativeRevision','partner','placement','family','device','affiliateHost','termsHost'])
    or p_selection-array['campaignId','creativeId','campaignRevision','creativeRevision','partner','placement','family','device','affiliateHost','termsHost']<>'{}'::jsonb
 then return null;end if;
 if exists(select 1 from jsonb_each(p_selection) e where
    (e.key in ('campaignRevision','creativeRevision') and jsonb_typeof(e.value)<>'number')
    or (e.key not in ('campaignRevision','creativeRevision') and jsonb_typeof(e.value)<>'string')) then return null;end if;
 cid:=(p_selection->>'campaignId')::uuid;crid:=(p_selection->>'creativeId')::uuid;
 crev:=(p_selection->>'campaignRevision')::integer;rrev:=(p_selection->>'creativeRevision')::integer;
 par:=p_selection->>'partner';place:=p_selection->>'placement';fam:=p_selection->>'family';dev:=p_selection->>'device';
 ah:=p_selection->>'affiliateHost';th:=p_selection->>'termsHost';
 if crev<1 or rrev<1 or length(par)>80 or par !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    or dev not in ('desktop','mobile') or length(ah)>253 or length(th)>253
    or ah !~ '^([a-z0-9-]+\.)+[a-z]{2,63}$' or th !~ '^([a-z0-9-]+\.)+[a-z]{2,63}$'
    or not ((place in ('home_featured','home_directory') and fam='home') or
       (place in ('article_mid','article_end') and fam='article') or
       (place='promotion_directory' and fam='promotion_directory')) then return null;end if;
 perform 1 from marketing_v2_private.publication_control where singleton and enabled and not emergency_off for share;
 if not found then return null;end if;
 select * into pol from marketing_v2_private.measurement_storage_control where singleton and enabled and epoch=p_storage_epoch for share;
 if not found then return null;end if;
 perform 1 from marketing_v2_private.consent_policy where purpose in ('commercial_display','commercial_measurement') order by purpose for share;
 perform 1 from marketing_v2_private.consent_state where subject=p_subject and purpose in ('commercial_display','commercial_measurement') order by purpose for share;
 select s.not_after into session_until from auth.sessions s join auth.users u on u.id=s.user_id where s.id=p_session and s.user_id=p_subject
   and not u.is_anonymous and u.deleted_at is null for share of s,u;
 if not found then return null;end if;
 d:=marketing_v2_private.read_consent(p_subject,p_session,'commercial_display');
 m:=marketing_v2_private.read_consent(p_subject,p_session,'commercial_measurement');
 if d is null or m is null or d->>'generation' is distinct from p_display_generation::text
    or m->>'generation' is distinct from p_measurement_generation::text then return null;end if;
 select least(c.ends_at,c.review_due_at,k.legal_review_due_at) into commercial_until from public.marketing_campaigns c
 join public.marketing_creatives r on r.campaign_id=c.id and r.id=crid
 join public.marketing_partners p on p.id=c.partner_id
 join public.marketing_market_permissions k on k.campaign_id=c.id and k.country_code=p_country
 join public.marketing_placements l on l.key=place
 where c.id=cid and c.revision=crev and r.revision=rrev and c.status='approved' and r.approved
 and p.active and p.slug=par and ah=any(p.approved_destination_hosts)
 and c.starts_at<=clock_timestamp() and (c.ends_at>clock_timestamp() or (c.ends_at is null and c.documented_indefinite))
 and c.verified_at<=clock_timestamp() and c.review_due_at>clock_timestamp()
 and k.advertising='allowed' and k.operator_eligible and k.legal_reviewed_at<=clock_timestamp() and k.legal_review_due_at>clock_timestamp()
 and l.enabled and l.family=fam and l.format=r.format and r.device=dev and (not l.desktop_only or dev='desktop')
 for share of c,r,p,k,l;
 if not found then return null;end if;
 ts:=clock_timestamp();
 if ts<p_issued or ts>=p_expires or (d->>'expiresAt')::timestamptz<=ts or (m->>'expiresAt')::timestamptz<=ts
    or (p_event='partner_promotion_impression' and ts-p_issued<interval '1 second') then return null;end if;
 if not exists(select 1 from auth.sessions s join auth.users u on u.id=s.user_id
    where s.id=p_session and s.user_id=p_subject and not u.is_anonymous and u.deleted_at is null
    and (s.not_after is null or s.not_after>ts) and (u.banned_until is null or u.banned_until<=ts)) then return null;end if;
 -- Salted per admission; only a short-lived binding is retained, no subject/session in event rows.
 sig:=encode(sha256(convert_to(jsonb_build_array(p_admission,p_subject,p_session,p_display_generation,p_measurement_generation,p_storage_epoch,p_country,p_selection)::text,'UTF8')),'hex');
 insert into marketing_v2_private.measurement_admission_keys(id,binding_sha256,issued_at,expires_at)
 values(p_admission,sig,p_issued,p_expires) on conflict(id) do nothing returning id into new_key;
 -- A purged binding cannot be re-created while any earlier event for it is retained.
 if new_key is not null and exists(select 1 from marketing_v2_private.measurement_events where admission_id=p_admission) then
  delete from marketing_v2_private.measurement_admission_keys where id=new_key;return null;end if;
 select * into keyrow from marketing_v2_private.measurement_admission_keys where id=p_admission for update;
 if not found or keyrow.binding_sha256<>sig or keyrow.issued_at<>p_issued or keyrow.expires_at<>p_expires then return null;end if;
 ts:=clock_timestamp();
 if ts>=p_expires or (d->>'expiresAt')::timestamptz<=ts or (m->>'expiresAt')::timestamptz<=ts
   or commercial_until is null or commercial_until<=ts or (session_until is not null and session_until<=ts) then return null;end if;
 eid:=gen_random_uuid();dest:=case when p_event='partner_promotion_terms_click' then th else ah end;
 if p_event='partner_promotion_impression' then imp:=eid;
 else select event_id into imp from marketing_v2_private.measurement_events
  where admission_id=p_admission and event_name='partner_promotion_impression' and retain_until>ts;
 end if;
 insert into marketing_v2_private.measurement_events(event_id,admission_id,event_name,occurred_at,retain_until,
 campaign_id,creative_id,campaign_revision,creative_revision,partner,placement,page_family,device_class,destination_host,impression_id)
 values(eid,p_admission,p_event,ts,ts+make_interval(secs=>pol.retain_seconds),cid,crid,crev,rrev,par,place,fam,dev,dest,imp)
 on conflict(admission_id,event_name) do nothing returning event_id into inserted;
 return inserted;
exception when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow then return null;
end$$;

commit;
