\set ON_ERROR_STOP on
-- Run only in a fresh ephemeral PostgreSQL service. No production data or credentials.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as
$$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create table public.profiles (id uuid primary key, role text);
insert into public.profiles values ('00000000-0000-0000-0000-000000000001','super_admin'), ('00000000-0000-0000-0000-000000000002','player');
create function public.is_super_admin() returns boolean language sql stable security definer
set search_path to 'public', 'extensions' as
$$ select exists(select 1 from profiles where id=auth.uid() and role='super_admin') $$;
grant usage on schema public, auth to anon, authenticated, service_role;
-- Mirror the broad default privileges observed in production metadata.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
\ir ../../docs/operations/sharkania-league-interest-candidate.sql
-- Confirm grants exactly; RLS is separately tested through actual role execution.
do $$ begin
 if has_table_privilege('anon','public.sharkania_league_interest','SELECT, INSERT, UPDATE, DELETE') then raise exception 'anon privilege'; end if;
 if has_table_privilege('authenticated','public.sharkania_league_interest','INSERT, UPDATE, TRUNCATE, TRIGGER, REFERENCES') then raise exception 'auth broad privilege'; end if;
 if not has_column_privilege('authenticated','public.sharkania_league_interest','status','UPDATE') or has_column_privilege('authenticated','public.sharkania_league_interest','phone','UPDATE') then raise exception 'auth column privilege'; end if;
 if has_table_privilege('service_role','public.sharkania_league_interest','UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES') then raise exception 'service role broad privilege'; end if;
end $$;
set role service_role;
insert into public.sharkania_league_interest(season,phone,consent_version) values ('2027-01','+19990000001','jan-2027-reminder-v1');
insert into public.sharkania_league_interest(season,phone,consent_version) values ('2027-01','+19990000001','jan-2027-reminder-v1') on conflict(season,phone) do nothing;
do $$ begin
 if (select count(*) from public.sharkania_league_interest) <> 1 then raise exception 'duplicate'; end if;
 begin insert into public.sharkania_league_interest(season,phone,consent_version) values('2027-01','invalid','jan-2027-reminder-v1'); raise exception 'invalid accepted'; exception when check_violation then null; end;
 begin insert into public.sharkania_league_interest(season,phone,consent_version) values('2027-01','+19990000002','bad'); raise exception 'missing consent accepted'; exception when check_violation then null; end;
 begin delete from public.sharkania_league_interest; raise exception 'service delete allowed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set role anon;
do $$ begin
 begin perform * from public.sharkania_league_interest; raise exception 'anon read allowed'; exception when insufficient_privilege then null; end;
 begin insert into public.sharkania_league_interest(season,phone,consent_version) values('2027-01','+19990000002','jan-2027-reminder-v1'); raise exception 'anon insert allowed'; exception when insufficient_privilege then null; end;
 begin update public.sharkania_league_interest set status='confirmed'; raise exception 'anon update allowed'; exception when insufficient_privilege then null; end;
 begin delete from public.sharkania_league_interest; raise exception 'anon delete allowed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$ begin
 if (select count(*) from public.sharkania_league_interest) <> 0 then raise exception 'ordinary read'; end if;
 update public.sharkania_league_interest set status='confirmed';
 if found then raise exception 'ordinary update'; end if;
 delete from public.sharkania_league_interest;
 if found then raise exception 'ordinary delete'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$ begin
 if (select count(*) from public.sharkania_league_interest) <> 1 then raise exception 'admin read'; end if;
 update public.sharkania_league_interest set status='confirmed';
 if not found then raise exception 'admin update'; end if;
 begin update public.sharkania_league_interest set phone='+19990000002'; raise exception 'admin phone edit allowed'; exception when insufficient_privilege then null; end;
 begin insert into public.sharkania_league_interest(season,phone,consent_version) values('2027-01','+19990000002','jan-2027-reminder-v1'); raise exception 'admin insert allowed'; exception when insufficient_privilege then null; end;
 delete from public.sharkania_league_interest;
 if not found then raise exception 'admin delete'; end if;
end $$;
reset role;
select 'isolated permissions, constraints, idempotency and RLS: PASS' as result;
