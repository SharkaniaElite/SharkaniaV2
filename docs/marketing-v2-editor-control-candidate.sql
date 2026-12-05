-- Phase 6B candidate. Apply AFTER all seven previous candidates; no production execution.
-- The DB gate is authoritative even when an authenticated admin calls PostgREST directly.
begin;
create table marketing_v2_private.editor_control(
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false
);
alter table marketing_v2_private.editor_control enable row level security;
revoke all on marketing_v2_private.editor_control from public,anon,authenticated,service_role;
insert into marketing_v2_private.editor_control(singleton) values(true);
create function marketing_v2_private.require_editor_enabled()
returns void language plpgsql security invoker set search_path='' as $$
begin
 perform 1 from marketing_v2_private.editor_control where singleton and enabled for share;
 if not found then raise exception 'Marketing editor disabled' using errcode='42501'; end if;
end $$;
revoke all on function marketing_v2_private.require_editor_enabled() from public,anon,authenticated,service_role;
create or replace function marketing_v2_private.save_draft(p_id uuid,p_expected_revision integer,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 v_actor uuid := auth.uid();
 v_partner uuid;
 v_id uuid;
 v_previous integer;
 v_revision integer;
 v_existing public.marketing_campaigns%rowtype;
 v_title text;
 v_start timestamptz;
 v_end timestamptz;
 v_review timestamptz;
 v_placements text[];
 v_key text;
begin
 perform marketing_v2_private.require_editor_enabled();
 if v_actor is null or not coalesce(public.is_super_admin(),false) then
  raise exception 'Super admin required' using errcode='42501';
 end if;
 if p_payload is null or jsonb_typeof(p_payload) <> 'object' or pg_column_size(p_payload)>16384 then
  raise exception 'Invalid draft payload' using errcode='22023';
 end if;
 if exists (select 1 from jsonb_object_keys(p_payload) k where k not in
 ('title','partner','summary','sourceUrl','destinationUrl','startsAt','endsAt','reviewDueAt','placements')) then
  raise exception 'Unknown draft field' using errcode='22023';
 end if;
 if exists (select 1 from jsonb_each(p_payload) e where e.key <> 'placements' and jsonb_typeof(e.value)<>'string') then
  raise exception 'Invalid field type' using errcode='22023';
 end if;
 v_title := btrim(coalesce(p_payload->>'title',''));
 if length(v_title) not between 1 and 180 or length(coalesce(p_payload->>'summary',''))>4000 then
  raise exception 'Invalid title or summary' using errcode='22023';
 end if;
 select id into v_partner from public.marketing_partners where slug=p_payload->>'partner';
 if v_partner is null then raise exception 'Unknown partner' using errcode='22023'; end if;
 foreach v_key in array array['sourceUrl','destinationUrl'] loop
  if length(coalesce(p_payload->>v_key,''))>2000 or
    (coalesce(p_payload->>v_key,'')<>'' and p_payload->>v_key !~ '^https://[^[:space:]/?#@]+([/?#][^[:space:]]*)?$') then
   raise exception 'Invalid HTTPS URL' using errcode='22023';
  end if;
 end loop;
 foreach v_key in array array['startsAt','endsAt','reviewDueAt'] loop
  if coalesce(p_payload->>v_key,'')<>'' and p_payload->>v_key !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$' then
   raise exception 'Dates must be UTC ISO timestamps' using errcode='22023';
  end if;
 end loop;
 v_start:=nullif(p_payload->>'startsAt','')::timestamptz;
 v_end:=nullif(p_payload->>'endsAt','')::timestamptz;
 v_review:=nullif(p_payload->>'reviewDueAt','')::timestamptz;
 if v_start is not null and v_end is not null and v_end<=v_start then
  raise exception 'Invalid time interval' using errcode='22023';
 end if;
 if jsonb_typeof(p_payload->'placements') is distinct from 'array' then
  raise exception 'Invalid placements' using errcode='22023';
 end if;
 if jsonb_array_length(p_payload->'placements')>14 then raise exception 'Too many placements' using errcode='22023'; end if;
 if exists (select 1 from jsonb_array_elements(p_payload->'placements') j where jsonb_typeof(j)<>'string') then
  raise exception 'Invalid placement type' using errcode='22023';
 end if;
 select coalesce(array_agg(distinct x),array[]::text[]) into v_placements from jsonb_array_elements_text(p_payload->'placements') x;
 if exists(select 1 from unnest(v_placements) x where not exists(select 1 from public.marketing_placements p where p.key=x)) then
  raise exception 'Unknown placement' using errcode='22023';
 end if;
 if p_id is null then
  if p_expected_revision is not null then raise exception 'Unexpected revision' using errcode='22023'; end if;
  v_id:=gen_random_uuid(); v_revision:=1;
  insert into public.marketing_campaigns(id,partner_id,slug,title,summary,source_url,destination_url,starts_at,ends_at,review_due_at)
  values(v_id,v_partner,'draft-'||v_id::text,v_title,nullif(p_payload->>'summary',''),nullif(p_payload->>'sourceUrl',''),
   nullif(p_payload->>'destinationUrl',''),v_start,v_end,v_review);
 else
  select * into v_existing from public.marketing_campaigns where id=p_id for update;
  if not found or v_existing.status<>'draft' then raise exception 'Draft unavailable' using errcode='42501'; end if;
  if p_expected_revision is distinct from v_existing.revision then
   raise exception 'Draft revision conflict' using errcode='40001';
  end if;
  -- Do not overwrite legal/creative approvals or advanced assignment scopes.
  if exists(select 1 from public.marketing_market_permissions where campaign_id=p_id) or
     exists(select 1 from public.marketing_creatives where campaign_id=p_id) or
     exists(select 1 from public.marketing_assignments where campaign_id=p_id and
       (enabled or content_id is not null or category is not null or creative_id is not null or starts_at is not null or ends_at is not null or priority<>0))
  then raise exception 'Draft requires advanced editor' using errcode='42501'; end if;
  if v_existing.verified_at is not null or v_existing.documented_indefinite or v_existing.promo_code is not null or
     v_existing.disclosure is not null or v_existing.category is not null or v_existing.min_age<>18 then
   raise exception 'Draft requires advanced editor' using errcode='42501';
  end if;
  v_id:=p_id; v_previous:=v_existing.revision; v_revision:=v_previous+1;
  update public.marketing_campaigns set partner_id=v_partner,title=v_title,summary=nullif(p_payload->>'summary',''),
   source_url=nullif(p_payload->>'sourceUrl',''),destination_url=nullif(p_payload->>'destinationUrl',''),
   starts_at=v_start,ends_at=v_end,review_due_at=v_review,revision=v_revision,updated_at=now()
   where id=v_id;
 end if;
 delete from public.marketing_assignments where campaign_id=v_id and not (placement_key=any(v_placements));
 insert into public.marketing_assignments(campaign_id,placement_key,enabled)
 select v_id,x,false from unnest(v_placements) x
 on conflict(campaign_id,placement_key,content_id,category) do nothing;
 insert into public.marketing_change_log(actor_id,entity,entity_id,action,previous_revision,next_revision,reason)
 values(v_actor,'campaign',v_id::text,case when p_id is null then 'draft_created' else 'draft_updated' end,
 v_previous,v_revision,'Save draft metadata and disabled placement proposals');
 return jsonb_build_object('id',v_id,'revision',v_revision);
end $$;

create or replace function marketing_v2_private.save_advanced_draft(p_id uuid,p_expected_revision integer,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 v_actor uuid := auth.uid();
 v_partner uuid;
 v_id uuid;
 v_previous integer;
 v_revision integer;
 v_existing public.marketing_campaigns%rowtype;
 v_title text;
 v_start timestamptz;
 v_end timestamptz;
 v_review timestamptz;
 v_placements text[];
 v_key text;
begin
 perform marketing_v2_private.require_editor_enabled();
 if v_actor is null or not coalesce(public.is_super_admin(),false) then
  raise exception 'Super admin required' using errcode='42501';
 end if;
 perform 1 from public.profiles where id=v_actor and role='super_admin' for share;
 if not found then raise exception 'Super admin required' using errcode='42501'; end if;
 if p_payload is null or jsonb_typeof(p_payload) <> 'object' or pg_column_size(p_payload)>16384 then
  raise exception 'Invalid draft payload' using errcode='22023';
 end if;
 if exists (select 1 from jsonb_object_keys(p_payload) k where k not in
 ('title','partner','summary','sourceUrl','destinationUrl','startsAt','endsAt','reviewDueAt','placements')) then
  raise exception 'Unknown draft field' using errcode='22023';
 end if;
 if exists (select 1 from jsonb_each(p_payload) e where e.key <> 'placements' and jsonb_typeof(e.value)<>'string') then
  raise exception 'Invalid field type' using errcode='22023';
 end if;
 v_title := btrim(coalesce(p_payload->>'title',''));
 if length(v_title) not between 1 and 180 or length(coalesce(p_payload->>'summary',''))>4000 then
  raise exception 'Invalid title or summary' using errcode='22023';
 end if;
 select id into v_partner from public.marketing_partners where slug=p_payload->>'partner';
 if v_partner is null then raise exception 'Unknown partner' using errcode='22023'; end if;
 foreach v_key in array array['sourceUrl','destinationUrl'] loop
  if length(coalesce(p_payload->>v_key,''))>2000 or
    (coalesce(p_payload->>v_key,'')<>'' and p_payload->>v_key !~ '^https://[^[:space:]/?#@]+([/?#][^[:space:]]*)?$') then
   raise exception 'Invalid HTTPS URL' using errcode='22023';
  end if;
 end loop;
 foreach v_key in array array['startsAt','endsAt','reviewDueAt'] loop
  if coalesce(p_payload->>v_key,'')<>'' and p_payload->>v_key !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$' then
   raise exception 'Dates must be UTC ISO timestamps' using errcode='22023';
  end if;
 end loop;
 v_start:=nullif(p_payload->>'startsAt','')::timestamptz;
 v_end:=nullif(p_payload->>'endsAt','')::timestamptz;
 v_review:=nullif(p_payload->>'reviewDueAt','')::timestamptz;
 if v_start is not null and v_end is not null and v_end<=v_start then
  raise exception 'Invalid time interval' using errcode='22023';
 end if;
 if jsonb_typeof(p_payload->'placements') is distinct from 'array' then
  raise exception 'Invalid placements' using errcode='22023';
 end if;
 if jsonb_array_length(p_payload->'placements')>14 then raise exception 'Too many placements' using errcode='22023'; end if;
 if exists (select 1 from jsonb_array_elements(p_payload->'placements') j where jsonb_typeof(j)<>'string') then
  raise exception 'Invalid placement type' using errcode='22023';
 end if;
 select coalesce(array_agg(distinct x),array[]::text[]) into v_placements from jsonb_array_elements_text(p_payload->'placements') x;
 if exists(select 1 from unnest(v_placements) x where not exists(select 1 from public.marketing_placements p where p.key=x)) then
  raise exception 'Unknown placement' using errcode='22023';
 end if;
 if p_id is null then
  if p_expected_revision is not null then raise exception 'Unexpected revision' using errcode='22023'; end if;
  v_id:=gen_random_uuid(); v_revision:=1;
  insert into public.marketing_campaigns(id,partner_id,slug,title,summary,source_url,destination_url,starts_at,ends_at,review_due_at)
  values(v_id,v_partner,'draft-'||v_id::text,v_title,nullif(p_payload->>'summary',''),nullif(p_payload->>'sourceUrl',''),
   nullif(p_payload->>'destinationUrl',''),v_start,v_end,v_review);
 else
  select * into v_existing from public.marketing_campaigns where id=p_id for update;
  if not found or v_existing.status<>'draft' then raise exception 'Draft unavailable' using errcode='42501'; end if;
  if p_expected_revision is distinct from v_existing.revision then
   raise exception 'Draft revision conflict' using errcode='40001';
  end if;
  -- Do not overwrite legal/creative approvals or advanced assignment scopes.
  if exists(select 1 from public.marketing_market_permissions where campaign_id=p_id) or
     exists(select 1 from public.marketing_creatives where campaign_id=p_id and (approved or v_existing.partner_id<>v_partner)) or
     exists(select 1 from public.marketing_assignments where campaign_id=p_id and
       (enabled or content_id is not null or category is not null or creative_id is not null or starts_at is not null or ends_at is not null or priority<>0))
  then raise exception 'Draft requires advanced editor' using errcode='42501'; end if;
  if v_existing.verified_at is not null or v_existing.documented_indefinite or v_existing.promo_code is not null or
     v_existing.disclosure is not null or v_existing.category is not null or v_existing.min_age<>18 then
   raise exception 'Draft requires advanced editor' using errcode='42501';
  end if;
  v_id:=p_id; v_previous:=v_existing.revision; v_revision:=v_previous+1;
  update public.marketing_campaigns set partner_id=v_partner,title=v_title,summary=nullif(p_payload->>'summary',''),
   source_url=nullif(p_payload->>'sourceUrl',''),destination_url=nullif(p_payload->>'destinationUrl',''),
   starts_at=v_start,ends_at=v_end,review_due_at=v_review,revision=v_revision,updated_at=now()
   where id=v_id;
 end if;
 delete from public.marketing_assignments where campaign_id=v_id and not (placement_key=any(v_placements));
 insert into public.marketing_assignments(campaign_id,placement_key,enabled)
 select v_id,x,false from unnest(v_placements) x
 on conflict(campaign_id,placement_key,content_id,category) do nothing;
 insert into public.marketing_change_log(actor_id,entity,entity_id,action,previous_revision,next_revision,reason)
 values(v_actor,'campaign',v_id::text,case when p_id is null then 'draft_created' else 'draft_updated' end,
 v_previous,v_revision,'Save draft metadata and disabled placement proposals');
 return jsonb_build_object('id',v_id,'revision',v_revision);
end $$;

create or replace function marketing_v2_private.stop_draft(p_id uuid,p_expected_revision integer,p_state text,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid(); c public.marketing_campaigns%rowtype;
begin
 perform marketing_v2_private.require_editor_enabled();
 if a is null or not coalesce(public.is_super_admin(),false) then raise exception 'Super admin required' using errcode='42501'; end if;
 perform 1 from public.profiles where id=a and role='super_admin' for share;
 if not found then raise exception 'Super admin required' using errcode='42501'; end if;
 if p_state is null or p_state not in ('paused','archived') or p_reason is null or length(btrim(p_reason)) not between 1 and 500
 then raise exception 'Invalid transition' using errcode='22023'; end if;
 select * into c from public.marketing_campaigns where id=p_id for update;
 if not found or c.status not in ('draft','paused') or (c.status='paused' and p_state='paused')
 then raise exception 'Draft unavailable' using errcode='42501'; end if;
 if p_expected_revision is distinct from c.revision then raise exception 'Draft revision conflict' using errcode='40001'; end if;
 update public.marketing_campaigns set status=p_state,revision=c.revision+1,updated_at=now() where id=p_id;
 update public.marketing_assignments set enabled=false,revision=revision+1 where campaign_id=p_id and enabled;
 insert into public.marketing_change_log(actor_id,entity,entity_id,action,previous_revision,next_revision,reason)
 values(a,'campaign',p_id::text,'draft_'||p_state,c.revision,c.revision+1,btrim(p_reason));
 return jsonb_build_object('id',p_id,'revision',c.revision+1,'status',p_state);
end $$;
commit;
