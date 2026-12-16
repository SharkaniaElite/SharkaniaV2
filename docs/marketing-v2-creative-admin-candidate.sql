-- Hosted private creative guard. Requires 08, 09, 10; no commercial permission.
begin;
create function marketing_v2_private.check_creative_admin() returns boolean
language plpgsql security definer set search_path='' as $$
begin
 perform marketing_v2_private.require_upload_enabled();
 if auth.uid() is null or marketing_v2_private.consent_current_session() is null then
  raise exception 'Live admin session required' using errcode='42501';
 end if;
 perform 1 from public.profiles where id=auth.uid() and role='super_admin' for share;
 if not found then raise exception 'Super admin required' using errcode='42501'; end if;
 return true;
end $$;
revoke all on function marketing_v2_private.check_creative_admin() from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.check_creative_admin() to authenticated;
create function public.marketing_check_creative_admin() returns boolean
language sql security invoker set search_path='' as $$
 select marketing_v2_private.check_creative_admin()
$$;
revoke all on function public.marketing_check_creative_admin() from public,anon,authenticated,service_role;
grant execute on function public.marketing_check_creative_admin() to authenticated;
commit;
