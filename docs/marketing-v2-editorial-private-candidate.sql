-- UX06B isolated candidate AFTER all 13 existing candidates. Not a formal migration.
-- No change to publication, approval, consent, public projection, legacy, or storage policies.
begin;
alter table public.marketing_creatives
 add column editorial_title text check(length(editorial_title)<=180),
 add column editorial_description text check(length(editorial_description)<=4000),
 add column editorial_destination_url text check(length(editorial_destination_url)<=2000),
 add column editorial_source_url text check(length(editorial_source_url)<=2000),
 add column editorial_verified_on date,
 add column editorial_review_by date,
 add column editorial_custom_text text check(length(editorial_custom_text)<=500),
 add column editorial_custom_code text check(length(editorial_custom_code)<=120),
 add constraint marketing_creative_editorial_dates check(editorial_review_by>=editorial_verified_on);

-- Shared admission/lock. Existing live-session, editor and upload gate; never use a client actor.
create function marketing_v2_private.lock_editorial_draft(p_campaign uuid,p_expected_revision integer)
returns public.marketing_campaigns language plpgsql security invoker set search_path='' as $$
declare c public.marketing_campaigns%rowtype;
begin
 perform marketing_v2_private.check_creative_admin();
 if p_campaign is null or p_expected_revision is null or p_expected_revision not between 1 and 2147483646
 then raise exception 'Invalid draft reference' using errcode='22023';end if;
 select * into c from public.marketing_campaigns where id=p_campaign for update;
 if not found or c.status<>'draft' then raise exception 'Draft unavailable' using errcode='42501';end if;
 if c.revision<>p_expected_revision then raise exception 'Draft revision conflict' using errcode='40001';end if;
 if exists(select 1 from public.marketing_market_permissions where campaign_id=c.id)
 or exists(select 1 from public.marketing_assignments where campaign_id=c.id and enabled)
 or exists(select 1 from public.marketing_creatives where campaign_id=c.id and approved)
 then raise exception 'Editorial draft only' using errcode='42501';end if;
 return c;
end $$;
revoke all on function marketing_v2_private.lock_editorial_draft(uuid,integer) from public,anon,authenticated,service_role;

create function marketing_v2_private.save_piece_editorial(p_campaign uuid,p_expected_revision integer,p_creative uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.marketing_campaigns%rowtype; k public.marketing_creatives%rowtype; f text; v text; d1 date; d2 date;
begin
 c:=marketing_v2_private.lock_editorial_draft(p_campaign,p_expected_revision);
 if p_payload is null or jsonb_typeof(p_payload)<>'object' or pg_column_size(p_payload)>32768
 then raise exception 'Invalid editorial payload' using errcode='22023';end if;
 if (select count(*) from jsonb_object_keys(p_payload))<>8 or
 exists(select 1 from jsonb_each(p_payload) e where e.key not in ('title','description','sourceUrl','destinationUrl','verifiedOn','reviewBy','customText','customCode') or jsonb_typeof(e.value)<>'string')
 then raise exception 'Invalid editorial fields' using errcode='22023';end if;
 foreach f in array array['title','description','sourceUrl','destinationUrl','verifiedOn','reviewBy','customText','customCode'] loop
  v:=p_payload->>f;
  if v is null or length(v)>(case f when 'title' then 180 when 'description' then 4000 when 'sourceUrl' then 2000 when 'destinationUrl' then 2000 when 'customText' then 500 when 'customCode' then 120 else 10 end)
  or translate(v,E'\t\n\r','') ~ '[[:cntrl:]]'
  then raise exception 'Invalid editorial value' using errcode='22023';end if;
 end loop;
 foreach f in array array['sourceUrl','destinationUrl'] loop
 v:=p_payload->>f;
 if v<>'' and (v !~ '^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?([/?#][^[:space:]]*)?$' or strpos(v,chr(92))>0)
 then raise exception 'Invalid editorial HTTPS URL' using errcode='22023';end if;
 end loop;
 foreach f in array array['verifiedOn','reviewBy'] loop
  v:=p_payload->>f;
  if v<>'' and v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Invalid editorial date' using errcode='22023';end if;
 end loop;
 begin
  d1:=nullif(p_payload->>'verifiedOn','')::date; d2:=nullif(p_payload->>'reviewBy','')::date;
 exception when datetime_field_overflow or invalid_datetime_format then raise exception 'Invalid editorial date' using errcode='22023';end;
 if d1>d2 then raise exception 'Invalid editorial interval' using errcode='22023';end if;
 select * into k from public.marketing_creatives where id=p_creative and campaign_id=c.id for update;
 if not found or k.approved or k.revision>=2147483647 then raise exception 'Private piece unavailable' using errcode='42501';end if;
 update public.marketing_creatives set editorial_title=nullif(p_payload->>'title',''),editorial_description=nullif(p_payload->>'description',''),
  editorial_source_url=nullif(p_payload->>'sourceUrl',''),editorial_destination_url=nullif(p_payload->>'destinationUrl',''),editorial_verified_on=d1,editorial_review_by=d2,
  editorial_custom_text=nullif(p_payload->>'customText',''),editorial_custom_code=nullif(p_payload->>'customCode',''),revision=k.revision+1 where id=k.id;
 update public.marketing_campaigns set revision=c.revision+1,updated_at=now() where id=c.id;
 insert into public.marketing_change_log(actor_id,entity,entity_id,action,previous_revision,next_revision,reason)
 values(auth.uid(),'creative',k.id::text,'piece_editorial_saved',k.revision,k.revision+1,'Private editorial metadata only'),
       (auth.uid(),'campaign',c.id::text,'draft_piece_editorial_saved',c.revision,c.revision+1,'Private editorial metadata only');
 return jsonb_build_object('id',c.id,'revision',c.revision+1,'creativeId',k.id,'creativeRevision',k.revision+1);
end $$;
revoke all on function marketing_v2_private.save_piece_editorial(uuid,integer,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.save_piece_editorial(uuid,integer,uuid,jsonb) to authenticated;
create function public.marketing_save_piece_editorial(p_campaign uuid,p_expected_revision integer,p_creative uuid,p_payload jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select marketing_v2_private.save_piece_editorial(p_campaign,p_expected_revision,p_creative,p_payload)
$$;
revoke all on function public.marketing_save_piece_editorial(uuid,integer,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.marketing_save_piece_editorial(uuid,integer,uuid,jsonb) to authenticated;

-- One rule per article, independent of campaigns and the legacy CMS.
-- Deliberately no FK to blog_posts: deleting an article in legacy must not be impeded or silently erase V2 evidence.
-- All reads/writes revalidate the live article. NULL partner means explicit non-exclusive rule, not deletion/reset.
create table marketing_v2_private.article_editorial_rules(
 article_id uuid primary key,
 partner_id uuid references public.marketing_partners(id),
 revision integer not null check(revision between 1 and 2147483647),
 updated_at timestamptz not null default now()
);
alter table marketing_v2_private.article_editorial_rules enable row level security;
revoke all on marketing_v2_private.article_editorial_rules from public,anon,authenticated,service_role;

-- Internal helper. Legacy specials cannot be cleared or reassigned, even if partner identity is missing.
create function marketing_v2_private.editorial_rule(p_article uuid,p_slug text)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('articleId',p_article,'revision',coalesce(r.revision,0),
  'source',case when p_slug in ('liga-sharkania-noviembre-2026-fechas-puntos-premios-ignition','bases-oficiales-liga-sharkania-noviembre-2026') then 'legacy' when r.article_id is not null then 'configured' else 'none' end,
  'partnerId',case when p_slug in ('liga-sharkania-noviembre-2026-fechas-puntos-premios-ignition','bases-oficiales-liga-sharkania-noviembre-2026') then (select id from public.marketing_partners where slug='ignition') else r.partner_id end)
 from (select 1) x left join marketing_v2_private.article_editorial_rules r on r.article_id=p_article
$$;
revoke all on function marketing_v2_private.editorial_rule(uuid,text) from public,anon,authenticated,service_role;

create function marketing_v2_private.save_article_editorial_rule(p_article uuid,p_expected_revision integer,p_partner uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare article_slug text; r marketing_v2_private.article_editorial_rules%rowtype; v_revision integer;
begin
 perform marketing_v2_private.check_creative_admin();
 if p_article is null or p_expected_revision is null or p_expected_revision not between 0 and 2147483646
 then raise exception 'Invalid editorial rule reference' using errcode='22023';end if;
 -- Same article row lock serializes first insert, rule changes and scoped proposal validation.
 select slug into article_slug from public.blog_posts where id=p_article for update;
 if not found then raise exception 'Unknown article' using errcode='22023';end if;
 if article_slug in ('liga-sharkania-noviembre-2026-fechas-puntos-premios-ignition','bases-oficiales-liga-sharkania-noviembre-2026')
 then raise exception 'Historical exclusive article is locked' using errcode='42501';end if;
 select * into r from marketing_v2_private.article_editorial_rules where article_id=p_article for update;
 if coalesce(r.revision,0)<>p_expected_revision then raise exception 'Article rule revision conflict' using errcode='40001';end if;
 if p_partner is not null then
  perform 1 from public.marketing_partners where id=p_partner for share;
  if not found then raise exception 'Unknown partner' using errcode='22023';end if;
 end if;
 v_revision:=p_expected_revision+1;
 insert into marketing_v2_private.article_editorial_rules(article_id,partner_id,revision)
 values(p_article,p_partner,v_revision)
 on conflict(article_id) do update set partner_id=excluded.partner_id,revision=excluded.revision,updated_at=now();
 insert into public.marketing_change_log(actor_id,entity,entity_id,action,previous_revision,next_revision,reason)
 values(auth.uid(),'article_editorial_rule',p_article::text,'private_exclusivity_saved',nullif(p_expected_revision,0),v_revision,
 'partner:'||coalesce(r.partner_id::text,'none')||'->'||coalesce(p_partner::text,'none'));
 return marketing_v2_private.editorial_rule(p_article,article_slug);
end $$;
revoke all on function marketing_v2_private.save_article_editorial_rule(uuid,integer,uuid) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.save_article_editorial_rule(uuid,integer,uuid) to authenticated;
create function public.marketing_save_article_editorial_rule(p_article uuid,p_expected_revision integer,p_partner uuid)
returns jsonb language sql security invoker set search_path='' as $$
 select marketing_v2_private.save_article_editorial_rule(p_article,p_expected_revision,p_partner)
$$;
revoke all on function public.marketing_save_article_editorial_rule(uuid,integer,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketing_save_article_editorial_rule(uuid,integer,uuid) to authenticated;

-- One bounded, consistent snapshot across draft campaigns. No URL, storage path, permissions or tracking payload.
-- Only the existing pure editorialPreviewIntent resolves precedence. Never use this RPC on a public page.
create function marketing_v2_private.read_article_editorial_preview(p_article uuid,p_placement text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 perform marketing_v2_private.check_creative_admin();
 if p_article is null or p_placement is null or p_placement not in ('article_mid','article_end')
 then raise exception 'Invalid preview context' using errcode='22023';end if;
 with article as (select id,slug from public.blog_posts where id=p_article),
 proposals as materialized (
  select a.*,c.partner_id from public.marketing_assignments a join public.marketing_campaigns c on c.id=a.campaign_id
  where c.status='draft' and a.placement_key=p_placement and a.category is null and (a.content_id is null or a.content_id=p_article::text)
  order by a.id limit 201
 ), pieces as materialized (
  select k.* from public.marketing_creatives k
  where k.id in (select desktop_creative_id from proposals union select mobile_creative_id from proposals)
 )
 select jsonb_build_object('rule',marketing_v2_private.editorial_rule(article.id,article.slug),
  'proposals',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'campaignId',a.campaign_id,'partnerId',a.partner_id,
   'placement',a.placement_key,'contentId',a.content_id,'priority',a.priority,'desktop',a.desktop_creative_id,'mobile',a.mobile_creative_id,'enabled',a.enabled) order by a.id),'[]'::jsonb) from proposals a),
  'pieces',(select coalesce(jsonb_agg(jsonb_build_object('id',k.id,'campaignId',k.campaign_id,'device',k.device,'format',k.format,
   'width',k.width,'height',k.height,'alt',k.alt,'approved',k.approved,'editorial',jsonb_build_object('title',coalesce(k.editorial_title,''),'description',coalesce(k.editorial_description,''),
    'sourceUrl',coalesce(k.editorial_source_url,''),'destinationUrl','','verifiedOn',coalesce(k.editorial_verified_on::text,''),'reviewBy',coalesce(k.editorial_review_by::text,''),
    'customText',coalesce(k.editorial_custom_text,''),'customCode',coalesce(k.editorial_custom_code,''))) order by k.id),'[]'::jsonb) from pieces k),
  'invalid', (select count(*)>200 or coalesce(bool_or(a.enabled or a.creative_id is not null or a.starts_at is not null or a.ends_at is not null
    or (a.content_id is not null and not a.explicit_device_selection) or a.priority not between 0 and 100),false) from proposals a))
 into result from article;
 if result is null then raise exception 'Unknown article' using errcode='22023';end if;
 if (result->>'invalid')::boolean then raise exception 'Preview scope exceeds bounds or contains unsupported proposal' using errcode='22023';end if;
 return result-'invalid';
end $$;
revoke all on function marketing_v2_private.read_article_editorial_preview(uuid,text) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.read_article_editorial_preview(uuid,text) to authenticated;
create function public.marketing_read_article_editorial_preview(p_article uuid,p_placement text)
returns jsonb language sql security invoker set search_path='' as $$
 select marketing_v2_private.read_article_editorial_preview(p_article,p_placement)
$$;
revoke all on function public.marketing_read_article_editorial_preview(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.marketing_read_article_editorial_preview(uuid,text) to authenticated;

-- Scope identity is immutable by (campaign, article, placement). Explicit null device is not fallback.
create function marketing_v2_private.save_article_proposal(p_campaign uuid,p_expected_revision integer,p_article uuid,p_placement text,p_priority integer,p_desktop uuid,p_mobile uuid,p_remove boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.marketing_campaigns%rowtype; a public.marketing_assignments%rowtype; d text; k uuid; article_slug text; aid uuid; v_rule jsonb;
begin
 c:=marketing_v2_private.lock_editorial_draft(p_campaign,p_expected_revision);
 if p_article is null or p_placement is null or p_placement not in ('article_mid','article_end')
 or p_priority is null or p_priority not between 0 and 100 or p_remove is null
 or (p_remove and (p_desktop is not null or p_mobile is not null))
 then raise exception 'Invalid article proposal' using errcode='22023';end if;
 select * into a from public.marketing_assignments where campaign_id=c.id and placement_key=p_placement and content_id=p_article::text and category is null for update;
 if found and (a.enabled or a.creative_id is not null or a.starts_at is not null or a.ends_at is not null or not a.explicit_device_selection or a.priority not between 0 and 100 or a.revision>=2147483647)
 then raise exception 'Existing proposal not editable' using errcode='42501';end if;
 if p_remove then
  if a.id is null then raise exception 'Proposal unavailable' using errcode='22023';end if;
  aid:=a.id;
  delete from public.marketing_assignments where id=a.id;
 else
  select slug into article_slug from public.blog_posts where id=p_article for share;
  if not found then raise exception 'Unknown article' using errcode='22023';end if;
  -- Live article row share lock above serializes against explicit article rule writes.
  v_rule:=marketing_v2_private.editorial_rule(p_article,article_slug);
  if (v_rule->>'source'='legacy' and v_rule->>'partnerId' is null)
   or (v_rule->>'partnerId' is not null and v_rule->>'partnerId'<>c.partner_id::text)
  then raise exception 'Exclusive article partner mismatch' using errcode='22023';end if;
  perform 1 from public.marketing_placements where key=p_placement and family='article' and format='billboard' and not desktop_only for share;
  if not found then raise exception 'Incompatible placement' using errcode='22023';end if;
  if a.id is null and (select count(*) from public.marketing_assignments where campaign_id=c.id and content_id is not null)>=200
  then raise exception 'Article proposal limit' using errcode='22023';end if;
  foreach d in array array['desktop','mobile'] loop
   k:=case when d='desktop' then p_desktop else p_mobile end;
   if k is not null then
    perform 1 from public.marketing_creatives x join storage.objects o on o.bucket_id='marketing-v2-drafts' and o.name=x.storage_path
    join storage.buckets b on b.id=o.bucket_id and not b.public
    where x.id=k and x.campaign_id=c.id and x.device=d and x.format='billboard' and not x.approved
     and x.storage_path=c.id::text||'/'||x.id::text||'.png'
     and x.verified_at is not null and x.verified_mime='image/png' and x.verified_bytes between 1 and 2097152
     and x.checksum ~ '^[0-9a-f]{64}$' and o.metadata->>'size'=x.verified_bytes::text and o.metadata->>'mimetype'=x.verified_mime
    for share of x,o,b;
    if not found then raise exception 'Incompatible private creative' using errcode='22023';end if;
   end if;
  end loop;
  if a.id is null then
   insert into public.marketing_assignments(campaign_id,placement_key,content_id,priority,enabled,explicit_device_selection,desktop_creative_id,mobile_creative_id)
   values(c.id,p_placement,p_article::text,p_priority,false,true,p_desktop,p_mobile) returning id into aid;
  else
   aid:=a.id;
   update public.marketing_assignments set priority=p_priority,desktop_creative_id=p_desktop,mobile_creative_id=p_mobile,revision=a.revision+1 where id=aid;
  end if;
 end if;
 update public.marketing_campaigns set revision=c.revision+1,updated_at=now() where id=c.id;
 insert into public.marketing_change_log(actor_id,entity,entity_id,action,previous_revision,next_revision,reason)
 values(auth.uid(),'campaign',c.id::text,case when p_remove then 'draft_article_removed' else 'draft_article_saved' end,c.revision,c.revision+1,aid::text||':'||p_placement);
 return jsonb_build_object('id',c.id,'revision',c.revision+1,'assignmentId',aid,'removed',p_remove);
end $$;
revoke all on function marketing_v2_private.save_article_proposal(uuid,integer,uuid,text,integer,uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.save_article_proposal(uuid,integer,uuid,text,integer,uuid,uuid,boolean) to authenticated;
create function public.marketing_save_article_proposal(p_campaign uuid,p_expected_revision integer,p_article uuid,p_placement text,p_priority integer,p_desktop uuid,p_mobile uuid,p_remove boolean)
returns jsonb language sql security invoker set search_path='' as $$
 select marketing_v2_private.save_article_proposal(p_campaign,p_expected_revision,p_article,p_placement,p_priority,p_desktop,p_mobile,p_remove)
$$;
revoke all on function public.marketing_save_article_proposal(uuid,integer,uuid,text,integer,uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.marketing_save_article_proposal(uuid,integer,uuid,text,integer,uuid,uuid,boolean) to authenticated;

-- Existing general editor preserves scoped disabled proposals; no widening of public policy.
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
       (enabled or category is not null or creative_id is not null or starts_at is not null or ends_at is not null or
        (content_id is null and priority<>0) or
        (content_id is not null and (v_existing.partner_id<>v_partner or placement_key not in ('article_mid','article_end') or
         content_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or
         not explicit_device_selection or priority not between 0 and 100))))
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
 delete from public.marketing_assignments where campaign_id=v_id and content_id is null and category is null and not (placement_key=any(v_placements));
 insert into public.marketing_assignments(campaign_id,placement_key,enabled)
 select v_id,x,false from unnest(v_placements) x
 on conflict(campaign_id,placement_key,content_id,category) do nothing;
 insert into public.marketing_change_log(actor_id,entity,entity_id,action,previous_revision,next_revision,reason)
 values(v_actor,'campaign',v_id::text,case when p_id is null then 'draft_created' else 'draft_updated' end,
 v_previous,v_revision,'Save draft metadata and disabled placement proposals');
 return jsonb_build_object('id',v_id,'revision',v_revision);
end $$;
commit;
