-- QA ONLY: actual local auth.uid and Storage tables, synthetic profile roles.
create table public.profiles(id uuid primary key references auth.users(id),role text not null check(role in ('player','super_admin')));
alter table public.profiles enable row level security;
revoke all on public.profiles from public,anon,authenticated,service_role;
grant select on public.profiles to authenticated;
grant insert,select on public.profiles to service_role;
create policy qa_profile_self on public.profiles for select to authenticated using(id=(select auth.uid()));
create function public.is_super_admin() returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.profiles where id=auth.uid() and role='super_admin')
$$;
revoke all on function public.is_super_admin() from public,anon,authenticated,service_role;
grant execute on function public.is_super_admin() to authenticated;
-- Simulate broad permissive legacy Storage policies to exercise the restrictive policy.
create policy qa_legacy_storage_objects on storage.objects for all to anon,authenticated
 using(bucket_id in ('marketing-v2-drafts','marketing-v2-legacy-qa'))
 with check(bucket_id in ('marketing-v2-drafts','marketing-v2-legacy-qa'));
create policy qa_legacy_storage_buckets on storage.buckets for all to anon,authenticated
 using(id in ('marketing-v2-drafts','marketing-v2-legacy-qa'))
 with check(id in ('marketing-v2-drafts','marketing-v2-legacy-qa'));
