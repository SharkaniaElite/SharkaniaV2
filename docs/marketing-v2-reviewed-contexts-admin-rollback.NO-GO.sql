-- NO GO: pre-review rollback only. Preserve all editorial and measurement history.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
LOCK TABLE marketing_v2_private.surface_context_reviews IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM marketing_v2_private.surface_context_reviews) OR EXISTS(SELECT 1 FROM public.marketing_change_log WHERE entity='surface_context_review') THEN
  RAISE EXCEPTION 'Reviewed context history exists; use a reviewed forward correction';
 END IF;
 IF EXISTS(SELECT 1 FROM public.marketing_placements WHERE key IN ('tournament_info','club_info','league_info','education_end','promotion_detail') AND enabled)
 OR EXISTS(SELECT 1 FROM public.marketing_assignments WHERE placement_key IN ('tournament_info','club_info','league_info','education_end','promotion_detail') AND enabled)
 OR EXISTS(SELECT 1 FROM marketing_v2_private.measurement_events WHERE placement IN ('tournament_info','club_info','league_info','education_end','promotion_detail')) THEN RAISE EXCEPTION 'Surface activated'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.read_reviewed_surface_context(text)') AND prosrc=$expected$
DECLARE r marketing_v2_private.surface_context_reviews%ROWTYPE;
BEGIN
 IF p_path IS NULL OR length(p_path)>512 OR p_path !~ '^/[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*){0,2}$' THEN RETURN NULL; END IF;
 SELECT * INTO r FROM marketing_v2_private.surface_context_reviews WHERE path=p_path;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN marketing_v2_private.evaluate_surface_context(r,true,false);
END $expected$ AND NOT prosecdef AND provolatile='s') THEN RAISE EXCEPTION 'Unexpected current reader'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.evaluate_surface_context(marketing_v2_private.surface_context_reviews,boolean,boolean)') AND prosrc=$expected_new$
DECLARE p_path text:=r.path; v_until timestamptz:=r.review_due_at;
 v_slug text; v_level text; v_id uuid; v_partner_slug text; v_rule jsonb; v_count bigint;
 v_tags text[]; v_checked text; v_review text; v_end text;
 v_today date:=(statement_timestamp() AT TIME ZONE 'America/Santiago')::date;
BEGIN
 IF p_path IS NULL OR length(p_path)>512 OR p_path !~ '^/[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*){0,2}$' THEN RETURN NULL; END IF;
 IF p_live IS NULL OR p_new_identity IS NULL OR p_live AND p_new_identity OR
 r.reviewed_at IS NULL OR r.reviewed_at>statement_timestamp() OR r.review_due_at IS NULL OR r.review_due_at<=statement_timestamp()
 OR p_live AND (r.enabled IS NOT TRUE OR NOT EXISTS(SELECT 1 FROM marketing_v2_private.publication_control WHERE singleton AND enabled AND NOT emergency_off))
 THEN RETURN NULL; END IF;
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
  SELECT t.id,CASE WHEN t.results_uploaded IS TRUE THEN r.review_due_at ELSE least(r.review_due_at,t.start_datetime+interval '168 hours') END INTO v_id,v_until FROM public.tournaments t JOIN public.clubs c ON c.id=t.club_id AND c.is_approved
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
  v_until:=least(v_until,(v_review::date+1)::timestamp AT TIME ZONE 'America/Santiago',CASE WHEN v_end IS NOT NULL THEN (v_end::date+1)::timestamp AT TIME ZONE 'America/Santiago' ELSE v_until END);
 ELSE RETURN NULL;
 END CASE;
 IF v_id IS NULL OR (r.entity_id IS NOT NULL AND r.entity_id IS DISTINCT FROM v_id) OR
  (r.entity_id IS NULL AND v_id IS DISTINCT FROM r.id AND NOT p_new_identity) THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('path',r.path,'family',r.family,'contentId',v_id,
  'editoriallyRelevant',r.editorial_relevant,
  'sponsorship',CASE WHEN r.partner_id IS NULL THEN jsonb_build_object('kind','none') ELSE
    jsonb_build_object('kind','exclusive','partnerId',r.partner_id,'partnerSlug',v_partner_slug) END,
  'reviewUntil',v_until,'contextRevision',r.revision);
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN NULL;
END $expected_new$ AND prosecdef=false AND provolatile='s' AND prorettype='jsonb'::regtype) THEN RAISE EXCEPTION 'Unexpected current function: marketing_v2_private.evaluate_surface_context'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.surface_review_admin_dto(marketing_v2_private.surface_context_reviews)') AND prosrc=$expected_new$
 SELECT jsonb_build_object('id',r.id,'path',r.path,'family',r.family,'entityId',r.entity_id,
 'partnerSlug',(SELECT slug FROM public.marketing_partners WHERE id=r.partner_id),
 'editoriallyRelevant',r.editorial_relevant,'enabled',r.enabled,'evidenceUrl',r.evidence_url,
 'reviewedAt',r.reviewed_at,'reviewDueAt',r.review_due_at,'revision',r.revision)
$expected_new$ AND prosecdef=false AND provolatile='s' AND prorettype='jsonb'::regtype) THEN RAISE EXCEPTION 'Unexpected current function: marketing_v2_private.surface_review_admin_dto'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.read_surface_review(text)') AND prosrc=$expected_new$
DECLARE r marketing_v2_private.surface_context_reviews%ROWTYPE;
BEGIN
 PERFORM marketing_v2_private.check_creative_admin();
 IF p_path IS NULL OR length(p_path)>512 OR p_path !~ '^/[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*){0,2}$' THEN
  RAISE EXCEPTION 'Invalid context path' USING ERRCODE='22023';
 END IF;
 SELECT * INTO r FROM marketing_v2_private.surface_context_reviews WHERE path=p_path;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN marketing_v2_private.surface_review_admin_dto(r);
END $expected_new$ AND prosecdef=true AND provolatile='v' AND prorettype='jsonb'::regtype) THEN RAISE EXCEPTION 'Unexpected current function: marketing_v2_private.read_surface_review'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('public.marketing_read_surface_review(text)') AND prosrc=$expected_new$
 SELECT marketing_v2_private.read_surface_review(p_path)
$expected_new$ AND prosecdef=false AND provolatile='v' AND prorettype='jsonb'::regtype) THEN RAISE EXCEPTION 'Unexpected current function: public.marketing_read_surface_review'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.save_surface_review(text,integer,text,text,boolean,text,timestamptz,boolean,text,boolean)') AND prosrc=$expected_new$
DECLARE old_row marketing_v2_private.surface_context_reviews%ROWTYPE; r marketing_v2_private.surface_context_reviews%ROWTYPE;
 prev jsonb; v_after jsonb; resolved jsonb; v_partner uuid; is_new boolean;
 ts timestamptz:=statement_timestamp();
BEGIN
 PERFORM marketing_v2_private.check_creative_admin();
 IF p_path IS NULL OR length(p_path)>512 OR p_path !~ '^/[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*){0,2}$'
 OR p_expected_revision IS NULL OR p_expected_revision NOT BETWEEN 0 AND 2147483646
 OR p_enabled IS NULL OR p_confirmed IS DISTINCT FROM true OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500
 THEN RAISE EXCEPTION 'Invalid or unconfirmed context review' USING ERRCODE='22023'; END IF;
 -- Serializes first review, CAS, and changes to related parent contexts. Future
 -- admission must use a compatible shared lock before its live entity checks.
 LOCK TABLE marketing_v2_private.surface_context_reviews IN SHARE ROW EXCLUSIVE MODE;
 SELECT * INTO old_row FROM marketing_v2_private.surface_context_reviews WHERE path=p_path FOR UPDATE;
 is_new:=NOT FOUND;
 IF coalesce(old_row.revision,0)<>p_expected_revision THEN RAISE EXCEPTION 'Context review revision conflict' USING ERRCODE='40001'; END IF;
 IF NOT is_new THEN prev:=marketing_v2_private.surface_review_admin_dto(old_row); END IF;
 IF NOT p_enabled THEN
  IF is_new OR NOT old_row.enabled OR p_family IS NOT NULL OR p_partner_slug IS NOT NULL OR p_editorial_relevant IS NOT NULL OR p_evidence_url IS NOT NULL OR p_review_due_at IS NOT NULL THEN
   RAISE EXCEPTION 'Revocation requires an existing enabled review and no replacement data' USING ERRCODE='22023';
  END IF;
  UPDATE marketing_v2_private.surface_context_reviews SET enabled=false,revision=revision+1 WHERE id=old_row.id RETURNING * INTO r;
 ELSE
  IF p_family IS NULL OR p_family NOT IN ('tournament','club','league','education','promotion_detail') OR
  p_editorial_relevant IS NULL OR p_evidence_url IS NULL OR length(p_evidence_url)>2000 OR
  marketing_v2_private.publication_host(p_evidence_url) IS NULL OR p_review_due_at IS NULL OR NOT isfinite(p_review_due_at)
  OR p_review_due_at<=ts OR p_review_due_at>ts+interval '90 days' OR
  (p_family='education' AND NOT p_editorial_relevant) OR (p_family<>'education' AND p_editorial_relevant)
  OR (p_family IN ('club','league','promotion_detail') AND p_partner_slug IS NULL)
  OR (NOT is_new AND old_row.family IS DISTINCT FROM p_family)
  THEN RAISE EXCEPTION 'Invalid editorial evidence or family' USING ERRCODE='22023'; END IF;
  IF p_partner_slug IS NOT NULL THEN
   IF p_partner_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR length(p_partner_slug)>80 THEN RAISE EXCEPTION 'Invalid partner' USING ERRCODE='22023'; END IF;
   SELECT id INTO v_partner FROM public.marketing_partners WHERE slug=p_partner_slug AND active FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Unknown or inactive partner' USING ERRCODE='22023'; END IF;
  END IF;
  r.id:=coalesce(old_row.id,gen_random_uuid()); r.path:=p_path; r.family:=p_family; r.entity_id:=old_row.entity_id;
  r.partner_id:=v_partner; r.editorial_relevant:=p_editorial_relevant; r.enabled:=true; r.evidence_url:=p_evidence_url;
  r.reviewed_at:=ts; r.review_due_at:=p_review_due_at; r.revision:=p_expected_revision+1;
  resolved:=marketing_v2_private.evaluate_surface_context(r,false,is_new);
  IF resolved IS NULL THEN RAISE EXCEPTION 'Content unavailable, ambiguous or incompatible with reviewed partner' USING ERRCODE='22023'; END IF;
  IF NOT (p_family='education' AND p_path IN ('/sistema-elo','/glosario','/academia')) THEN
   r.entity_id:=(resolved->>'contentId')::uuid;
  END IF;
  -- Existing reviewed identities never silently bind a reused slug to a different entity.
  IF NOT is_new AND old_row.entity_id IS DISTINCT FROM r.entity_id THEN RAISE EXCEPTION 'Reviewed entity changed' USING ERRCODE='22023'; END IF;
  INSERT INTO marketing_v2_private.surface_context_reviews SELECT (r).*
  ON CONFLICT(path) DO UPDATE SET partner_id=excluded.partner_id,editorial_relevant=excluded.editorial_relevant,
   enabled=excluded.enabled,evidence_url=excluded.evidence_url,reviewed_at=excluded.reviewed_at,review_due_at=excluded.review_due_at,revision=excluded.revision
  RETURNING * INTO r;
 END IF;
 v_after:=marketing_v2_private.surface_review_admin_dto(r);
 INSERT INTO public.marketing_change_log(actor_id,entity,entity_id,action,previous_revision,next_revision,reason)
 VALUES(auth.uid(),'surface_context_review',r.id::text,CASE WHEN p_enabled THEN 'context_reviewed' ELSE 'context_revoked' END,
 nullif(p_expected_revision,0),r.revision,jsonb_build_object('reason',btrim(p_reason),'before',prev,'after',v_after)::text);
 RETURN v_after;
END $expected_new$ AND prosecdef=true AND provolatile='v' AND prorettype='jsonb'::regtype) THEN RAISE EXCEPTION 'Unexpected current function: marketing_v2_private.save_surface_review'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('public.marketing_save_surface_review(text,integer,text,text,boolean,text,timestamptz,boolean,text,boolean)') AND prosrc=$expected_new$
 SELECT marketing_v2_private.save_surface_review(p_path,p_expected_revision,p_family,p_partner_slug,p_editorial_relevant,p_evidence_url,p_review_due_at,p_enabled,p_reason,p_confirmed)
$expected_new$ AND prosecdef=false AND provolatile='v' AND prorettype='jsonb'::regtype) THEN RAISE EXCEPTION 'Unexpected current function: public.marketing_save_surface_review'; END IF;
END $guard$;
DROP FUNCTION public.marketing_save_surface_review(text,integer,text,text,boolean,text,timestamptz,boolean,text,boolean) RESTRICT;
DROP FUNCTION public.marketing_read_surface_review(text) RESTRICT;
DROP FUNCTION marketing_v2_private.save_surface_review(text,integer,text,text,boolean,text,timestamptz,boolean,text,boolean) RESTRICT;
DROP FUNCTION marketing_v2_private.read_surface_review(text) RESTRICT;
DROP FUNCTION marketing_v2_private.surface_review_admin_dto(marketing_v2_private.surface_context_reviews) RESTRICT;
CREATE OR REPLACE FUNCTION marketing_v2_private.read_reviewed_surface_context(p_path text)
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
DROP FUNCTION marketing_v2_private.evaluate_surface_context(marketing_v2_private.surface_context_reviews,boolean,boolean) RESTRICT;
COMMIT;
