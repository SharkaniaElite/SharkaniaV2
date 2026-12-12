-- NO GO: foundation only; never remove reviewed context history.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
-- Block concurrent review writes before testing for historical rows.
LOCK TABLE marketing_v2_private.surface_context_reviews IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM marketing_v2_private.surface_context_reviews) THEN
  RAISE EXCEPTION 'Reviewed context history exists; preserve and use a reviewed forward correction';
 END IF;
 IF EXISTS(SELECT 1 FROM public.marketing_placements WHERE key IN ('tournament_info','club_info','league_info','education_end','promotion_detail') AND enabled)
 OR EXISTS(SELECT 1 FROM public.marketing_assignments WHERE placement_key IN ('tournament_info','club_info','league_info','education_end','promotion_detail') AND enabled)
 OR EXISTS(SELECT 1 FROM marketing_v2_private.measurement_events WHERE placement IN ('tournament_info','club_info','league_info','education_end','promotion_detail')) THEN
  RAISE EXCEPTION 'Surface activated; no destructive rollback';
 END IF;
END $guard$;
DROP FUNCTION marketing_v2_private.read_reviewed_surface_context(text) RESTRICT;
DROP TABLE marketing_v2_private.surface_context_reviews RESTRICT;
COMMIT;
