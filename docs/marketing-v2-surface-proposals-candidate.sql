-- NO GO: scoped draft assignments only. No approval, activation or public transport.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $guard$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.save_advanced_draft(uuid,integer,jsonb)') AND prosrc=$exact$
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
        (content_id is not null and (v_existing.partner_id<>v_partner or placement_key not in ('article_mid','article_end','article_sidebar') or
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
end $exact$ AND provolatile='v' AND prosecdef=true AND prorettype='jsonb'::regtype AND proconfig=ARRAY['search_path=""']) THEN RAISE EXCEPTION 'Unexpected function marketing_v2_private.save_advanced_draft'; END IF;
 IF to_regclass('marketing_v2_private.surface_assignment_reviews') IS NOT NULL THEN RAISE EXCEPTION 'Context binding already exists'; END IF;
 IF to_regprocedure('marketing_v2_private.read_surface_proposal(uuid,integer,text)') IS NOT NULL THEN RAISE EXCEPTION 'Context proposal candidate already exists'; END IF;
 IF to_regprocedure('public.marketing_read_surface_proposal(uuid,integer,text)') IS NOT NULL THEN RAISE EXCEPTION 'Context proposal candidate already exists'; END IF;
 IF to_regprocedure('marketing_v2_private.save_surface_proposal(uuid,integer,text,integer,integer,uuid,uuid,boolean,text,boolean)') IS NOT NULL THEN RAISE EXCEPTION 'Context proposal candidate already exists'; END IF;
 IF to_regprocedure('public.marketing_save_surface_proposal(uuid,integer,text,integer,integer,uuid,uuid,boolean,text,boolean)') IS NOT NULL THEN RAISE EXCEPTION 'Context proposal candidate already exists'; END IF;
END $guard$;
CREATE TABLE marketing_v2_private.surface_assignment_reviews(
 assignment_id uuid PRIMARY KEY REFERENCES public.marketing_assignments(id) ON DELETE CASCADE,
 context_id uuid NOT NULL REFERENCES marketing_v2_private.surface_context_reviews(id) ON DELETE RESTRICT,
 context_revision integer NOT NULL CHECK(context_revision>0)
);
ALTER TABLE marketing_v2_private.surface_assignment_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE marketing_v2_private.surface_assignment_reviews FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION marketing_v2_private.read_surface_proposal(p_campaign uuid,p_expected_revision integer,p_path text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.marketing_campaigns%ROWTYPE; r marketing_v2_private.surface_context_reviews%ROWTYPE; a public.marketing_assignments%ROWTYPE; binding marketing_v2_private.surface_assignment_reviews%ROWTYPE; ctx jsonb; slot text;
BEGIN
 PERFORM marketing_v2_private.check_creative_admin();
 IF p_path IS NULL OR length(p_path)>512 OR p_path !~ '^/[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*){0,2}$' THEN RAISE EXCEPTION 'Invalid context path' USING ERRCODE='22023'; END IF;
 SELECT * INTO c FROM public.marketing_campaigns WHERE id=p_campaign AND status='draft';
 IF NOT FOUND THEN RAISE EXCEPTION 'Draft unavailable' USING ERRCODE='42501'; END IF;
 IF c.revision IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'Draft revision conflict' USING ERRCODE='40001'; END IF;
 SELECT * INTO r FROM marketing_v2_private.surface_context_reviews WHERE path=p_path;
 IF NOT FOUND THEN RETURN NULL; END IF;
 slot:=CASE r.family WHEN 'tournament' THEN 'tournament_info' WHEN 'club' THEN 'club_info' WHEN 'league' THEN 'league_info' WHEN 'education' THEN 'education_end' WHEN 'promotion_detail' THEN 'promotion_detail' END;
 SELECT * INTO a FROM public.marketing_assignments WHERE campaign_id=c.id AND placement_key=slot AND content_id=coalesce(r.entity_id,r.id)::text AND category IS NULL;
 IF a.id IS NOT NULL THEN
  SELECT * INTO binding FROM marketing_v2_private.surface_assignment_reviews WHERE assignment_id=a.id;
  IF binding.context_id IS DISTINCT FROM r.id OR a.enabled OR NOT a.explicit_device_selection OR a.creative_id IS NOT NULL OR a.starts_at IS NOT NULL OR a.ends_at IS NOT NULL
   THEN RAISE EXCEPTION 'Existing context proposal not editable' USING ERRCODE='42501'; END IF;
 END IF;
 ctx:=CASE WHEN r.enabled THEN marketing_v2_private.evaluate_surface_context(r,false,false) ELSE NULL END;
 RETURN jsonb_build_object('path',r.path,'family',r.family,'placement',slot,'contextRevision',r.revision,'campaignRevision',c.revision,
 'partnerSlug',(SELECT slug FROM public.marketing_partners WHERE id=r.partner_id),
 'eligible',ctx IS NOT NULL AND (r.partner_id IS NULL OR r.partner_id=c.partner_id) AND EXISTS(SELECT 1 FROM public.marketing_partners WHERE id=c.partner_id AND slug='wptglobal'),
 'proposal',CASE WHEN a.id IS NULL THEN NULL ELSE jsonb_build_object('id',a.id,'priority',a.priority,'desktop',a.desktop_creative_id,'mobile',a.mobile_creative_id,'contextRevision',binding.context_revision) END);
END $$;
REVOKE ALL ON FUNCTION marketing_v2_private.read_surface_proposal(uuid,integer,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION marketing_v2_private.read_surface_proposal(uuid,integer,text) TO authenticated;
CREATE FUNCTION public.marketing_read_surface_proposal(p_campaign uuid,p_expected_revision integer,p_path text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT marketing_v2_private.read_surface_proposal(p_campaign,p_expected_revision,p_path)
$$;
REVOKE ALL ON FUNCTION public.marketing_read_surface_proposal(uuid,integer,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.marketing_read_surface_proposal(uuid,integer,text) TO authenticated;
CREATE FUNCTION marketing_v2_private.save_surface_proposal(p_campaign uuid,p_expected_revision integer,p_path text,p_context_revision integer,p_priority integer,p_desktop uuid,p_mobile uuid,p_remove boolean,p_reason text,p_confirmed boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.marketing_campaigns%ROWTYPE; r marketing_v2_private.surface_context_reviews%ROWTYPE; a public.marketing_assignments%ROWTYPE; binding marketing_v2_private.surface_assignment_reviews%ROWTYPE;
 ctx jsonb; slot text; cid text; aid uuid; d text; k uuid;
BEGIN
 PERFORM marketing_v2_private.check_creative_admin();
 IF p_path IS NULL OR length(p_path)>512 OR p_path !~ '^/[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*){0,2}$'
 OR p_context_revision IS NULL OR p_context_revision<1 OR p_priority IS NULL OR p_priority NOT BETWEEN 0 AND 100
 OR p_remove IS NULL OR p_confirmed IS DISTINCT FROM true OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500
 OR (p_remove AND (p_desktop IS NOT NULL OR p_mobile IS NOT NULL))
 THEN RAISE EXCEPTION 'Invalid or unconfirmed context proposal' USING ERRCODE='22023'; END IF;
 -- Registry first, then campaign. Serializes review revision against assignment writes.
 LOCK TABLE marketing_v2_private.surface_context_reviews IN SHARE MODE;
 c:=marketing_v2_private.lock_editorial_draft(p_campaign,p_expected_revision);
 SELECT * INTO r FROM marketing_v2_private.surface_context_reviews WHERE path=p_path;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unknown reviewed path' USING ERRCODE='22023'; END IF;
 IF r.revision<>p_context_revision THEN RAISE EXCEPTION 'Context revision conflict' USING ERRCODE='40001'; END IF;
 slot:=CASE r.family WHEN 'tournament' THEN 'tournament_info' WHEN 'club' THEN 'club_info' WHEN 'league' THEN 'league_info' WHEN 'education' THEN 'education_end' WHEN 'promotion_detail' THEN 'promotion_detail' END;
 cid:=coalesce(r.entity_id,r.id)::text;
 SELECT * INTO a FROM public.marketing_assignments WHERE campaign_id=c.id AND placement_key=slot AND content_id=cid AND category IS NULL FOR UPDATE;
 IF a.id IS NOT NULL THEN
  SELECT * INTO binding FROM marketing_v2_private.surface_assignment_reviews WHERE assignment_id=a.id FOR UPDATE;
  IF binding.context_id IS DISTINCT FROM r.id OR a.enabled OR NOT a.explicit_device_selection OR a.creative_id IS NOT NULL OR a.starts_at IS NOT NULL OR a.ends_at IS NOT NULL OR a.revision>=2147483647
   THEN RAISE EXCEPTION 'Existing context proposal not editable' USING ERRCODE='42501'; END IF;
 END IF;
 IF p_remove THEN
  IF a.id IS NULL THEN RAISE EXCEPTION 'Context proposal unavailable' USING ERRCODE='22023'; END IF;
  aid:=a.id; DELETE FROM public.marketing_assignments WHERE id=aid;
 ELSE
  ctx:=CASE WHEN r.enabled THEN marketing_v2_private.evaluate_surface_context(r,false,false) ELSE NULL END;
  IF ctx IS NULL OR ctx->>'contentId' IS DISTINCT FROM cid OR (r.partner_id IS NOT NULL AND r.partner_id<>c.partner_id)
   OR NOT EXISTS(SELECT 1 FROM public.marketing_partners WHERE id=c.partner_id AND slug='wptglobal')
   THEN RAISE EXCEPTION 'Unreviewed, expired or incompatible context' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM public.marketing_placements WHERE key=slot AND family=r.family AND format='compact' AND NOT desktop_only FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Incompatible context placement' USING ERRCODE='22023'; END IF;
  IF a.id IS NULL AND (SELECT count(*) FROM public.marketing_assignments WHERE campaign_id=c.id)>=200 THEN RAISE EXCEPTION 'Context proposal limit' USING ERRCODE='22023'; END IF;
  FOREACH d IN ARRAY ARRAY['desktop','mobile'] LOOP
   k:=CASE WHEN d='desktop' THEN p_desktop ELSE p_mobile END;
   IF k IS NOT NULL THEN
    PERFORM 1 FROM public.marketing_creatives x JOIN storage.objects o ON o.bucket_id='marketing-v2-drafts' AND o.name=x.storage_path
    JOIN storage.buckets b ON b.id=o.bucket_id AND NOT b.public
    WHERE x.id=k AND x.campaign_id=c.id AND x.device=d AND x.format='compact' AND NOT x.approved
     AND x.storage_path=c.id::text||'/'||x.id::text||'.png'
     AND x.verified_at IS NOT NULL AND x.verified_mime='image/png' AND x.verified_bytes BETWEEN 1 AND 2097152
     AND x.checksum ~ '^[0-9a-f]{64}$' AND o.metadata->>'size'=x.verified_bytes::text AND o.metadata->>'mimetype'=x.verified_mime
    FOR SHARE OF x,o,b;
    IF NOT FOUND THEN RAISE EXCEPTION 'Incompatible private creative' USING ERRCODE='22023'; END IF;
   END IF;
  END LOOP;
  IF a.id IS NULL THEN
   INSERT INTO public.marketing_assignments(campaign_id,placement_key,content_id,priority,enabled,explicit_device_selection,desktop_creative_id,mobile_creative_id)
   VALUES(c.id,slot,cid,p_priority,false,true,p_desktop,p_mobile) RETURNING id INTO aid;
   INSERT INTO marketing_v2_private.surface_assignment_reviews(assignment_id,context_id,context_revision) VALUES(aid,r.id,r.revision);
  ELSE
   aid:=a.id;
   UPDATE public.marketing_assignments SET priority=p_priority,desktop_creative_id=p_desktop,mobile_creative_id=p_mobile,revision=a.revision+1 WHERE id=aid;
   UPDATE marketing_v2_private.surface_assignment_reviews SET context_revision=r.revision WHERE assignment_id=aid;
  END IF;
 END IF;
 UPDATE public.marketing_campaigns SET revision=c.revision+1,updated_at=statement_timestamp() WHERE id=c.id;
 INSERT INTO public.marketing_change_log(actor_id,entity,entity_id,action,previous_revision,next_revision,reason)
 VALUES(auth.uid(),'campaign',c.id::text,CASE WHEN p_remove THEN 'draft_context_removed' ELSE 'draft_context_saved' END,c.revision,c.revision+1,
 jsonb_build_object('reason',btrim(p_reason),'assignmentId',aid,'path',r.path,'contextId',r.id,'contextRevision',r.revision,'placement',slot,'desktop',p_desktop,'mobile',p_mobile)::text);
 RETURN jsonb_build_object('id',c.id,'revision',c.revision+1,'assignmentId',aid,'removed',p_remove);
END $$;
REVOKE ALL ON FUNCTION marketing_v2_private.save_surface_proposal(uuid,integer,text,integer,integer,uuid,uuid,boolean,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION marketing_v2_private.save_surface_proposal(uuid,integer,text,integer,integer,uuid,uuid,boolean,text,boolean) TO authenticated;
CREATE FUNCTION public.marketing_save_surface_proposal(p_campaign uuid,p_expected_revision integer,p_path text,p_context_revision integer,p_priority integer,p_desktop uuid,p_mobile uuid,p_remove boolean,p_reason text,p_confirmed boolean)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT marketing_v2_private.save_surface_proposal(p_campaign,p_expected_revision,p_path,p_context_revision,p_priority,p_desktop,p_mobile,p_remove,p_reason,p_confirmed)
$$;
REVOKE ALL ON FUNCTION public.marketing_save_surface_proposal(uuid,integer,text,integer,integer,uuid,uuid,boolean,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.marketing_save_surface_proposal(uuid,integer,text,integer,integer,uuid,uuid,boolean,text,boolean) TO authenticated;
CREATE OR REPLACE FUNCTION marketing_v2_private.save_advanced_draft(p_id uuid, p_expected_revision integer, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        (content_id is not null and (v_existing.partner_id<>v_partner or (placement_key not in ('article_mid','article_end','article_sidebar') and NOT EXISTS(
         SELECT 1 FROM marketing_v2_private.surface_assignment_reviews b
         JOIN marketing_v2_private.surface_context_reviews r ON r.id=b.context_id
         WHERE b.assignment_id=marketing_assignments.id AND coalesce(r.entity_id,r.id)::text=marketing_assignments.content_id
         AND marketing_assignments.placement_key=CASE r.family WHEN 'tournament' THEN 'tournament_info' WHEN 'club' THEN 'club_info' WHEN 'league' THEN 'league_info' WHEN 'education' THEN 'education_end' WHEN 'promotion_detail' THEN 'promotion_detail' END)) or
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
end $function$;
COMMIT;
