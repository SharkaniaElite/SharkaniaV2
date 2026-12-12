-- Disposable-only minimal entity shapes matching verified hosted column types.
-- No personal/production records. All fixture DDL and DML roll back.
BEGIN;
CREATE TABLE public.clubs(id uuid PRIMARY KEY,slug text NOT NULL,is_approved boolean NOT NULL);
CREATE TABLE public.leagues(id uuid PRIMARY KEY,slug text NOT NULL,status text NOT NULL);
CREATE TABLE public.tournaments(id uuid PRIMARY KEY,slug text,club_id uuid NOT NULL REFERENCES public.clubs(id),league_id uuid REFERENCES public.leagues(id),status text NOT NULL,start_datetime timestamptz NOT NULL DEFAULT now(),results_uploaded boolean NOT NULL DEFAULT false);
CREATE TABLE public.glossary_terms(id uuid PRIMARY KEY,slug text NOT NULL,is_active boolean NOT NULL);
CREATE TABLE public.academy_modules(id uuid PRIMARY KEY,level text NOT NULL,price_coins integer NOT NULL,is_active boolean NOT NULL);
CREATE TABLE public.academy_lessons(id uuid PRIMARY KEY,module_id uuid NOT NULL REFERENCES public.academy_modules(id),slug text NOT NULL,is_active boolean NOT NULL);
DO $qa$
DECLARE club uuid:=gen_random_uuid(); league uuid:=gen_random_uuid(); tour uuid:=gen_random_uuid();
 term uuid:=gen_random_uuid(); mod uuid:=gen_random_uuid(); lesson uuid:=gen_random_uuid(); promo uuid:=gen_random_uuid();
 wpt uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); ctx jsonb; p text; role_name text;
 today date:=(statement_timestamp() AT TIME ZONE 'America/Santiago')::date;
 promo_tags text[]:=array['partner:qa-context-wpt','verified-on:'||((statement_timestamp() AT TIME ZONE 'America/Santiago')::date-1)::text,
 'review-by:'||((statement_timestamp() AT TIME ZONE 'America/Santiago')::date+1)::text,
 'official-end:'||((statement_timestamp() AT TIME ZONE 'America/Santiago')::date+1)::text];
BEGIN
 INSERT INTO public.marketing_partners(id,slug,name,active) VALUES
 (wpt,'qa-context-wpt','Synthetic reviewed sponsor',true),(other,'qa-context-other','Synthetic other sponsor',true);
 INSERT INTO public.clubs VALUES(club,'qa-context-club',true);
 INSERT INTO public.leagues VALUES(league,'qa-context-league','active');
 INSERT INTO public.tournaments(id,slug,club_id,league_id,status) VALUES(tour,'qa-context-tournament',club,league,'scheduled');
 INSERT INTO public.glossary_terms VALUES(term,'qa-context-term',true);
 INSERT INTO public.academy_modules VALUES(mod,'fundamentos',0,true);
 INSERT INTO public.academy_lessons VALUES(lesson,mod,'qa-context-lesson',true);
 INSERT INTO public.blog_posts(id,slug,title,category,published,published_at,tags,body)
 VALUES(promo,'qa-context-promotion','Synthetic promotion','Promociones',true,now()-interval '1 day',promo_tags,'[]');
 INSERT INTO marketing_v2_private.article_editorial_rules(article_id,partner_id,revision) VALUES(promo,wpt,1);
 UPDATE marketing_v2_private.publication_control SET enabled=true,emergency_off=false WHERE singleton;
 IF marketing_v2_private.read_reviewed_surface_context('/tournament/qa-context-tournament') IS NOT NULL THEN RAISE EXCEPTION 'Unreviewed context delivered'; END IF;
 INSERT INTO marketing_v2_private.surface_context_reviews(path,family,entity_id,partner_id,editorial_relevant,enabled,evidence_url,reviewed_at,review_due_at)
 SELECT x.path,x.family,x.entity_id,x.partner_id,x.relevant,true,'https://source.example/review',now()-interval '1 day',now()+interval '1 day'
 FROM (VALUES
 ('/tournament/qa-context-tournament','tournament',tour,wpt,false),
 ('/clubs/qa-context-club','club',club,wpt,false),
 ('/leagues/qa-context-league','league',league,wpt,false),
 ('/glosario/qa-context-term','education',term,NULL::uuid,true),
 ('/academia/fundamentos','education',mod,NULL::uuid,true),
 ('/academia/fundamentos/qa-context-lesson','education',lesson,NULL::uuid,true),
 ('/glosario','education',NULL::uuid,NULL::uuid,true),
 ('/promociones/qa-context-promotion','promotion_detail',promo,wpt,false)) x(path,family,entity_id,partner_id,relevant);
 FOR p IN SELECT path FROM marketing_v2_private.surface_context_reviews LOOP
  ctx:=marketing_v2_private.read_reviewed_surface_context(p);
  IF ctx IS NULL OR ctx->>'path' IS DISTINCT FROM p OR ctx->>'contentId' IS NULL THEN RAISE EXCEPTION 'Missing reviewed context: %',p; END IF;
 END LOOP;
 IF marketing_v2_private.read_reviewed_surface_context('/clubs/qa-context-club')->'sponsorship'->>'partnerId' IS DISTINCT FROM wpt::text THEN RAISE EXCEPTION 'Exclusive sponsor mismatch'; END IF;
 IF marketing_v2_private.read_reviewed_surface_context('/glosario')->>'contentId' IS DISTINCT FROM (SELECT id::text FROM marketing_v2_private.surface_context_reviews WHERE path='/glosario') THEN RAISE EXCEPTION 'Static registry identity mismatch'; END IF;
 FOREACH p IN ARRAY ARRAY['/admin','/tournament/'||tour::text,'/clubs/qa-context-club/','/clubs/QA-context-club','/academia/elite/qa-context-lesson','/promociones/coinpoker','/promociones/ignition-bonus','/promociones/freeroll-diario'] LOOP
  IF marketing_v2_private.read_reviewed_surface_context(p) IS NOT NULL THEN RAISE EXCEPTION 'Unsupported path delivered: %',p; END IF;
 END LOOP;
 -- Rows exist for forged aliases/identities; the resolver must reject them, not
 -- merely pass because the registry has no entry.
 INSERT INTO marketing_v2_private.surface_context_reviews(path,family,entity_id,partner_id,editorial_relevant,enabled,evidence_url,reviewed_at,review_due_at)
 VALUES('/promociones/coinpoker','promotion_detail',promo,wpt,false,true,'https://source.example/review',now()-interval '1 day',now()+interval '1 day'),
 ('/academia/elite/qa-context-lesson','education',lesson,NULL,true,true,'https://source.example/review',now()-interval '1 day',now()+interval '1 day'),
 ('/tournament/'||tour::text,'tournament',tour,wpt,false,true,'https://source.example/review',now()-interval '1 day',now()+interval '1 day');
 FOREACH p IN ARRAY ARRAY['/promociones/coinpoker','/academia/elite/qa-context-lesson','/tournament/'||tour::text] LOOP
  IF marketing_v2_private.read_reviewed_surface_context(p) IS NOT NULL THEN RAISE EXCEPTION 'Forged registry path delivered: %',p; END IF;
 END LOOP;
 UPDATE marketing_v2_private.surface_context_reviews SET entity_id=gen_random_uuid() WHERE path='/clubs/qa-context-club';
 IF marketing_v2_private.read_reviewed_surface_context('/clubs/qa-context-club') IS NOT NULL THEN RAISE EXCEPTION 'Stale reviewed identity delivered'; END IF;
 UPDATE marketing_v2_private.surface_context_reviews SET entity_id=club WHERE path='/clubs/qa-context-club';
 UPDATE public.clubs SET is_approved=false WHERE id=club;
 IF marketing_v2_private.read_reviewed_surface_context('/clubs/qa-context-club') IS NOT NULL OR marketing_v2_private.read_reviewed_surface_context('/tournament/qa-context-tournament') IS NOT NULL THEN RAISE EXCEPTION 'Unapproved club delivered'; END IF;
 UPDATE public.clubs SET is_approved=true WHERE id=club;
 UPDATE public.tournaments SET status='cancelled' WHERE id=tour;
 IF marketing_v2_private.read_reviewed_surface_context('/tournament/qa-context-tournament') IS NOT NULL THEN RAISE EXCEPTION 'Cancelled tournament delivered'; END IF;
 UPDATE public.tournaments SET status='completed',start_datetime=statement_timestamp()-interval '168 hours',results_uploaded=false WHERE id=tour;
 IF marketing_v2_private.read_reviewed_surface_context('/tournament/qa-context-tournament') IS NOT NULL THEN RAISE EXCEPTION 'Archived tournament without results delivered'; END IF;
 UPDATE public.tournaments SET results_uploaded=true WHERE id=tour;
 IF marketing_v2_private.read_reviewed_surface_context('/tournament/qa-context-tournament') IS NULL THEN RAISE EXCEPTION 'Historical results should remain public'; END IF;
 UPDATE public.tournaments SET start_datetime=statement_timestamp()-interval '167 hours 59 minutes',results_uploaded=false WHERE id=tour;
 IF (marketing_v2_private.read_reviewed_surface_context('/tournament/qa-context-tournament')->>'reviewUntil')::timestamptz IS DISTINCT FROM statement_timestamp()+interval '1 minute' THEN RAISE EXCEPTION 'Tournament context lease exceeds archive boundary'; END IF;
 UPDATE public.tournaments SET status='scheduled',start_datetime=statement_timestamp(),results_uploaded=false WHERE id=tour;
 UPDATE marketing_v2_private.surface_context_reviews SET partner_id=other WHERE path='/leagues/qa-context-league';
 IF marketing_v2_private.read_reviewed_surface_context('/tournament/qa-context-tournament') IS NOT NULL THEN RAISE EXCEPTION 'Conflicting league sponsor delivered'; END IF;
 UPDATE marketing_v2_private.surface_context_reviews SET partner_id=wpt WHERE path='/leagues/qa-context-league';
 INSERT INTO public.clubs VALUES(gen_random_uuid(),'qa-context-club',true);
 IF marketing_v2_private.read_reviewed_surface_context('/clubs/qa-context-club') IS NOT NULL THEN RAISE EXCEPTION 'Ambiguous slug delivered'; END IF;
 DELETE FROM public.clubs WHERE slug='qa-context-club' AND id<>club;
 UPDATE public.glossary_terms SET is_active=false WHERE id=term;
 IF marketing_v2_private.read_reviewed_surface_context('/glosario/qa-context-term') IS NOT NULL THEN RAISE EXCEPTION 'Inactive glossary term delivered'; END IF;
 UPDATE public.academy_modules SET price_coins=1 WHERE id=mod;
 IF marketing_v2_private.read_reviewed_surface_context('/academia/fundamentos') IS NOT NULL OR marketing_v2_private.read_reviewed_surface_context('/academia/fundamentos/qa-context-lesson') IS NOT NULL THEN RAISE EXCEPTION 'Paid module delivered'; END IF;
 UPDATE public.academy_modules SET price_coins=0 WHERE id=mod;
 UPDATE public.academy_lessons SET is_active=false WHERE id=lesson;
 IF marketing_v2_private.read_reviewed_surface_context('/academia/fundamentos/qa-context-lesson') IS NOT NULL THEN RAISE EXCEPTION 'Inactive lesson delivered'; END IF;
 UPDATE public.blog_posts SET tags=array_append(array_replace(promo_tags,'partner:qa-context-wpt','partner:qa-context-other'),NULL::text) WHERE id=promo;
 IF marketing_v2_private.read_reviewed_surface_context('/promociones/qa-context-promotion') IS NOT NULL THEN RAISE EXCEPTION 'Contradictory promotion tag delivered'; END IF;
 UPDATE public.blog_posts SET tags=array_append(promo_tags,'partner:qa-context-wpt') WHERE id=promo;
 IF marketing_v2_private.read_reviewed_surface_context('/promociones/qa-context-promotion') IS NOT NULL THEN RAISE EXCEPTION 'Ambiguous promotion partner tags delivered'; END IF;
 UPDATE public.blog_posts SET tags=array_replace(promo_tags,'official-end:'||(today+1)::text,'official-end:'||(today-1)::text) WHERE id=promo;
 IF marketing_v2_private.read_reviewed_surface_context('/promociones/qa-context-promotion') IS NOT NULL THEN RAISE EXCEPTION 'Expired promotion delivered'; END IF;
 UPDATE public.blog_posts SET tags=array_replace(promo_tags,'review-by:'||(today+1)::text,'review-by:2026-02-30') WHERE id=promo;
 IF marketing_v2_private.read_reviewed_surface_context('/promociones/qa-context-promotion') IS NOT NULL THEN RAISE EXCEPTION 'Invalid promotion date delivered'; END IF;
 UPDATE public.blog_posts SET tags=promo_tags WHERE id=promo;
 UPDATE marketing_v2_private.article_editorial_rules SET partner_id=other WHERE article_id=promo;
 IF marketing_v2_private.read_reviewed_surface_context('/promociones/qa-context-promotion') IS NOT NULL THEN RAISE EXCEPTION 'Changed promotion partner delivered'; END IF;
 UPDATE marketing_v2_private.article_editorial_rules SET partner_id=wpt WHERE article_id=promo;
 UPDATE public.blog_posts SET published=false WHERE id=promo;
 IF marketing_v2_private.read_reviewed_surface_context('/promociones/qa-context-promotion') IS NOT NULL THEN RAISE EXCEPTION 'Unpublished promotion delivered'; END IF;
 UPDATE marketing_v2_private.surface_context_reviews SET review_due_at=now()-interval '1 hour' WHERE path='/leagues/qa-context-league';
 IF marketing_v2_private.read_reviewed_surface_context('/leagues/qa-context-league') IS NOT NULL THEN RAISE EXCEPTION 'Expired review delivered'; END IF;
 UPDATE public.marketing_partners SET active=false WHERE id=wpt;
 IF marketing_v2_private.read_reviewed_surface_context('/tournament/qa-context-tournament') IS NOT NULL THEN RAISE EXCEPTION 'Inactive sponsor delivered'; END IF;
 UPDATE marketing_v2_private.publication_control SET enabled=false,emergency_off=true WHERE singleton;
 IF marketing_v2_private.read_reviewed_surface_context('/glosario') IS NOT NULL THEN RAISE EXCEPTION 'Publication OFF delivered'; END IF;
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  IF has_table_privilege(role_name,'marketing_v2_private.surface_context_reviews','SELECT,INSERT,UPDATE,DELETE') OR
     has_function_privilege(role_name,'marketing_v2_private.read_reviewed_surface_context(text)','EXECUTE') THEN RAISE EXCEPTION 'Unexpected API role access: %',role_name; END IF;
 END LOOP;
 RAISE NOTICE 'PASS: reviewed dynamic contexts, exact identity, exclusive partner, parent conflict, public visibility, education access, canonical promotion, expiry, OFF and API role denial';
END $qa$;
ROLLBACK;
