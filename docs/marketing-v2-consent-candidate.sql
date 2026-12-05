-- TENTH REVIEW CANDIDATE ONLY. No production apply, no approved retention or market.
-- Apply after the nine isolated candidates. Only synthetic QA may enable policy.
begin;
create table marketing_v2_private.consent_policy(
 purpose text primary key check(purpose in ('commercial_display','commercial_measurement')),
 enabled boolean not null default false,
 epoch uuid not null default gen_random_uuid(),
 version text check(version ~ '^[A-Za-z0-9._-]{1,80}$'),
 notice_sha256 text check(notice_sha256 ~ '^[a-f0-9]{64}$'),
 ttl_seconds integer check(ttl_seconds between 1 and 31536000),
 retain_seconds integer check(retain_seconds between 1 and 31536000),
 check(not enabled or (version is not null and notice_sha256 is not null and ttl_seconds is not null
   and retain_seconds is not null and retain_seconds>=ttl_seconds))
);
insert into marketing_v2_private.consent_policy(purpose) values('commercial_display'),('commercial_measurement');
create function marketing_v2_private.rotate_consent_policy_epoch() returns trigger
language plpgsql security invoker set search_path='' as $$
begin new.epoch:=pg_catalog.gen_random_uuid();return new;end$$;
revoke all on function marketing_v2_private.rotate_consent_policy_epoch() from public,anon,authenticated,service_role;
create trigger consent_policy_epoch before update on marketing_v2_private.consent_policy
for each row execute function marketing_v2_private.rotate_consent_policy_epoch();

-- One current row per account/purpose, no IP, birthdate, document, token, browser identifier or analytics history.
-- The session UUID is recorded only for an affirmative grant; withdrawal clears the affirmative evidence.
create table marketing_v2_private.consent_state(
 subject uuid not null references auth.users(id) on delete cascade,
 purpose text not null references marketing_v2_private.consent_policy(purpose),
 generation uuid not null default gen_random_uuid(),
 granted boolean not null default false,
 session_id uuid, policy_epoch uuid, version text, notice_sha256 text, issued_at timestamptz, expires_at timestamptz,
 pending_nonce uuid, pending_session uuid, pending_epoch uuid, pending_until timestamptz,
 changed_at timestamptz not null default clock_timestamp(),
 retain_until timestamptz not null,
 primary key(subject,purpose),
 check((pending_nonce is null and pending_session is null and pending_epoch is null and pending_until is null)
    or (pending_nonce is not null and pending_session is not null and pending_epoch is not null and pending_until is not null)),
 check((granted and session_id is not null and policy_epoch is not null and version is not null
    and notice_sha256 is not null and issued_at is not null and expires_at is not null
    and expires_at>issued_at and retain_until>=expires_at)
   or (not granted and session_id is null and policy_epoch is null and version is null
    and notice_sha256 is null and issued_at is null and expires_at is null))
);
create index consent_state_retention_idx on marketing_v2_private.consent_state(retain_until);
alter table marketing_v2_private.consent_policy enable row level security;
alter table marketing_v2_private.consent_state enable row level security;
revoke all on marketing_v2_private.consent_policy,marketing_v2_private.consent_state from public,anon,authenticated,service_role;

-- Session presence is necessary, not sufficient for hosted inactivity/single-session policies.
-- The trusted server must verify current JWT/Auth as well; no user_metadata or caller-provided account on writes.
create function marketing_v2_private.consent_session_valid(p_subject uuid,p_session uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from auth.sessions s join auth.users u on u.id=s.user_id
  where s.id=p_session and s.user_id=p_subject and u.is_anonymous=false and u.deleted_at is null
   and (u.banned_until is null or u.banned_until<=statement_timestamp())
   and (s.not_after is null or s.not_after>statement_timestamp()))
$$;
revoke all on function marketing_v2_private.consent_session_valid(uuid,uuid) from public,anon,authenticated,service_role;
create function marketing_v2_private.consent_current_session() returns uuid
language plpgsql stable security invoker set search_path='' as $$
declare sid text:=auth.jwt()->>'session_id'; uid uuid:=auth.uid();
begin
 if uid is null or sid is null or sid !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  or not marketing_v2_private.consent_session_valid(uid,sid::uuid) then return null;end if;
 return sid::uuid;
exception when invalid_text_representation then return null;
end$$;
revoke all on function marketing_v2_private.consent_current_session() from public,anon,authenticated,service_role;

-- Explicit consent screen only, never an automatic visit side effect. Prepares a single-use nonce; no grant.
create function marketing_v2_private.prepare_consent(p_purpose text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();sid uuid:=marketing_v2_private.consent_current_session();
 pol marketing_v2_private.consent_policy%rowtype;nonce uuid:=pg_catalog.gen_random_uuid(); ts timestamptz:=clock_timestamp();
begin
 if sid is null then return null;end if;
 select * into pol from marketing_v2_private.consent_policy where purpose=p_purpose and enabled for share;
 if not found then return null;end if;
 insert into marketing_v2_private.consent_state as c(subject,purpose,retain_until)
 values(uid,p_purpose,ts+make_interval(secs=>pol.retain_seconds))
 on conflict(subject,purpose) do update set generation=pg_catalog.gen_random_uuid(),granted=false,
  session_id=null,policy_epoch=null,version=null,notice_sha256=null,issued_at=null,expires_at=null,
  changed_at=ts,retain_until=excluded.retain_until
 where c.retain_until<=ts;
 update marketing_v2_private.consent_state set pending_nonce=nonce,pending_session=sid,pending_epoch=pol.epoch,
  pending_until=least(retain_until,ts+interval '5 minutes')
 where subject=uid and purpose=p_purpose and retain_until>ts;
 if not found then return null;end if;
 return jsonb_build_object('prepareNonce',nonce,'version',pol.version,'noticeSha256',pol.notice_sha256);
end$$;
revoke all on function marketing_v2_private.prepare_consent(text) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.prepare_consent(text) to authenticated;

-- CAS: single-use prepare nonce bound to policy epoch/session, exact current notice/version and 5-minute technical deadline.
-- Generation changes at every grant or withdrawal; never reuse a previous capability.
create function marketing_v2_private.grant_consent(p_purpose text,p_version text,p_notice_sha256 text,p_expected uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();sid uuid:=marketing_v2_private.consent_current_session();
 pol marketing_v2_private.consent_policy%rowtype;gen uuid;ts timestamptz:=clock_timestamp();
begin
 if sid is null or p_expected is null then return null;end if;
 select * into pol from marketing_v2_private.consent_policy
 where purpose=p_purpose and enabled and version=p_version and notice_sha256=p_notice_sha256 for share;
 if not found then return null;end if;
 update marketing_v2_private.consent_state set generation=pg_catalog.gen_random_uuid(),granted=true,
  session_id=sid,policy_epoch=pol.epoch,version=pol.version,notice_sha256=pol.notice_sha256,
  issued_at=ts,expires_at=ts+make_interval(secs=>pol.ttl_seconds),changed_at=ts,
  retain_until=ts+make_interval(secs=>pol.retain_seconds),
  pending_nonce=null,pending_session=null,pending_epoch=null,pending_until=null
 where subject=uid and purpose=p_purpose and pending_nonce=p_expected and pending_session=sid
  and pending_epoch=pol.epoch and pending_until>ts and retain_until>ts
 returning generation into gen;
 return gen;
end$$;
revoke all on function marketing_v2_private.grant_consent(text,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.grant_consent(text,text,text,uuid) to authenticated;

-- Withdrawal never requires an enabled policy; does not extend retention or restore another purpose.
create function marketing_v2_private.withdraw_consent(p_purpose text) returns boolean
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();sid uuid:=marketing_v2_private.consent_current_session();
begin
 if sid is null or p_purpose is null or p_purpose not in ('commercial_display','commercial_measurement') then return false;end if;
 update marketing_v2_private.consent_state set generation=pg_catalog.gen_random_uuid(),granted=false,
  session_id=null,policy_epoch=null,version=null,notice_sha256=null,issued_at=null,expires_at=null,
  pending_nonce=null,pending_session=null,pending_epoch=null,pending_until=null,changed_at=clock_timestamp()
 where subject=uid and purpose=p_purpose;
 return true;
end$$;
revoke all on function marketing_v2_private.withdraw_consent(text) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.withdraw_consent(text) to authenticated;

-- Service-only, current primary DB read. No account ID or raw notice in the response.
create function marketing_v2_private.read_consent(p_subject uuid,p_session uuid,p_purpose text)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('sessionId',c.session_id,'issuer','sharkania-consent-v2',
  'purpose',c.purpose,'version',c.version,'generation',c.generation,'granted',true,'revokedAt',null,
  'issuedAt',to_char(c.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'expiresAt',to_char(c.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
 from marketing_v2_private.consent_state c join marketing_v2_private.consent_policy p using(purpose)
 where c.subject=p_subject and c.session_id=p_session and c.purpose=p_purpose
  and c.granted and p.enabled and c.policy_epoch=p.epoch and c.version=p.version and c.notice_sha256=p.notice_sha256
  and c.issued_at<=statement_timestamp() and c.expires_at>statement_timestamp() and c.retain_until>statement_timestamp()
  and marketing_v2_private.consent_session_valid(p_subject,p_session)
$$;
revoke all on function marketing_v2_private.read_consent(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.read_consent(uuid,uuid,text) to service_role;

-- Owner-only bounded retention rehearsal; no schedule, no external access, no production execution.
-- Deleting a row cannot restore an old generation: grant requires a non-null current single-use nonce.
create function marketing_v2_private.purge_expired_consent(p_limit integer) returns integer
language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 if p_limit is null or p_limit not between 1 and 500 then raise exception 'invalid retention batch';end if;
 with expired as (select subject,purpose from marketing_v2_private.consent_state where retain_until<=statement_timestamp()
  order by retain_until,subject,purpose limit p_limit for update skip locked)
 delete from marketing_v2_private.consent_state c using expired e where c.subject=e.subject and c.purpose=e.purpose;
 get diagnostics n=row_count;return n;
end$$;
revoke all on function marketing_v2_private.purge_expired_consent(integer) from public,anon,authenticated,service_role;

create function public.marketing_prepare_consent(p_purpose text) returns jsonb language sql security invoker set search_path='' as $$
 select marketing_v2_private.prepare_consent(p_purpose)
$$;
create function public.marketing_grant_consent(p_purpose text,p_version text,p_notice_sha256 text,p_expected uuid) returns uuid
language sql security invoker set search_path='' as $$
 select marketing_v2_private.grant_consent(p_purpose,p_version,p_notice_sha256,p_expected)
$$;
create function public.marketing_withdraw_consent(p_purpose text) returns boolean language sql security invoker set search_path='' as $$
 select marketing_v2_private.withdraw_consent(p_purpose)
$$;
create function public.marketing_read_consent(p_subject uuid,p_session uuid,p_purpose text) returns jsonb
language sql stable security invoker set search_path='' as $$
 select marketing_v2_private.read_consent(p_subject,p_session,p_purpose)
$$;
revoke all on function public.marketing_prepare_consent(text),public.marketing_grant_consent(text,text,text,uuid),
 public.marketing_withdraw_consent(text),public.marketing_read_consent(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.marketing_prepare_consent(text),public.marketing_grant_consent(text,text,text,uuid),
 public.marketing_withdraw_consent(text) to authenticated;
grant execute on function public.marketing_read_consent(uuid,uuid,text) to service_role;
commit;
