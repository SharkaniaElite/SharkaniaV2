-- Disposable database fixture only. Do NOT run against Supabase production.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
grant usage on schema auth to authenticated,anon;
grant execute on function auth.uid() to authenticated,anon;
-- Emulates only the existing helper's role decision for synthetic identities.
create function public.is_super_admin() returns boolean language sql stable as $$
 select auth.uid()='10000000-0000-0000-0000-000000000001'::uuid
$$;
