-- B06 REVIEW CANDIDATE: durable private storage, not a production migration.
-- Requires a trusted integrated admission source. No API role may invoke this layer.
-- Technical retention policy approved in 0DY; no grants, scheduler, event ingress or publication enablement.
begin;
create table marketing_v2_private.measurement_storage_control(
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 epoch uuid not null default gen_random_uuid(),
 retain_seconds integer check(retain_seconds between 60 and 31536000),
 check(not enabled or retain_seconds is not null)
);
insert into marketing_v2_private.measurement_storage_control(singleton) values(true);
create trigger measurement_storage_epoch before update on marketing_v2_private.measurement_storage_control
for each row execute function marketing_v2_private.rotate_consent_policy_epoch();

-- A short-lived, per-capability binding, never a raw session or subject identifier.
-- The trusted issuer still owns navigation-scope uniqueness and the actual expiry.
create table marketing_v2_private.measurement_admission_keys(
 id uuid primary key,
 binding_sha256 text not null check(binding_sha256 ~ '^[a-f0-9]{64}$'),
 issued_at timestamptz not null,
 expires_at timestamptz not null,
 check(expires_at>issued_at and expires_at<=issued_at+interval '15 seconds')
);
create index measurement_admission_expiry_idx on marketing_v2_private.measurement_admission_keys(expires_at);
create table marketing_v2_private.measurement_events(
 event_id uuid primary key,
 admission_id uuid not null,
 event_name text not null check(event_name in ('partner_promotion_impression','partner_promotion_click','partner_promotion_terms_click')),
 occurred_at timestamptz not null,
 retain_until timestamptz not null check(retain_until>occurred_at),
 campaign_id uuid not null, creative_id uuid not null,
 campaign_revision integer not null check(campaign_revision>0), creative_revision integer not null check(creative_revision>0),
 partner text not null check(length(partner)<=80 and partner ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
 placement text not null, page_family text not null,
 device_class text not null check(device_class in ('desktop','mobile')),
 destination_host text not null check(length(destination_host)<=253 and destination_host ~ '^([a-z0-9-]+\.)+[a-z]{2,63}$'),
 impression_id uuid,
 check((placement in ('home_featured','home_directory') and page_family='home') or
       (placement in ('article_mid','article_end') and page_family='article') or
       (placement='promotion_directory' and page_family='promotion_directory')),
 check(event_name<>'partner_promotion_impression' or impression_id is not distinct from event_id),
 unique(admission_id,event_name)
);
create index measurement_events_expiry_idx on marketing_v2_private.measurement_events(retain_until);
create index measurement_events_cohort_idx on marketing_v2_private.measurement_events(occurred_at,campaign_id,placement);
alter table marketing_v2_private.measurement_storage_control enable row level security;
alter table marketing_v2_private.measurement_admission_keys enable row level security;
alter table marketing_v2_private.measurement_events enable row level security;
revoke all on marketing_v2_private.measurement_storage_control,marketing_v2_private.measurement_admission_keys,marketing_v2_private.measurement_events from public,anon,authenticated,service_role;

-- Owner-only storage operation, not an authorization endpoint. The future server must
-- re-resolve actual audience, exact selection/assignment, destination, visibility,
-- navigation scope, bot/rate controls and authenticated capability before calling it.
-- Current DB controls, consent, session, market and revisions are additional checks.
create function marketing_v2_private.record_admitted_measurement(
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
    or not isfinite(p_issued) or not isfinite(p_expires) or p_expires<=p_issued or p_expires>p_issued+interval '15 seconds'
    or p_country is null or p_country !~ '^[A-Z]{2}$'
    or p_event is null or p_event not in ('partner_promotion_impression','partner_promotion_click','partner_promotion_terms_click')
    or p_selection is null or jsonb_typeof(p_selection)<>'object' then return null;end if;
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
revoke all on function marketing_v2_private.record_admitted_measurement(uuid,uuid,uuid,uuid,uuid,uuid,timestamptz,timestamptz,text,text,jsonb) from public,anon,authenticated,service_role;

-- Owner-only bounded cleanup. No scheduler. Reporting must ignore expired rows.
create function marketing_v2_private.purge_expired_measurement(p_limit integer) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare n integer;k integer;
begin
 if p_limit is null or p_limit not between 1 and 500 then raise exception 'invalid retention batch';end if;
 with expired as (select event_id from marketing_v2_private.measurement_events where retain_until<=clock_timestamp()
  order by retain_until,event_id limit p_limit for update skip locked)
 delete from marketing_v2_private.measurement_events e using expired x where e.event_id=x.event_id;
 get diagnostics n=row_count;
 with expired as (select id from marketing_v2_private.measurement_admission_keys where expires_at<=clock_timestamp()
  order by expires_at,id limit p_limit for update skip locked)
 delete from marketing_v2_private.measurement_admission_keys e using expired x where e.id=x.id;
 get diagnostics k=row_count;
 return jsonb_build_object('events',n,'admissionKeys',k);
end$$;
revoke all on function marketing_v2_private.purge_expired_measurement(integer) from public,anon,authenticated,service_role;

-- 0DY: owner-approved technical policy ceilings. No notice/version or purpose enabled.
-- Shorter durations remain possible for isolated QA or stricter retention.
alter table marketing_v2_private.consent_policy
 add constraint consent_ttl_b06_max check(ttl_seconds<=86400),
 add constraint consent_retention_b06_max check(retain_seconds<=2592000),
 alter column ttl_seconds set default 86400,
 alter column retain_seconds set default 2592000;
update marketing_v2_private.consent_policy
 set ttl_seconds=coalesce(ttl_seconds,86400),retain_seconds=coalesce(retain_seconds,2592000)
 where not enabled and (ttl_seconds is null or retain_seconds is null);
alter table marketing_v2_private.measurement_storage_control
 add constraint measurement_retention_b06_max check(retain_seconds<=2592000),
 alter column retain_seconds set default 2592000;
update marketing_v2_private.measurement_storage_control set retain_seconds=2592000
 where singleton and not enabled and retain_seconds is null;

-- Private on-demand cohort report. Not an API, no raw identifiers returned.
-- UTC instants, half-open window, comparable affiliate click within five minutes.
-- Expired rows excluded even if a cleanup run has not happened yet.
create function marketing_v2_private.report_measurement(p_from timestamptz,p_to timestamptz)
returns table(campaign_id uuid,placement text,impressions bigint,qualified_clicks bigint,
 other_clicks bigint,terms_clicks bigint,ctr numeric)
language plpgsql stable security invoker set search_path='' as $$
begin
 if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to)
    or p_from>=p_to or p_to-p_from>interval '720 hours'
    or p_from<statement_timestamp()-interval '720 hours' then
  raise exception 'invalid report window';
 end if;
 return query
 with kept as materialized (
  select e.* from marketing_v2_private.measurement_events e
  where e.retain_until>statement_timestamp() and e.occurred_at<=statement_timestamp()
    and e.occurred_at>=p_from-interval '5 minutes' and e.occurred_at<p_to+interval '5 minutes'
 ), matched as (
  select c.event_id,i.event_id as impression_event,i.occurred_at as impression_time
  from kept c left join kept i on i.event_id=c.impression_id
    and i.event_name='partner_promotion_impression' and i.impression_id=i.event_id
    and i.admission_id=c.admission_id and i.campaign_id=c.campaign_id and i.creative_id=c.creative_id
    and i.campaign_revision=c.campaign_revision and i.creative_revision=c.creative_revision
    and i.partner=c.partner and i.placement=c.placement and i.page_family=c.page_family
    and i.device_class=c.device_class and i.destination_host=c.destination_host
    and c.occurred_at>=i.occurred_at and c.occurred_at<=i.occurred_at+interval '5 minutes'
  where c.event_name='partner_promotion_click'
 ), counts as (
  select e.campaign_id,e.placement,
   count(*) filter(where e.event_name='partner_promotion_impression' and e.occurred_at>=p_from and e.occurred_at<p_to) as n_i,
   count(distinct m.impression_event) filter(where m.impression_time>=p_from and m.impression_time<p_to) as n_q,
   count(*) filter(where e.event_name='partner_promotion_click' and m.impression_event is null and e.occurred_at>=p_from and e.occurred_at<p_to) as n_o,
   count(*) filter(where e.event_name='partner_promotion_terms_click' and e.occurred_at>=p_from and e.occurred_at<p_to) as n_t
  from kept e left join matched m on m.event_id=e.event_id group by e.campaign_id,e.placement
 )
 select c.campaign_id,c.placement,c.n_i,c.n_q,c.n_o,c.n_t,
  c.n_q::numeric/nullif(c.n_i,0) from counts c
 where c.n_i+c.n_q+c.n_o+c.n_t>0 order by c.campaign_id,c.placement;
end$$;
revoke all on function marketing_v2_private.report_measurement(timestamptz,timestamptz) from public,anon,authenticated,service_role;

-- Narrow read-only administrator RPC. No event rows, subject/session identifiers,
-- arbitrary SQL, owner credential or access to the private report function.
create function marketing_v2_private.admin_measurement_report(p_days integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid(); ts timestamptz:=statement_timestamp(); result jsonb;
begin
 if a is null or marketing_v2_private.consent_current_session() is null then
  raise exception 'Live admin session required' using errcode='42501';
 end if;
 perform 1 from public.profiles where id=a and role='super_admin' for share;
 if not found then raise exception 'Super admin required' using errcode='42501';end if;
 if p_days is null or p_days not in (7,30) then raise exception 'Invalid report period' using errcode='22023';end if;
 select coalesce(jsonb_agg(to_jsonb(r) order by r.campaign_id,r.placement),'[]'::jsonb) into result
 from (select * from marketing_v2_private.report_measurement(ts-make_interval(hours=>p_days*24),ts) limit 501) r;
 if jsonb_array_length(result)>500 then raise exception 'Report row limit' using errcode='54000';end if;
 return jsonb_build_object('days',p_days,'rows',result);
end$$;
revoke all on function marketing_v2_private.admin_measurement_report(integer) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.admin_measurement_report(integer) to authenticated;
create function public.marketing_admin_measurement_report(p_days integer)
returns jsonb language sql security invoker set search_path='' as $$
 select marketing_v2_private.admin_measurement_report(p_days)
$$;
revoke all on function public.marketing_admin_measurement_report(integer) from public,anon,authenticated,service_role;
grant execute on function public.marketing_admin_measurement_report(integer) to authenticated;
commit;
