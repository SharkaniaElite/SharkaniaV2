-- NO GO: private context foundation for the five remaining placements.
-- No seed rows, campaign mutations, public RPCs or API-role access.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $guard$
BEGIN
 IF md5(pg_get_functiondef(to_regprocedure('marketing_v2_private.read_publisher_content(text)'))) IS DISTINCT FROM '23f3df85d1752d76578b11cdfe6fc1a5' THEN
  RAISE EXCEPTION 'Unexpected publisher content baseline';
 END IF;
 IF to_regclass('marketing_v2_private.surface_context_reviews') IS NOT NULL OR to_regprocedure('marketing_v2_private.read_reviewed_surface_context(text)') IS NOT NULL THEN
  RAISE EXCEPTION 'Context candidate already exists; review drift';
 END IF;
END $guard$;
CREATE TABLE marketing_v2_private.surface_context_reviews(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 path text NOT NULL UNIQUE CHECK(length(path)<=512 AND path ~ '^/[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*){0,2}$'),
 family text NOT NULL CHECK(family IN ('tournament','club','league','education','promotion_detail')),
 entity_id uuid,
 partner_id uuid REFERENCES public.marketing_partners(id) ON DELETE RESTRICT,
 editorial_relevant boolean NOT NULL DEFAULT false,
 enabled boolean NOT NULL DEFAULT false,
 evidence_url text NOT NULL CHECK(marketing_v2_private.publication_host(evidence_url) IS NOT NULL),
 reviewed_at timestamptz NOT NULL CHECK(isfinite(reviewed_at)),
 review_due_at timestamptz NOT NULL CHECK(isfinite(review_due_at) AND review_due_at>reviewed_at),
 revision integer NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 2147483647),
 CHECK(family NOT IN ('club','league','promotion_detail') OR partner_id IS NOT NULL),
 CHECK(family<>'education' OR editorial_relevant),
 CHECK(entity_id IS NOT NULL OR (family='education' AND path IN ('/sistema-elo','/glosario','/academia')))
);
ALTER TABLE marketing_v2_private.surface_context_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE marketing_v2_private.surface_context_reviews FROM PUBLIC,anon,authenticated,service_role;

-- Explicit reviewed path plus live entity. Never infer commercial affiliation from a room/name.
-- Static education IDs are registry IDs, never fabricated IDs of content tables.
-- Invoker only; future existing service-only definer wrapper may call it after integration review.
CREATE FUNCTION marketing_v2_private.read_reviewed_surface_context(p_path text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $function$
DECLARE r marketing_v2_private.surface_context_reviews%ROWTYPE;
 v_slug text; v_level text; v_id uuid; v_partner_slug text; v_rule jsonb; v_count bigint;
 v_tags text[]; v_checked text; v_review text; v_end text;
 v_today date:=(statement_timestamp() AT TIME ZONE 'America/Santiago')::date;
BEGIN
 IF p_path IS NULL OR length(p_path)>512 OR p_path !~ '^/[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*){0,2}$' THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM marketing_v2_private.publication_control WHERE singleton AND enabled AND NOT emergency_off) THEN RETURN NULL; END IF;
 SELECT * INTO r FROM marketing_v2_private.surface_context_reviews WHERE path=p_path AND enabled
 AND reviewed_at<=statement_timestamp() AND review_due_at>statement_timestamp();
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF r.partner_id IS NOT NULL THEN
  SELECT slug INTO v_partner_slug FROM public.marketing_partners WHERE id=r.partner_id AND active;
  IF NOT FOUND THEN RETURN NULL; END IF;
 END IF;
 v_slug:=split_part(p_path,'/',3);
 CASE r.family
 WHEN 'tournament' THEN
  IF p_path !~ '^/tournament/[a-z0-9]+(-[a-z0-9]+)*$' THEN RETURN NULL; END IF;
  SELECT count(*) INTO v_count FROM public.tournaments WHERE slug=v_slug;
  IF v_count<>1 THEN RETURN NULL; END IF;
  SELECT t.id,CASE WHEN t.results_uploaded IS TRUE THEN r.review_due_at ELSE least(r.review_due_at,t.start_datetime+interval '168 hours') END INTO v_id,r.review_due_at FROM public.tournaments t JOIN public.clubs c ON c.id=t.club_id AND c.is_approved
  WHERE t.slug=v_slug AND t.status::text IN ('scheduled','live','late_registration','completed')
  AND (t.results_uploaded IS TRUE OR t.start_datetime>statement_timestamp()-interval '168 hours');
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- An existing exclusive parent review must not be contradicted, even if expired or disabled.
  IF EXISTS(SELECT 1 FROM public.tournaments t JOIN marketing_v2_private.surface_context_reviews parent
    ON ((parent.family='club' AND parent.entity_id=t.club_id) OR (parent.family='league' AND parent.entity_id=t.league_id))
    WHERE t.id=v_id AND parent.partner_id IS NOT NULL AND parent.partner_id IS DISTINCT FROM r.partner_id)
  THEN RETURN NULL; END IF;
 WHEN 'club' THEN
  IF p_path !~ '^/clubs/[a-z0-9]+(-[a-z0-9]+)*$' OR r.partner_id IS NULL THEN RETURN NULL; END IF;
  SELECT count(*) INTO v_count FROM public.clubs WHERE slug=v_slug;
  IF v_count<>1 THEN RETURN NULL; END IF;
  SELECT id INTO v_id FROM public.clubs WHERE slug=v_slug AND is_approved;
 WHEN 'league' THEN
  IF p_path !~ '^/leagues/[a-z0-9]+(-[a-z0-9]+)*$' OR r.partner_id IS NULL THEN RETURN NULL; END IF;
  SELECT count(*) INTO v_count FROM public.leagues WHERE slug=v_slug;
  IF v_count<>1 THEN RETURN NULL; END IF;
  SELECT id INTO v_id FROM public.leagues WHERE slug=v_slug AND status::text IN ('upcoming','active','finished');
 WHEN 'education' THEN
  IF NOT r.editorial_relevant THEN RETURN NULL; END IF;
  IF p_path IN ('/sistema-elo','/glosario','/academia') THEN
   IF r.entity_id IS NOT NULL THEN RETURN NULL; END IF;
   v_id:=r.id;
  ELSIF p_path ~ '^/glosario/[a-z0-9]+(-[a-z0-9]+)*$' THEN
   SELECT count(*) INTO v_count FROM public.glossary_terms WHERE slug=v_slug;
   IF v_count<>1 THEN RETURN NULL; END IF;
   SELECT id INTO v_id FROM public.glossary_terms WHERE slug=v_slug AND is_active;
  ELSIF p_path ~ '^/academia/[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*)?$' THEN
   v_level:=v_slug; v_slug:=split_part(p_path,'/',4);
   SELECT count(*) INTO v_count FROM public.academy_modules WHERE level::text=v_level;
   IF v_count<>1 THEN RETURN NULL; END IF;
   IF v_slug='' THEN
    SELECT id INTO v_id FROM public.academy_modules WHERE level::text=v_level AND is_active AND price_coins=0;
   ELSE
    SELECT count(*) INTO v_count FROM public.academy_lessons WHERE slug=v_slug;
    IF v_count<>1 THEN RETURN NULL; END IF;
    SELECT l.id INTO v_id FROM public.academy_lessons l JOIN public.academy_modules m ON m.id=l.module_id
    WHERE l.slug=v_slug AND l.is_active AND m.level::text=v_level AND m.is_active AND m.price_coins=0;
   END IF;
  ELSE RETURN NULL; END IF;
 WHEN 'promotion_detail' THEN
  -- Only canonical editorial promotions with an explicit existing article partner rule.
  -- Static partner-specific routes and reserved static promotion paths are not blog posts.
  IF p_path !~ '^/promociones/[a-z0-9]+(-[a-z0-9]+)*$' OR p_path IN ('/promociones/freeroll-diario','/promociones/ignition-bonus','/promociones/coinpoker') OR r.partner_id IS NULL THEN RETURN NULL; END IF;
  SELECT count(*) INTO v_count FROM public.blog_posts WHERE slug=v_slug AND published;
  IF v_count<>1 THEN RETURN NULL; END IF;
  SELECT id INTO v_id FROM public.blog_posts WHERE slug=v_slug AND published AND category='Promociones'
   AND published_at IS NOT NULL AND published_at<=statement_timestamp() AND jsonb_typeof(to_jsonb(body))='array';
  IF v_id IS NULL THEN RETURN NULL; END IF;
  v_rule:=marketing_v2_private.editorial_rule(v_id,v_slug);
  IF v_rule->>'partnerId' IS DISTINCT FROM r.partner_id::text THEN RETURN NULL; END IF;
  -- Preserve the article's explicit partner and editorial validity; missing/ambiguous
  -- verification or review dates cannot be made current by a registry review alone.
  SELECT coalesce(tags,ARRAY[]::text[]) INTO v_tags FROM public.blog_posts WHERE id=v_id;
  IF (SELECT count(*) FROM unnest(v_tags) tag WHERE lower(tag) LIKE 'partner:%')<>1 OR
     (('partner:'||v_partner_slug)=ANY(v_tags)) IS NOT TRUE OR
     (SELECT count(*) FROM unnest(v_tags) tag WHERE lower(tag) LIKE 'verified-on:%')<>1 OR
     (SELECT count(*) FROM unnest(v_tags) tag WHERE lower(tag) LIKE 'review-by:%')<>1 OR
     (SELECT count(*) FROM unnest(v_tags) tag WHERE lower(tag) LIKE 'official-end:%')>1
  THEN RETURN NULL; END IF;
  SELECT substring(tag FROM 13) INTO v_checked FROM unnest(v_tags) tag WHERE tag LIKE 'verified-on:%';
  SELECT substring(tag FROM 11) INTO v_review FROM unnest(v_tags) tag WHERE tag LIKE 'review-by:%';
  SELECT substring(tag FROM 14) INTO v_end FROM unnest(v_tags) tag WHERE tag LIKE 'official-end:%';
  IF v_checked IS NULL OR v_checked !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR
     v_review IS NULL OR v_review !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR
     EXISTS(SELECT 1 FROM unnest(v_tags) tag WHERE lower(tag) LIKE 'official-end:%') AND
      (v_end IS NULL OR v_end !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
  THEN RETURN NULL; END IF;
  IF v_checked::date>v_today OR v_review::date<v_today OR v_review::date<v_checked::date OR
     (v_end IS NOT NULL AND v_end::date<v_today) THEN RETURN NULL; END IF;
 ELSE RETURN NULL;
 END CASE;
 IF v_id IS NULL OR (r.entity_id IS NOT NULL AND r.entity_id IS DISTINCT FROM v_id) OR
  (r.entity_id IS NULL AND v_id IS DISTINCT FROM r.id) THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('path',r.path,'family',r.family,'contentId',v_id,
  'editoriallyRelevant',r.editorial_relevant,
  'sponsorship',CASE WHEN r.partner_id IS NULL THEN jsonb_build_object('kind','none') ELSE
    jsonb_build_object('kind','exclusive','partnerId',r.partner_id,'partnerSlug',v_partner_slug) END,
  'reviewUntil',r.review_due_at,'contextRevision',r.revision);
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION marketing_v2_private.read_reviewed_surface_context(text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
