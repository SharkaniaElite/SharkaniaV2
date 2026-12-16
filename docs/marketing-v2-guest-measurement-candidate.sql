-- B06 guest measurement review candidate; never apply before end-to-end QA.
-- Separate explicit per-banner permission; no Auth subjects, IPs, cookies or persistent visitor ID.
begin;
create table marketing_v2_private.guest_measurement_policy(
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false, epoch uuid not null default gen_random_uuid(),
 version text not null check(length(version) between 1 and 80),
 notice_sha256 text not null check(notice_sha256 ~ '^[a-f0-9]{64}$')
);
insert into marketing_v2_private.guest_measurement_policy(singleton,version,notice_sha256)
values(true,'guest-measurement-es-v1',encode(sha256(convert_to('Autorizo a Sharkania a registrar, durante un máximo de 5 minutos en esta visita, la visualización y los clics de este anuncio para estadísticas de campaña. No se crea una cuenta ni un identificador publicitario persistente. Los registros mínimos de medición y autorización se conservan hasta 30 días. Puedo retirar la autorización en este anuncio; los eventos ya registrados se conservan según esa política. Rechazar no impide ver el anuncio ni navegar.','UTF8')),'hex'));
create trigger guest_measurement_policy_epoch before update on marketing_v2_private.guest_measurement_policy
for each row execute function marketing_v2_private.rotate_consent_policy_epoch();
create table marketing_v2_private.guest_measurement_admissions(
 id uuid primary key,
 capability_sha256 text not null unique check(capability_sha256 ~ '^[a-f0-9]{64}$'),
 scope_sha256 text not null unique check(scope_sha256 ~ '^[a-f0-9]{64}$'),
 binding_sha256 text not null check(binding_sha256 ~ '^[a-f0-9]{64}$'),
 storage_epoch uuid not null, policy_epoch uuid not null,
 notice_version text not null, notice_sha256 text not null check(notice_sha256 ~ '^[a-f0-9]{64}$'),
 issued_at timestamptz not null, expires_at timestamptz not null,
 revoked_at timestamptz,
 check(expires_at>issued_at and expires_at<=issued_at+interval '5 minutes')
);
create index guest_measurement_expiry_idx on marketing_v2_private.guest_measurement_admissions(expires_at);
-- Only when a genuine event is admitted: minimal consent evidence, no capability/scope hashes.
create table marketing_v2_private.guest_measurement_receipts(
 admission_id uuid primary key,
 notice_version text not null, notice_sha256 text not null check(notice_sha256 ~ '^[a-f0-9]{64}$'),
 granted_at timestamptz not null, withdrawn_at timestamptz,
 retain_until timestamptz not null check(retain_until>granted_at and retain_until<=granted_at+interval '30 days')
);
create index guest_measurement_receipts_expiry_idx on marketing_v2_private.guest_measurement_receipts(retain_until);
alter table marketing_v2_private.guest_measurement_policy enable row level security;
alter table marketing_v2_private.guest_measurement_admissions enable row level security;
alter table marketing_v2_private.guest_measurement_receipts enable row level security;
revoke all on marketing_v2_private.guest_measurement_policy,marketing_v2_private.guest_measurement_admissions,marketing_v2_private.guest_measurement_receipts from public,anon,authenticated,service_role;

-- Exact current publisher snapshot under locks, as in the authenticated path.
create function marketing_v2_private.guest_measurement_context(p_country text,p_path text,p_meta jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare pol marketing_v2_private.measurement_storage_control%rowtype; gp marketing_v2_private.guest_measurement_policy%rowtype;
 ctx jsonb; snap jsonb; expected jsonb; article_id text; sponsor_id uuid; sponsor_slug text;
 placements text[]; family text; dev text; cid uuid; kid uuid; place text;
begin
 if p_country is null or p_country !~ '^[A-Z]{2}$' or p_country in ('XX','ZZ')
 or p_path is null or length(p_path)>512 or p_meta is null or jsonb_typeof(p_meta)<>'object'
 or pg_column_size(p_meta)>8192 then return null;end if;
 cid:=(p_meta->>'campaignId')::uuid;kid:=(p_meta->>'creativeId')::uuid;
 place:=p_meta->>'placement';dev:=p_meta->>'device';
 if cid is null or kid is null or place is null or dev is null or dev not in ('desktop','mobile') then return null;end if;
 perform 1 from marketing_v2_private.publication_control where singleton and enabled and not emergency_off for share;
 if not found then return null;end if;
 select * into pol from marketing_v2_private.measurement_storage_control where singleton and enabled for share;
 if not found then return null;end if;
 select * into gp from marketing_v2_private.guest_measurement_policy where singleton and enabled for share;
 if not found then return null;end if;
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
 return jsonb_build_object('epoch',pol.epoch,'policyEpoch',gp.epoch,'version',gp.version,'noticeSha256',gp.notice_sha256,'retainSeconds',pol.retain_seconds);
exception when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow then return null;
end$$;
revoke all on function marketing_v2_private.guest_measurement_context(text,text,jsonb) from public,anon,authenticated,service_role;

create function marketing_v2_private.issue_guest_measurement(p_country text,p_path text,p_meta jsonb,p_scope uuid,p_version text,p_notice_sha256 text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ctx jsonb; ts timestamptz; expires timestamptz; bucket bigint; rate_hash text; scope_hash text; cap uuid; aid uuid; se uuid; pe uuid; sig text;
begin
 if p_scope is null or p_version is null or p_notice_sha256 is null then return null;end if;
 ctx:=marketing_v2_private.guest_measurement_context(p_country,p_path,p_meta);
 if ctx is null or ctx->>'version'<>p_version or ctx->>'noticeSha256'<>p_notice_sha256 then return null;end if;
 ts:=clock_timestamp();expires:=ts+interval '5 minutes';bucket:=floor(extract(epoch from ts)/60)::bigint;
 se:=(ctx->>'epoch')::uuid;pe:=(ctx->>'policyEpoch')::uuid;cap:=gen_random_uuid();aid:=gen_random_uuid();
 scope_hash:=encode(sha256(convert_to(jsonb_build_array('guest-v1',p_scope,p_meta->>'placement',p_meta->>'campaignId')::text,'UTF8')),'hex');
 rate_hash:=encode(sha256(convert_to(jsonb_build_array('guest-v1',p_scope,bucket)::text,'UTF8')),'hex');
 sig:=encode(sha256(convert_to(jsonb_build_array(aid,se,pe,p_country,p_path,p_meta)::text,'UTF8')),'hex');
 -- Use the existing shared global transactional ceiling, including authenticated admissions.
 if not pg_try_advisory_xact_lock(1760593041,(bucket%2147483647)::integer) then return null;end if;
 if (select count(*) from marketing_v2_private.publisher_measurement_admissions where rate_bucket=bucket)>=120
 or (select count(*) from marketing_v2_private.publisher_measurement_admissions where rate_bucket=bucket and rate_sha256=rate_hash)>=24 then return null;end if;
 insert into marketing_v2_private.guest_measurement_admissions(id,capability_sha256,scope_sha256,binding_sha256,storage_epoch,policy_epoch,notice_version,notice_sha256,issued_at,expires_at)
 values(aid,encode(sha256(convert_to(cap::text,'UTF8')),'hex'),scope_hash,sig,se,pe,p_version,p_notice_sha256,ts,expires)
 on conflict(scope_sha256) do nothing;
 if not found then return null;end if;
 -- Reservation only; not an authenticated capability. Its binding never authorizes an Auth event.
 insert into marketing_v2_private.publisher_measurement_admissions(id,binding_sha256,scope_sha256,rate_bucket,rate_sha256,storage_epoch,issued_at,expires_at,retain_until)
 values(aid,sig,scope_hash,bucket,rate_hash,se,ts,ts+interval '15 seconds',greatest(ts+interval '15 seconds',to_timestamp((bucket+1)*60)));
 return jsonb_build_object('capability',cap,'expiresAt',to_char(expires at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end$$;
revoke all on function marketing_v2_private.issue_guest_measurement(text,text,jsonb,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.issue_guest_measurement(text,text,jsonb,uuid,text,text) to service_role;
create function public.marketing_issue_guest_measurement(p_country text,p_path text,p_meta jsonb,p_scope uuid,p_version text,p_notice_sha256 text)
returns jsonb language sql security invoker set search_path='' as $$
 select marketing_v2_private.issue_guest_measurement(p_country,p_path,p_meta,p_scope,p_version,p_notice_sha256)
$$;
revoke all on function public.marketing_issue_guest_measurement(text,text,jsonb,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.marketing_issue_guest_measurement(text,text,jsonb,uuid,text,text) to service_role;

create function marketing_v2_private.record_guest_measurement(p_country text,p_path text,p_meta jsonb,p_capability uuid,p_event text)
returns boolean language plpgsql security definer set search_path='' as $$
declare ctx jsonb; a marketing_v2_private.guest_measurement_admissions%rowtype; ts timestamptz; expiry timestamptz; sig text; eid uuid; imp uuid; inserted uuid; dest text;
begin
 if p_capability is null or p_event is null or p_event not in ('partner_promotion_impression','partner_promotion_click','partner_promotion_terms_click') then return false;end if;
 ctx:=marketing_v2_private.guest_measurement_context(p_country,p_path,p_meta);
 if ctx is null then return false;end if;
 select * into a from marketing_v2_private.guest_measurement_admissions where capability_sha256=encode(sha256(convert_to(p_capability::text,'UTF8')),'hex') for update;
 if not found or a.revoked_at is not null or a.storage_epoch::text<>ctx->>'epoch' or a.policy_epoch::text<>ctx->>'policyEpoch' then return false;end if;
 sig:=encode(sha256(convert_to(jsonb_build_array(a.id,a.storage_epoch,a.policy_epoch,p_country,p_path,p_meta)::text,'UTF8')),'hex');
 ts:=clock_timestamp();
 if sig<>a.binding_sha256 or ts>=a.expires_at or ts<a.issued_at or (p_event='partner_promotion_impression' and ts-a.issued_at<interval '1 second') then return false;end if;
 expiry:=a.issued_at+make_interval(secs=>(ctx->>'retainSeconds')::integer);
 if expiry<=ts then return false;end if;
 eid:=gen_random_uuid();dest:=case when p_event='partner_promotion_terms_click' then p_meta->>'termsHost' else p_meta->>'affiliateHost' end;
 if p_event='partner_promotion_impression' then imp:=eid;
 else select event_id into imp from marketing_v2_private.measurement_events where admission_id=a.id and event_name='partner_promotion_impression' and retain_until>ts;
 end if;
 insert into marketing_v2_private.measurement_events(event_id,admission_id,event_name,occurred_at,retain_until,campaign_id,creative_id,campaign_revision,creative_revision,partner,placement,page_family,device_class,destination_host,impression_id)
 values(eid,a.id,p_event,ts,expiry,(p_meta->>'campaignId')::uuid,(p_meta->>'creativeId')::uuid,(p_meta->>'campaignRevision')::integer,(p_meta->>'creativeRevision')::integer,p_meta->>'partner',p_meta->>'placement',p_meta->>'family',p_meta->>'device',dest,imp)
 on conflict(admission_id,event_name) do nothing returning event_id into inserted;
 if inserted is null then return false;end if;
 insert into marketing_v2_private.guest_measurement_receipts(admission_id,notice_version,notice_sha256,granted_at,retain_until)
 values(a.id,a.notice_version,a.notice_sha256,a.issued_at,expiry) on conflict(admission_id) do nothing;
 return true;
end$$;
revoke all on function marketing_v2_private.record_guest_measurement(text,text,jsonb,uuid,text) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.record_guest_measurement(text,text,jsonb,uuid,text) to service_role;
create function public.marketing_record_guest_measurement(p_country text,p_path text,p_meta jsonb,p_capability uuid,p_event text)
returns boolean language sql security invoker set search_path='' as $$
 select marketing_v2_private.record_guest_measurement(p_country,p_path,p_meta,p_capability,p_event)
$$;
revoke all on function public.marketing_record_guest_measurement(text,text,jsonb,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.marketing_record_guest_measurement(text,text,jsonb,uuid,text) to service_role;

-- Withdrawal needs only the opaque capability, even if selection, policy or country changed.
create function marketing_v2_private.withdraw_guest_measurement(p_capability uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare aid uuid; ts timestamptz:=clock_timestamp();
begin
 if p_capability is null then return false;end if;
 update marketing_v2_private.guest_measurement_admissions set revoked_at=coalesce(revoked_at,ts)
 where capability_sha256=encode(sha256(convert_to(p_capability::text,'UTF8')),'hex') returning id into aid;
 if not found then return false;end if;
 update marketing_v2_private.guest_measurement_receipts set withdrawn_at=coalesce(withdrawn_at,ts) where admission_id=aid;
 return true;
end$$;
revoke all on function marketing_v2_private.withdraw_guest_measurement(uuid) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.withdraw_guest_measurement(uuid) to service_role;
create function public.marketing_withdraw_guest_measurement(p_capability uuid)
returns boolean language sql security invoker set search_path='' as $$
 select marketing_v2_private.withdraw_guest_measurement(p_capability)
$$;
revoke all on function public.marketing_withdraw_guest_measurement(uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketing_withdraw_guest_measurement(uuid) to service_role;

create function marketing_v2_private.purge_guest_measurement(p_limit integer,p_receipts boolean)
returns integer language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 if p_limit is null or p_limit not between 1 and 500 or p_receipts is null then raise exception 'invalid retention batch';end if;
 if p_receipts then
  with expired as (select admission_id from marketing_v2_private.guest_measurement_receipts where retain_until<=clock_timestamp() order by retain_until,admission_id limit p_limit for update skip locked)
  delete from marketing_v2_private.guest_measurement_receipts a using expired x where a.admission_id=x.admission_id;
 else
  with expired as (select id from marketing_v2_private.guest_measurement_admissions where expires_at<=clock_timestamp() order by expires_at,id limit p_limit for update skip locked)
  delete from marketing_v2_private.guest_measurement_admissions a using expired x where a.id=x.id;
 end if;
 get diagnostics n=row_count;return n;
end$$;
revoke all on function marketing_v2_private.purge_guest_measurement(integer,boolean) from public,anon,authenticated,service_role;
create or replace function marketing_v2_private.run_publisher_retention() returns jsonb
language plpgsql security invoker set search_path='' as $$
declare started timestamptz:=clock_timestamp(); batch integer; c integer; a integer; g integer; r integer; e jsonb;
 nc integer:=0; na integer:=0; ne integer:=0; nk integer:=0; ng integer:=0; nr integer:=0; backlog boolean;
begin
 if not pg_try_advisory_xact_lock(1760593041,2147483647) then return jsonb_build_object('busy',true);end if;
 for batch in 1..4 loop
  c:=marketing_v2_private.purge_expired_consent(500);
  e:=marketing_v2_private.purge_expired_measurement(500);
  a:=marketing_v2_private.purge_expired_publisher_admissions(500);
  g:=marketing_v2_private.purge_guest_measurement(500,false);
  r:=marketing_v2_private.purge_guest_measurement(500,true);
  ng:=ng+g;nr:=nr+r;
  nc:=nc+c;na:=na+a;ne:=ne+(e->>'events')::integer;nk:=nk+(e->>'admissionKeys')::integer;
  exit when (c<500 and a<500 and g<500 and r<500 and (e->>'events')::integer<500 and (e->>'admissionKeys')::integer<500)
    or clock_timestamp()-started>=interval '20 seconds';
 end loop;
 backlog:=exists(select 1 from marketing_v2_private.consent_state where retain_until<=clock_timestamp())
  or exists(select 1 from marketing_v2_private.measurement_events where retain_until<=clock_timestamp())
  or exists(select 1 from marketing_v2_private.measurement_admission_keys where expires_at<=clock_timestamp())
  or exists(select 1 from marketing_v2_private.publisher_measurement_admissions where retain_until<=clock_timestamp())
  or exists(select 1 from marketing_v2_private.guest_measurement_admissions where expires_at<=clock_timestamp())
  or exists(select 1 from marketing_v2_private.guest_measurement_receipts where retain_until<=clock_timestamp());
 if backlog then raise warning 'B06 retention backlog remains; check capacity and failed runs';end if;
 return jsonb_build_object('consent',nc,'events',ne,'admissionKeys',nk,'publisherAdmissions',na,'guestAdmissions',ng,'guestReceipts',nr,'backlog',backlog);
end$$;
revoke all on function marketing_v2_private.run_publisher_retention() from public,anon,authenticated,service_role;
commit;
