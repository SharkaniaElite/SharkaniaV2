-- NO GO. Service-only reviewed content and exact assignment proof. No public mount or event wiring.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $guard$
BEGIN
 IF md5(pg_get_functiondef(to_regprocedure('marketing_v2_private.read_publisher_content(text)'))) IS DISTINCT FROM '23f3df85d1752d76578b11cdfe6fc1a5'
 OR md5(pg_get_functiondef(to_regprocedure('public.marketing_read_publisher_content(text)'))) IS DISTINCT FROM 'e5e73acf95b4d79f3da7adc2beac1be2'
 THEN RAISE EXCEPTION 'Unexpected publisher content baseline'; END IF;
 IF to_regprocedure('marketing_v2_private.evaluate_surface_context(marketing_v2_private.surface_context_reviews,boolean,boolean)') IS NULL THEN RAISE EXCEPTION 'Missing reviewed contexts admin candidate'; END IF;
 IF to_regprocedure('marketing_v2_private.read_reviewed_publisher_snapshot(text,integer,text,text,text,integer)') IS NOT NULL THEN RAISE EXCEPTION 'Reviewed publisher candidate already exists'; END IF;
 IF to_regprocedure('public.marketing_read_reviewed_publisher_snapshot(text,integer,text,text,text,integer)') IS NOT NULL THEN RAISE EXCEPTION 'Reviewed publisher candidate already exists'; END IF;
 IF to_regprocedure('marketing_v2_private.read_reviewed_publisher_proof(text,integer,text,text,text,integer,uuid)') IS NOT NULL THEN RAISE EXCEPTION 'Reviewed publisher candidate already exists'; END IF;
 IF to_regprocedure('public.marketing_read_reviewed_publisher_proof(text,integer,text,text,text,integer,uuid)') IS NOT NULL THEN RAISE EXCEPTION 'Reviewed publisher candidate already exists'; END IF;
END $guard$;
create or replace function marketing_v2_private.read_publisher_content(p_path text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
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
end $$;
CREATE FUNCTION marketing_v2_private.read_reviewed_publisher_snapshot(p_country text,p_declared_age integer,p_device text,p_path text,p_placement text,p_context_revision integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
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
END $$;
REVOKE ALL ON FUNCTION marketing_v2_private.read_reviewed_publisher_snapshot(text,integer,text,text,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION marketing_v2_private.read_reviewed_publisher_snapshot(text,integer,text,text,text,integer) TO service_role;
CREATE FUNCTION public.marketing_read_reviewed_publisher_snapshot(p_country text,p_declared_age integer,p_device text,p_path text,p_placement text,p_context_revision integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT marketing_v2_private.read_reviewed_publisher_snapshot(p_country,p_declared_age,p_device,p_path,p_placement,p_context_revision)
$$;
REVOKE ALL ON FUNCTION public.marketing_read_reviewed_publisher_snapshot(text,integer,text,text,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.marketing_read_reviewed_publisher_snapshot(text,integer,text,text,text,integer) TO service_role;
CREATE FUNCTION marketing_v2_private.read_reviewed_publisher_proof(p_country text,p_declared_age integer,p_device text,p_path text,p_placement text,p_context_revision integer,p_creative uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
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
END $$;
REVOKE ALL ON FUNCTION marketing_v2_private.read_reviewed_publisher_proof(text,integer,text,text,text,integer,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION marketing_v2_private.read_reviewed_publisher_proof(text,integer,text,text,text,integer,uuid) TO service_role;
CREATE FUNCTION public.marketing_read_reviewed_publisher_proof(p_country text,p_declared_age integer,p_device text,p_path text,p_placement text,p_context_revision integer,p_creative uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT marketing_v2_private.read_reviewed_publisher_proof(p_country,p_declared_age,p_device,p_path,p_placement,p_context_revision,p_creative)
$$;
REVOKE ALL ON FUNCTION public.marketing_read_reviewed_publisher_proof(text,integer,text,text,text,integer,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.marketing_read_reviewed_publisher_proof(text,integer,text,text,text,integer,uuid) TO service_role;
COMMIT;
