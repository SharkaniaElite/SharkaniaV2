-- Essential admin-only partner catalogue. Candidate after consent (10) and editor control (8).
-- No activation, approved hosts, deletion, market permission or public read.
begin;
create function marketing_v2_private.save_partner(p_id uuid,p_expected_revision integer,p_slug text,p_name text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid(); v public.marketing_partners%rowtype; n text:=btrim(p_name);
begin
 perform marketing_v2_private.require_editor_enabled();
 if a is null or marketing_v2_private.consent_current_session() is null then
  raise exception 'Live admin session required' using errcode='42501';
 end if;
 perform 1 from public.profiles where id=a and role='super_admin' for share;
 if not found then raise exception 'Super admin required' using errcode='42501';end if;
 if p_slug is null or p_slug !~ '^[a-z0-9][a-z0-9-]{0,63}$' or n is null or length(n) not between 1 and 120 or n ~ '[[:cntrl:]]'
 then raise exception 'Invalid partner metadata' using errcode='22023';end if;
 if p_id is null then
  if p_expected_revision is not null then raise exception 'Unexpected revision' using errcode='22023';end if;
  insert into public.marketing_partners(slug,name,active,approved_destination_hosts)
  values(p_slug,n,false,'{}') returning * into v;
 else
  select * into v from public.marketing_partners where id=p_id for update;
  if not found or v.active then raise exception 'Inactive partner required' using errcode='42501';end if;
  if v.slug is distinct from p_slug then raise exception 'Partner slug immutable' using errcode='22023';end if;
  if p_expected_revision is null or v.revision<>p_expected_revision or v.revision>=2147483647
   then raise exception 'Partner revision conflict' using errcode='40001';end if;
  update public.marketing_partners set name=n,revision=v.revision+1,updated_at=now() where id=p_id returning * into v;
 end if;
 insert into public.marketing_change_log(actor_id,entity,entity_id,action,previous_revision,next_revision,reason)
 values(a,'partner',v.id::text,case when p_id is null then 'partner_created' else 'partner_updated' end,
 p_expected_revision,v.revision,'Inactive catalogue metadata only');
 return jsonb_build_object('id',v.id,'slug',v.slug,'name',v.name,'revision',v.revision,'active',v.active);
end $$;
revoke all on function marketing_v2_private.save_partner(uuid,integer,text,text) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.save_partner(uuid,integer,text,text) to authenticated;
create function public.marketing_save_partner(p_id uuid,p_expected_revision integer,p_slug text,p_name text)
returns jsonb language sql security invoker set search_path='' as $$
 select marketing_v2_private.save_partner(p_id,p_expected_revision,p_slug,p_name)
$$;
revoke all on function public.marketing_save_partner(uuid,integer,text,text) from public,anon,authenticated,service_role;
grant execute on function public.marketing_save_partner(uuid,integer,text,text) to authenticated;
commit;
