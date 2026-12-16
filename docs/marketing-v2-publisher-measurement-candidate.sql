-- B06 review candidate after persisted publisher editorial reads. No hosted apply.
-- Narrow trusted Edge ingress. The browser receives only opaque capabilities.
begin;
create table marketing_v2_private.publisher_measurement_admissions(
 id uuid primary key,
 binding_sha256 text not null check(binding_sha256 ~ '^[a-f0-9]{64}$'),
 scope_sha256 text not null unique check(scope_sha256 ~ '^[a-f0-9]{64}$'),
 rate_bucket bigint not null,
 rate_sha256 text not null check(rate_sha256 ~ '^[a-f0-9]{64}$'),
 storage_epoch uuid not null,
 issued_at timestamptz not null,
 expires_at timestamptz not null,
 retain_until timestamptz not null,
 check(expires_at>issued_at and expires_at<=issued_at+interval '15 seconds'),
 check(retain_until>=expires_at and retain_until<=issued_at+interval '1 minute')
);
create index publisher_admission_rate_idx on marketing_v2_private.publisher_measurement_admissions(rate_bucket,rate_sha256);
create index publisher_admission_retention_idx on marketing_v2_private.publisher_measurement_admissions(retain_until);
alter table marketing_v2_private.publisher_measurement_admissions enable row level security;
revoke all on marketing_v2_private.publisher_measurement_admissions from public,anon,authenticated,service_role;

-- All arguments originate in the authenticated, signed Edge path, not the client.
-- Recheck exact current scope and piece metadata under current DB gates. The Edge
-- additionally re-resolves the complete page (shared caps/dedup) before issue and record.
create function marketing_v2_private.publisher_measurement_context(
 p_subject uuid,p_session uuid,p_display uuid,p_measurement uuid,p_country text,p_path text,p_meta jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare d jsonb; m jsonb; pol marketing_v2_private.measurement_storage_control%rowtype;
 ctx jsonb; snap jsonb; expected jsonb; article_id text; sponsor_id uuid; sponsor_slug text;
 placements text[]; family text; dev text; cid uuid; kid uuid; place text; session_end timestamptz;
begin
 if p_subject is null or p_session is null or p_display is null or p_measurement is null
 or p_country is null or p_country !~ '^[A-Z]{2}$' or p_country in ('XX','ZZ')
 or p_path is null or length(p_path)>512 or p_meta is null or jsonb_typeof(p_meta)<>'object'
 or pg_column_size(p_meta)>8192 then return null;end if;
 cid:=(p_meta->>'campaignId')::uuid;kid:=(p_meta->>'creativeId')::uuid;
 place:=p_meta->>'placement';dev:=p_meta->>'device';
 if cid is null or kid is null or place is null or dev is null or dev not in ('desktop','mobile') then return null;end if;
 perform 1 from marketing_v2_private.publication_control where singleton and enabled and not emergency_off for share;
 if not found then return null;end if;
 select * into pol from marketing_v2_private.measurement_storage_control where singleton and enabled for share;
 if not found then return null;end if;
 perform 1 from marketing_v2_private.consent_policy where purpose in ('commercial_display','commercial_measurement') order by purpose for share;
 perform 1 from marketing_v2_private.consent_state where subject=p_subject and purpose in ('commercial_display','commercial_measurement') order by purpose for share;
 select s.not_after into session_end from auth.sessions s join auth.users u on u.id=s.user_id
 where s.id=p_session and s.user_id=p_subject and not u.is_anonymous and u.deleted_at is null for share of s,u;
 if not found then return null;end if;
 d:=marketing_v2_private.read_consent(p_subject,p_session,'commercial_display');
 m:=marketing_v2_private.read_consent(p_subject,p_session,'commercial_measurement');
 if d is null or m is null or d->>'generation' is distinct from p_display::text or m->>'generation' is distinct from p_measurement::text then return null;end if;
 if p_path='/' then family:='home';placements:=array['home_featured','home_directory'];
 elsif p_path='/promociones' then family:='promotion_directory';placements:=array['promotion_directory'];
 elsif p_path ~ '^/(noticias|blog)/[a-z0-9]+(-[a-z0-9]+)*$' then
  family:='article';
  -- The existing rule writer locks the article first; re-resolve after lock.
  perform 1 from public.blog_posts b where b.slug=split_part(p_path,'/',3) for share;
  ctx:=marketing_v2_private.read_publisher_content(p_path);
  if ctx is null then return null;end if;
  article_id:=ctx->>'contentId';
  sponsor_id:=(ctx->'sponsorship'->>'partnerId')::uuid;
  sponsor_slug:=ctx->'sponsorship'->>'partnerSlug';
  placements:=case when ctx->>'articleLength'='short' then array['article_end'] else array['article_mid','article_end'] end;
 else return null;end if;
 if not place=any(placements) then return null;end if;
 -- Current records, same row locks used by the storage layer. No write grants.
 perform 1 from public.marketing_campaigns c join public.marketing_creatives k on k.campaign_id=c.id and k.id=kid
 join public.marketing_partners p on p.id=c.partner_id
 join public.marketing_market_permissions mkt on mkt.campaign_id=c.id and mkt.country_code=p_country
 join public.marketing_placements l on l.key=place
 where c.id=cid for share of c,k,p,mkt,l;
 if not found then return null;end if;
 perform 1 from public.marketing_assignments a where a.placement_key=any(placements)
  and (a.content_id is null or a.content_id=article_id) order by a.id for share;
 snap:=marketing_v2_private.read_publisher_snapshot(p_country,18,dev,placements,article_id,null,sponsor_id,sponsor_slug);
 if snap is null then return null;end if;
 select jsonb_build_object('campaignId',c->>'id','creativeId',k->>'id','campaignRevision',c->'revision',
  'creativeRevision',k->'revision','partner',p->>'slug','placement',place,'family',family,'device',dev,
  'destinationUrl',k->'publisherEditorial'->>'destinationUrl','sourceUrl',k->'publisherEditorial'->>'sourceUrl',
  'affiliateHost',lower(substring(k->'publisherEditorial'->>'destinationUrl' from '^https://([A-Za-z0-9.-]+)(?:[/?#]|$)')),
  'termsHost',lower(substring(k->'publisherEditorial'->>'sourceUrl' from '^https://([A-Za-z0-9.-]+)(?:[/?#]|$)')))
 into expected
 from jsonb_array_elements(snap->'campaigns') c
 join jsonb_array_elements(snap->'partners') p on p->>'id'=c->>'partnerId'
 join jsonb_array_elements(snap->'creatives') k on k->>'campaignId'=c->>'id'
 where c->>'id'=cid::text and k->>'id'=kid::text
 and exists(select 1 from jsonb_array_elements(snap->'assignments') a
  where a->>'campaignId'=cid::text and a->>'placement'=place and a->>'creativeId'=kid::text)
 and (p->'approvedDestinationHosts') ? lower(substring(k->'publisherEditorial'->>'destinationUrl' from '^https://([A-Za-z0-9.-]+)(?:[/?#]|$)'));
 if expected is null or expected<>p_meta or expected->>'affiliateHost' is null or expected->>'termsHost' is null then return null;end if;
 return jsonb_build_object('epoch',pol.epoch,'deadline',least((d->>'expiresAt')::timestamptz,(m->>'expiresAt')::timestamptz,session_end));
exception when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow then return null;
end$$;
revoke all on function marketing_v2_private.publisher_measurement_context(uuid,uuid,uuid,uuid,text,text,jsonb) from public,anon,authenticated,service_role;

create function marketing_v2_private.issue_publisher_measurement(
 p_subject uuid,p_session uuid,p_display uuid,p_measurement uuid,p_country text,p_path text,p_meta jsonb,p_scope uuid,p_deadline timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ctx jsonb; ts timestamptz; expires timestamptz; bucket bigint; rate_hash text; scope_hash text; cap uuid; epoch uuid;
begin
 if p_scope is null or p_deadline is null or not isfinite(p_deadline) then return null;end if;
 ctx:=marketing_v2_private.publisher_measurement_context(p_subject,p_session,p_display,p_measurement,p_country,p_path,p_meta);
 if ctx is null then return null;end if;
 ts:=clock_timestamp();expires:=least(p_deadline,(ctx->>'deadline')::timestamptz,ts+interval '15 seconds');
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
revoke all on function marketing_v2_private.issue_publisher_measurement(uuid,uuid,uuid,uuid,text,text,jsonb,uuid,timestamptz) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.issue_publisher_measurement(uuid,uuid,uuid,uuid,text,text,jsonb,uuid,timestamptz) to service_role;
create function public.marketing_issue_publisher_measurement(
 p_subject uuid,p_session uuid,p_display uuid,p_measurement uuid,p_country text,p_path text,p_meta jsonb,p_scope uuid,p_deadline timestamptz)
returns jsonb language sql security invoker set search_path='' as $$
 select marketing_v2_private.issue_publisher_measurement(p_subject,p_session,p_display,p_measurement,p_country,p_path,p_meta,p_scope,p_deadline)
$$;
revoke all on function public.marketing_issue_publisher_measurement(uuid,uuid,uuid,uuid,text,text,jsonb,uuid,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.marketing_issue_publisher_measurement(uuid,uuid,uuid,uuid,text,text,jsonb,uuid,timestamptz) to service_role;

create function marketing_v2_private.record_publisher_measurement(
 p_subject uuid,p_session uuid,p_display uuid,p_measurement uuid,p_country text,p_path text,p_meta jsonb,p_capability uuid,p_event text)
returns boolean language plpgsql security definer set search_path='' as $$
declare ctx jsonb; a marketing_v2_private.publisher_measurement_admissions%rowtype; sig text;
begin
 if p_capability is null or p_event is null or p_event not in ('partner_promotion_impression','partner_promotion_click','partner_promotion_terms_click') then return false;end if;
 ctx:=marketing_v2_private.publisher_measurement_context(p_subject,p_session,p_display,p_measurement,p_country,p_path,p_meta);
 if ctx is null then return false;end if;
 select * into a from marketing_v2_private.publisher_measurement_admissions where id=p_capability and expires_at>clock_timestamp() for update;
 if not found or a.storage_epoch::text is distinct from ctx->>'epoch' then return false;end if;
 sig:=encode(sha256(convert_to(jsonb_build_array(a.id,p_subject,p_session,p_display,p_measurement,a.storage_epoch,p_country,p_path,p_meta)::text,'UTF8')),'hex');
 if a.binding_sha256<>sig then return false;end if;
 return marketing_v2_private.record_admitted_measurement(p_subject,p_session,p_display,p_measurement,a.storage_epoch,a.id,a.issued_at,a.expires_at,
 p_country,p_event,p_meta-array['destinationUrl','sourceUrl']) is not null;
end$$;
revoke all on function marketing_v2_private.record_publisher_measurement(uuid,uuid,uuid,uuid,text,text,jsonb,uuid,text) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.record_publisher_measurement(uuid,uuid,uuid,uuid,text,text,jsonb,uuid,text) to service_role;
create function public.marketing_record_publisher_measurement(
 p_subject uuid,p_session uuid,p_display uuid,p_measurement uuid,p_country text,p_path text,p_meta jsonb,p_capability uuid,p_event text)
returns boolean language sql security invoker set search_path='' as $$
 select marketing_v2_private.record_publisher_measurement(p_subject,p_session,p_display,p_measurement,p_country,p_path,p_meta,p_capability,p_event)
$$;
revoke all on function public.marketing_record_publisher_measurement(uuid,uuid,uuid,uuid,text,text,jsonb,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.marketing_record_publisher_measurement(uuid,uuid,uuid,uuid,text,text,jsonb,uuid,text) to service_role;

create function marketing_v2_private.purge_expired_publisher_admissions(p_limit integer) returns integer
language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 if p_limit is null or p_limit not between 1 and 500 then raise exception 'invalid retention batch';end if;
 with expired as (select id from marketing_v2_private.publisher_measurement_admissions where retain_until<=clock_timestamp()
 order by retain_until,id limit p_limit for update skip locked)
 delete from marketing_v2_private.publisher_measurement_admissions a using expired x where a.id=x.id;
 get diagnostics n=row_count;return n;
end$$;
revoke all on function marketing_v2_private.purge_expired_publisher_admissions(integer) from public,anon,authenticated,service_role;

-- Owner-only bounded cleanup, independent of the publication switch.
-- A schedule must be authorized and installed separately; this creates no job.
create function marketing_v2_private.run_publisher_retention() returns jsonb
language plpgsql security invoker set search_path='' as $$
declare started timestamptz:=clock_timestamp(); batch integer; c integer; a integer; e jsonb;
 nc integer:=0; na integer:=0; ne integer:=0; nk integer:=0; backlog boolean;
begin
 if not pg_try_advisory_xact_lock(1760593041,2147483647) then return jsonb_build_object('busy',true);end if;
 for batch in 1..4 loop
  c:=marketing_v2_private.purge_expired_consent(500);
  e:=marketing_v2_private.purge_expired_measurement(500);
  a:=marketing_v2_private.purge_expired_publisher_admissions(500);
  nc:=nc+c;na:=na+a;ne:=ne+(e->>'events')::integer;nk:=nk+(e->>'admissionKeys')::integer;
  exit when (c<500 and a<500 and (e->>'events')::integer<500 and (e->>'admissionKeys')::integer<500)
    or clock_timestamp()-started>=interval '20 seconds';
 end loop;
 backlog:=exists(select 1 from marketing_v2_private.consent_state where retain_until<=clock_timestamp())
  or exists(select 1 from marketing_v2_private.measurement_events where retain_until<=clock_timestamp())
  or exists(select 1 from marketing_v2_private.measurement_admission_keys where expires_at<=clock_timestamp())
  or exists(select 1 from marketing_v2_private.publisher_measurement_admissions where retain_until<=clock_timestamp());
 if backlog then raise warning 'B06 retention backlog remains; check capacity and failed runs';end if;
 return jsonb_build_object('consent',nc,'events',ne,'admissionKeys',nk,'publisherAdmissions',na,'backlog',backlog);
end$$;
revoke all on function marketing_v2_private.run_publisher_retention() from public,anon,authenticated,service_role;
commit;
