-- NO GO: preactivation rollback only. No review, event, assignment or data deletion.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
LOCK TABLE marketing_v2_private.surface_context_reviews IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM public.marketing_placements WHERE key IN ('tournament_info','club_info','league_info','education_end','promotion_detail') AND enabled)
 OR EXISTS(SELECT 1 FROM public.marketing_assignments WHERE placement_key IN ('tournament_info','club_info','league_info','education_end','promotion_detail') AND enabled)
 OR EXISTS(SELECT 1 FROM marketing_v2_private.measurement_events WHERE placement IN ('tournament_info','club_info','league_info','education_end','promotion_detail'))
 THEN RAISE EXCEPTION 'Reviewed surface activated; use forward correction'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.read_publisher_content(text)') AND prosrc=$exact$
declare article public.blog_posts%rowtype; rule jsonb; v_slug text; partner_slug text; h2 integer;
begin
 -- Only canonical articles or explicitly reviewed contexts, never guessed affiliation.
 if p_path is not null and p_path !~ '^/(noticias|blog)/' then
  return marketing_v2_private.read_reviewed_surface_context(p_path);
 end if;
 if p_path is null or p_path !~ '^/(noticias|blog)/[a-z0-9]+(-[a-z0-9]+)*$' or length(p_path)>512 then return null;end if;
 if not exists(select 1 from marketing_v2_private.publication_control where singleton and enabled and not emergency_off) then return null;end if;
 v_slug:=split_part(p_path,'/',3);
 if (select count(*) from public.blog_posts b where b.slug=v_slug and b.published)<>1 then return null;end if;
 select * into article from public.blog_posts b where b.slug=v_slug and b.published
 and p_path=(case when b.category='Noticias' then '/noticias/' when b.category='Promociones' then '/promociones/' else '/blog/' end)||b.slug;
 if not found or article.body is null or jsonb_typeof(to_jsonb(article.body))<>'array' then return null;end if;
 rule:=marketing_v2_private.editorial_rule(article.id,article.slug);
 if rule->>'partnerId' is not null then
  select p.slug into partner_slug from public.marketing_partners p where p.id=(rule->>'partnerId')::uuid and p.active;
  if partner_slug is null then return null;end if;
 elsif rule->>'source'='legacy' then return null;
 end if;
 select count(*) into h2 from jsonb_array_elements(to_jsonb(article.body)) x where x->>'type'='h2';
 return jsonb_build_object('path',p_path,'family','article','contentId',article.id,'articleLength',case when h2<3 then 'short' else 'long' end,
 'sponsorship',case when partner_slug is null then jsonb_build_object('kind','none') else jsonb_build_object('kind','exclusive','partnerId',rule->>'partnerId','partnerSlug',partner_slug) end);
end $exact$ AND provolatile='s' AND prosecdef=true AND prorettype='jsonb'::regtype) THEN RAISE EXCEPTION 'Unexpected function marketing_v2_private.read_publisher_content'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.read_reviewed_publisher_snapshot(text,integer,text,text,text,integer)') AND prosrc=$exact$
DECLARE ctx jsonb; cid text; sponsor uuid; sponsor_slug text; expected_place text; snap jsonb; chosen uuid; piece uuid; campaign uuid; partner uuid;
BEGIN
 IF p_context_revision IS NULL OR p_context_revision<1 OR p_declared_age IS DISTINCT FROM 18
 OR p_country IS NULL OR p_country !~ '^[A-Z]{2}$' OR p_device IS NULL OR p_device NOT IN ('desktop','mobile') OR p_placement IS NULL THEN RETURN NULL; END IF;
 ctx:=marketing_v2_private.read_reviewed_surface_context(p_path);
 IF ctx IS NULL OR (ctx->>'contextRevision')::integer IS DISTINCT FROM p_context_revision THEN RETURN NULL; END IF;
 expected_place:=CASE ctx->>'family' WHEN 'tournament' THEN 'tournament_info' WHEN 'club' THEN 'club_info'
 WHEN 'league' THEN 'league_info' WHEN 'education' THEN 'education_end' WHEN 'promotion_detail' THEN 'promotion_detail' END;
 IF expected_place IS NULL OR p_placement IS DISTINCT FROM expected_place THEN RETURN NULL; END IF;
 cid:=ctx->>'contentId';
 IF ctx->'sponsorship'->>'kind'='exclusive' THEN
  sponsor:=(ctx->'sponsorship'->>'partnerId')::uuid; sponsor_slug:=ctx->'sponsorship'->>'partnerSlug';
 END IF;
 -- All five require an exact reviewed content assignment. No generic fallback.
 -- Establish winning intent BEFORE filtering by country, creative or campaign eligibility.
 WITH intents AS (
 SELECT a.id,a.campaign_id,c.partner_id,case when p_device='desktop' then a.desktop_creative_id else a.mobile_creative_id end as piece_id,
 a.explicit_device_selection,dense_rank() over(order by a.priority DESC) as pos
 FROM public.marketing_assignments a JOIN public.marketing_campaigns c ON c.id=a.campaign_id
 WHERE a.enabled AND a.placement_key=p_placement AND a.content_id=cid AND a.category IS NULL
 AND (sponsor IS NULL OR c.partner_id=sponsor)
 AND (a.starts_at IS NULL OR a.starts_at<=statement_timestamp()) AND (a.ends_at IS NULL OR a.ends_at>statement_timestamp())
 ), unique_intent AS (
 SELECT * FROM intents WHERE pos=1 AND (SELECT count(*) FROM intents WHERE pos=1)=1 AND explicit_device_selection AND piece_id IS NOT NULL
 )
 SELECT id,piece_id,campaign_id,partner_id INTO chosen,piece,campaign,partner FROM unique_intent;
 IF NOT FOUND THEN RETURN NULL; END IF;
 snap:=marketing_v2_private.read_declared_page_snapshot(p_country,18,p_device,ARRAY[p_placement],cid,NULL,sponsor,sponsor_slug,'unknown',true);
 IF snap IS NULL OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(snap->'assignments') a WHERE a->>'id'=chosen::text AND a->>'creativeId'=piece::text) THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.marketing_creatives k WHERE k.id=piece AND nullif(btrim(k.editorial_title),'') IS NOT NULL
 AND k.editorial_destination_url IS NOT NULL AND k.editorial_source_url IS NOT NULL
 AND k.editorial_verified_on<=(statement_timestamp() AT TIME ZONE 'UTC')::date AND k.editorial_review_by>(statement_timestamp() AT TIME ZONE 'UTC')::date)
 THEN RETURN NULL; END IF;
 RETURN snap || jsonb_build_object(
 'assignments',(SELECT jsonb_agg(a) FROM jsonb_array_elements(snap->'assignments') a WHERE a->>'id'=chosen::text AND a->>'creativeId'=piece::text),
 'creatives',(SELECT jsonb_agg(k||jsonb_build_object('publisherEditorial',jsonb_build_object(
 'title',c.editorial_title,'sourceUrl',c.editorial_source_url,'destinationUrl',c.editorial_destination_url,
 'description',coalesce(c.editorial_description,''),'customText',coalesce(c.editorial_custom_text,''),'customCode',coalesce(c.editorial_custom_code,''),
 'reviewUntil',to_char(c.editorial_review_by::timestamp,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))))
 FROM jsonb_array_elements(snap->'creatives') k JOIN public.marketing_creatives c ON c.id::text=k->>'id' WHERE c.id=piece),
 'campaigns',(SELECT jsonb_agg(c) FROM jsonb_array_elements(snap->'campaigns') c WHERE c->>'id'=campaign::text),
 'permissions',(SELECT jsonb_agg(m) FROM jsonb_array_elements(snap->'permissions') m WHERE m->>'campaignId'=campaign::text),
 'partners',(SELECT jsonb_agg(p) FROM jsonb_array_elements(snap->'partners') p WHERE p->>'id'=partner::text));
END $exact$ AND provolatile='s' AND prosecdef=true AND prorettype='jsonb'::regtype) THEN RAISE EXCEPTION 'Unexpected function marketing_v2_private.read_reviewed_publisher_snapshot'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('public.marketing_read_reviewed_publisher_snapshot(text,integer,text,text,text,integer)') AND prosrc=$exact$
 SELECT marketing_v2_private.read_reviewed_publisher_snapshot(p_country,p_declared_age,p_device,p_path,p_placement,p_context_revision)
$exact$ AND provolatile='s' AND prosecdef=false AND prorettype='jsonb'::regtype) THEN RAISE EXCEPTION 'Unexpected function public.marketing_read_reviewed_publisher_snapshot'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.read_reviewed_publisher_proof(text,integer,text,text,text,integer,uuid)') AND prosrc=$exact$
DECLARE ctx jsonb; snap jsonb; sponsor uuid; sponsor_slug text;
BEGIN
 IF p_creative IS NULL THEN RETURN NULL; END IF;
 snap:=marketing_v2_private.read_reviewed_publisher_snapshot(p_country,p_declared_age,p_device,p_path,p_placement,p_context_revision);
 IF snap IS NULL OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(snap->'assignments') a WHERE a->>'creativeId'=p_creative::text) THEN RETURN NULL; END IF;
 ctx:=marketing_v2_private.read_reviewed_surface_context(p_path);
 IF ctx IS NULL OR (ctx->>'contextRevision')::integer IS DISTINCT FROM p_context_revision THEN RETURN NULL; END IF;
 IF ctx->'sponsorship'->>'kind'='exclusive' THEN
  sponsor:=(ctx->'sponsorship'->>'partnerId')::uuid; sponsor_slug:=ctx->'sponsorship'->>'partnerSlug';
 END IF;
 RETURN marketing_v2_private.read_declared_asset_proof(p_country,18,p_device,ARRAY[p_placement],ctx->>'contentId',NULL,sponsor,sponsor_slug,p_creative,'unknown',true);
END $exact$ AND provolatile='s' AND prosecdef=true AND prorettype='jsonb'::regtype) THEN RAISE EXCEPTION 'Unexpected function marketing_v2_private.read_reviewed_publisher_proof'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('public.marketing_read_reviewed_publisher_proof(text,integer,text,text,text,integer,uuid)') AND prosrc=$exact$
 SELECT marketing_v2_private.read_reviewed_publisher_proof(p_country,p_declared_age,p_device,p_path,p_placement,p_context_revision,p_creative)
$exact$ AND provolatile='s' AND prosecdef=false AND prorettype='jsonb'::regtype) THEN RAISE EXCEPTION 'Unexpected function public.marketing_read_reviewed_publisher_proof'; END IF;
END $guard$;
DROP FUNCTION public.marketing_read_reviewed_publisher_proof(text,integer,text,text,text,integer,uuid) RESTRICT;
DROP FUNCTION marketing_v2_private.read_reviewed_publisher_proof(text,integer,text,text,text,integer,uuid) RESTRICT;
DROP FUNCTION public.marketing_read_reviewed_publisher_snapshot(text,integer,text,text,text,integer) RESTRICT;
DROP FUNCTION marketing_v2_private.read_reviewed_publisher_snapshot(text,integer,text,text,text,integer) RESTRICT;
create or replace function marketing_v2_private.read_publisher_content(p_path text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare article public.blog_posts%rowtype; rule jsonb; v_slug text; partner_slug text; h2 integer;
begin
 if p_path is null or p_path !~ '^/(noticias|blog)/[a-z0-9]+(-[a-z0-9]+)*$' or length(p_path)>512 then return null;end if;
 if not exists(select 1 from marketing_v2_private.publication_control where singleton and enabled and not emergency_off) then return null;end if;
 v_slug:=split_part(p_path,'/',3);
 if (select count(*) from public.blog_posts b where b.slug=v_slug and b.published)<>1 then return null;end if;
 select * into article from public.blog_posts b where b.slug=v_slug and b.published
 and p_path=(case when b.category='Noticias' then '/noticias/' when b.category='Promociones' then '/promociones/' else '/blog/' end)||b.slug;
 if not found or article.body is null or jsonb_typeof(to_jsonb(article.body))<>'array' then return null;end if;
 rule:=marketing_v2_private.editorial_rule(article.id,article.slug);
 if rule->>'partnerId' is not null then
  select p.slug into partner_slug from public.marketing_partners p where p.id=(rule->>'partnerId')::uuid and p.active;
  if partner_slug is null then return null;end if;
 elsif rule->>'source'='legacy' then return null;
 end if;
 select count(*) into h2 from jsonb_array_elements(to_jsonb(article.body)) x where x->>'type'='h2';
 return jsonb_build_object('path',p_path,'family','article','contentId',article.id,'articleLength',case when h2<3 then 'short' else 'long' end,
 'sponsorship',case when partner_slug is null then jsonb_build_object('kind','none') else jsonb_build_object('kind','exclusive','partnerId',rule->>'partnerId','partnerSlug',partner_slug) end);
end $$;
COMMIT;
