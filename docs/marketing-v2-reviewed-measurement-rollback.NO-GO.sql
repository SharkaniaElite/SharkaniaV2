BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
LOCK TABLE marketing_v2_private.surface_context_reviews IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM public.marketing_placements WHERE key IN ('tournament_info','club_info','league_info','education_end','promotion_detail') AND enabled) OR EXISTS(SELECT 1 FROM public.marketing_assignments WHERE placement_key IN ('tournament_info','club_info','league_info','education_end','promotion_detail') AND enabled) OR EXISTS(SELECT 1 FROM marketing_v2_private.measurement_events WHERE placement IN ('tournament_info','club_info','league_info','education_end','promotion_detail')) OR EXISTS(SELECT 1 FROM marketing_v2_private.surface_assignment_reviews) OR EXISTS(SELECT 1 FROM public.marketing_change_log WHERE action IN ('draft_context_saved','draft_context_removed')) THEN RAISE EXCEPTION 'Reviewed activation or history exists; use forward correction'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.guest_measurement_context(text,text,jsonb)') AND prosrc=$exact$
declare pol marketing_v2_private.measurement_storage_control%rowtype; gp marketing_v2_private.guest_measurement_policy%rowtype;
 ctx jsonb; snap jsonb; expected jsonb; article_id text; sponsor_id uuid; sponsor_slug text;
 reviewed boolean:=false; context_revision integer; review_until timestamptz;
 placements text[]; family text; dev text; cid uuid; kid uuid; place text;
begin
 if p_country is null or p_country !~ '^[A-Z]{2}$' or p_country in ('XX','ZZ')
 or p_path is null or length(p_path)>512 or p_meta is null or jsonb_typeof(p_meta)<>'object'
 or pg_column_size(p_meta)>8192 then return null;end if;
 cid:=(p_meta->>'campaignId')::uuid;kid:=(p_meta->>'creativeId')::uuid;
 place:=p_meta->>'placement';dev:=p_meta->>'device';
 if cid is null or kid is null or place is null or dev is null or dev not in ('desktop','mobile') then return null;end if;
 perform 1 from marketing_v2_private.publication_control where singleton and enabled and not emergency_off for share;
 if not found then return null;end if;
 select * into pol from marketing_v2_private.measurement_storage_control where singleton and enabled for share;
 if not found then return null;end if;
 select * into gp from marketing_v2_private.guest_measurement_policy where singleton and enabled for share;
 if not found then return null;end if;
 IF place IN ('tournament_info','club_info','league_info','education_end','promotion_detail') THEN
  reviewed:=true;
  IF jsonb_typeof(p_meta->'contextRevision') IS DISTINCT FROM 'number' THEN RETURN NULL; END IF;
  context_revision:=(p_meta->>'contextRevision')::integer;
  ctx:=marketing_v2_private.lock_reviewed_measurement_context(p_path,place,context_revision);
  IF ctx IS NULL THEN RETURN NULL; END IF;
  family:=ctx->>'family';article_id:=ctx->>'contentId';placements:=array[place];
  review_until:=(ctx->>'reviewUntil')::timestamptz;
 elsif p_path='/' then family:='home';placements:=array['home_featured','home_directory'];
 elsif p_path='/promociones' then family:='promotion_directory';placements:=array['promotion_directory'];
 elsif p_path='/ranking' then family:='ranking';placements:=array['ranking_info'];
 elsif p_path='/calendar' then family:='calendar';placements:=array['calendar_info'];
 elsif p_path='/noticias' then family:='news_index';placements:=array['news_directory'];
 elsif p_path ~ '^/(noticias|blog)/[a-z0-9]+(-[a-z0-9]+)*$' then
  family:='article';
  -- The existing rule writer locks the article first; re-resolve after lock.
  perform 1 from public.blog_posts b where b.slug=split_part(p_path,'/',3) for share;
  ctx:=marketing_v2_private.read_publisher_content(p_path);
  if ctx is null then return null;end if;
  article_id:=ctx->>'contentId';
  sponsor_id:=(ctx->'sponsorship'->>'partnerId')::uuid;
  sponsor_slug:=ctx->'sponsorship'->>'partnerSlug';
  placements:=case when ctx->>'articleLength'='short' then array['article_end'] when dev='desktop' then array['article_mid','article_end','article_sidebar'] else array['article_mid','article_end'] end;
 else return null;end if;
 if not place=any(placements) then return null;end if;
 -- Current records, same row locks used by the storage layer. No write grants.
 IF reviewed THEN
 perform 1 from public.marketing_campaigns c join public.marketing_creatives k on k.campaign_id=c.id and k.id=kid
 join public.marketing_partners p on p.id=c.partner_id
 join public.marketing_market_permissions mkt on mkt.campaign_id=c.id and mkt.country_code=p_country
 join public.marketing_placements l on l.key=place
 where c.id=cid for share of c,k,p,mkt,l NOWAIT;
 ELSE
 perform 1 from public.marketing_campaigns c join public.marketing_creatives k on k.campaign_id=c.id and k.id=kid
 join public.marketing_partners p on p.id=c.partner_id
 join public.marketing_market_permissions mkt on mkt.campaign_id=c.id and mkt.country_code=p_country
 join public.marketing_placements l on l.key=place
 where c.id=cid for share of c,k,p,mkt,l;
 END IF;
 if not found then return null;end if;
 perform 1 from public.marketing_assignments a where a.placement_key=any(placements)
  and (a.content_id is null or a.content_id=article_id) order by a.id for share;
 IF reviewed THEN
  snap:=marketing_v2_private.read_reviewed_publisher_snapshot(p_country,18,dev,p_path,place,context_revision);
 ELSE
  snap:=marketing_v2_private.read_publisher_snapshot(p_country,18,dev,placements,article_id,null,sponsor_id,sponsor_slug);
 END IF;
 if snap is null then return null;end if;
 select jsonb_build_object('campaignId',c->>'id','creativeId',k->>'id','campaignRevision',c->'revision',
  'creativeRevision',k->'revision','partner',p->>'slug','placement',place,'family',family,'device',dev,
  'destinationUrl',k->'publisherEditorial'->>'destinationUrl','sourceUrl',k->'publisherEditorial'->>'sourceUrl',
  'affiliateHost',lower(substring(k->'publisherEditorial'->>'destinationUrl' from '^https://([A-Za-z0-9.-]+)(?:[/?#]|$)')),
  'termsHost',lower(substring(k->'publisherEditorial'->>'sourceUrl' from '^https://([A-Za-z0-9.-]+)(?:[/?#]|$)')))
 into expected
 from jsonb_array_elements(snap->'campaigns') c
 join jsonb_array_elements(snap->'partners') p on p->>'id'=c->>'partnerId'
 join jsonb_array_elements(snap->'creatives') k on k->>'campaignId'=c->>'id'
 where c->>'id'=cid::text and k->>'id'=kid::text
 and exists(select 1 from jsonb_array_elements(snap->'assignments') a
  where a->>'campaignId'=cid::text and a->>'placement'=place and a->>'creativeId'=kid::text)
 and (p->'approvedDestinationHosts') ? lower(substring(k->'publisherEditorial'->>'destinationUrl' from '^https://([A-Za-z0-9.-]+)(?:[/?#]|$)'));
 IF reviewed THEN
  IF review_until IS NULL OR review_until<=clock_timestamp() THEN RETURN NULL; END IF;
  expected:=expected||jsonb_build_object('contextRevision',context_revision);
 END IF;
 if expected is null or expected<>p_meta or expected->>'affiliateHost' is null or expected->>'termsHost' is null then return null;end if;
 return jsonb_build_object('epoch',pol.epoch,'policyEpoch',gp.epoch,'version',gp.version,'noticeSha256',gp.notice_sha256,'retainSeconds',pol.retain_seconds) || CASE WHEN reviewed THEN jsonb_build_object('reviewUntil',review_until) ELSE '{}'::jsonb END;
exception when lock_not_available or invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow then return null;
end$exact$ AND provolatile='v' AND prosecdef=false AND prorettype='jsonb'::regtype AND proconfig=ARRAY['search_path=""']) THEN RAISE EXCEPTION 'Unexpected function guest_measurement_context'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.publisher_measurement_context(uuid,uuid,uuid,uuid,text,text,jsonb)') AND prosrc=$exact$
declare d jsonb; m jsonb; pol marketing_v2_private.measurement_storage_control%rowtype;
 ctx jsonb; snap jsonb; expected jsonb; article_id text; sponsor_id uuid; sponsor_slug text;
 reviewed boolean:=false; context_revision integer; review_until timestamptz;
 placements text[]; family text; dev text; cid uuid; kid uuid; place text; session_end timestamptz;
begin
 if p_subject is null or p_session is null or p_display is null or p_measurement is null
 or p_country is null or p_country !~ '^[A-Z]{2}$' or p_country in ('XX','ZZ')
 or p_path is null or length(p_path)>512 or p_meta is null or jsonb_typeof(p_meta)<>'object'
 or pg_column_size(p_meta)>8192 then return null;end if;
 cid:=(p_meta->>'campaignId')::uuid;kid:=(p_meta->>'creativeId')::uuid;
 place:=p_meta->>'placement';dev:=p_meta->>'device';
 if cid is null or kid is null or place is null or dev is null or dev not in ('desktop','mobile') then return null;end if;
 perform 1 from marketing_v2_private.publication_control where singleton and enabled and not emergency_off for share;
 if not found then return null;end if;
 select * into pol from marketing_v2_private.measurement_storage_control where singleton and enabled for share;
 if not found then return null;end if;
 perform 1 from marketing_v2_private.consent_policy where purpose in ('commercial_display','commercial_measurement') order by purpose for share;
 perform 1 from marketing_v2_private.consent_state where subject=p_subject and purpose in ('commercial_display','commercial_measurement') order by purpose for share;
 select s.not_after into session_end from auth.sessions s join auth.users u on u.id=s.user_id
 where s.id=p_session and s.user_id=p_subject and not u.is_anonymous and u.deleted_at is null for share of s,u;
 if not found then return null;end if;
 d:=marketing_v2_private.read_consent(p_subject,p_session,'commercial_display');
 m:=marketing_v2_private.read_consent(p_subject,p_session,'commercial_measurement');
 if d is null or m is null or d->>'generation' is distinct from p_display::text or m->>'generation' is distinct from p_measurement::text then return null;end if;
 IF place IN ('tournament_info','club_info','league_info','education_end','promotion_detail') THEN
  reviewed:=true;
  IF jsonb_typeof(p_meta->'contextRevision') IS DISTINCT FROM 'number' THEN RETURN NULL; END IF;
  context_revision:=(p_meta->>'contextRevision')::integer;
  ctx:=marketing_v2_private.lock_reviewed_measurement_context(p_path,place,context_revision);
  IF ctx IS NULL THEN RETURN NULL; END IF;
  family:=ctx->>'family';article_id:=ctx->>'contentId';placements:=array[place];
  review_until:=(ctx->>'reviewUntil')::timestamptz;
 elsif p_path='/' then family:='home';placements:=array['home_featured','home_directory'];
 elsif p_path='/promociones' then family:='promotion_directory';placements:=array['promotion_directory'];
 elsif p_path='/ranking' then family:='ranking';placements:=array['ranking_info'];
 elsif p_path='/calendar' then family:='calendar';placements:=array['calendar_info'];
 elsif p_path='/noticias' then family:='news_index';placements:=array['news_directory'];
 elsif p_path ~ '^/(noticias|blog)/[a-z0-9]+(-[a-z0-9]+)*$' then
  family:='article';
  -- The existing rule writer locks the article first; re-resolve after lock.
  perform 1 from public.blog_posts b where b.slug=split_part(p_path,'/',3) for share;
  ctx:=marketing_v2_private.read_publisher_content(p_path);
  if ctx is null then return null;end if;
  article_id:=ctx->>'contentId';
  sponsor_id:=(ctx->'sponsorship'->>'partnerId')::uuid;
  sponsor_slug:=ctx->'sponsorship'->>'partnerSlug';
  placements:=case when ctx->>'articleLength'='short' then array['article_end'] when dev='desktop' then array['article_mid','article_end','article_sidebar'] else array['article_mid','article_end'] end;
 else return null;end if;
 if not place=any(placements) then return null;end if;
 -- Current records, same row locks used by the storage layer. No write grants.
 IF reviewed THEN
 perform 1 from public.marketing_campaigns c join public.marketing_creatives k on k.campaign_id=c.id and k.id=kid
 join public.marketing_partners p on p.id=c.partner_id
 join public.marketing_market_permissions mkt on mkt.campaign_id=c.id and mkt.country_code=p_country
 join public.marketing_placements l on l.key=place
 where c.id=cid for share of c,k,p,mkt,l NOWAIT;
 ELSE
 perform 1 from public.marketing_campaigns c join public.marketing_creatives k on k.campaign_id=c.id and k.id=kid
 join public.marketing_partners p on p.id=c.partner_id
 join public.marketing_market_permissions mkt on mkt.campaign_id=c.id and mkt.country_code=p_country
 join public.marketing_placements l on l.key=place
 where c.id=cid for share of c,k,p,mkt,l;
 END IF;
 if not found then return null;end if;
 perform 1 from public.marketing_assignments a where a.placement_key=any(placements)
  and (a.content_id is null or a.content_id=article_id) order by a.id for share;
 IF reviewed THEN
  snap:=marketing_v2_private.read_reviewed_publisher_snapshot(p_country,18,dev,p_path,place,context_revision);
 ELSE
  snap:=marketing_v2_private.read_publisher_snapshot(p_country,18,dev,placements,article_id,null,sponsor_id,sponsor_slug);
 END IF;
 if snap is null then return null;end if;
 select jsonb_build_object('campaignId',c->>'id','creativeId',k->>'id','campaignRevision',c->'revision',
  'creativeRevision',k->'revision','partner',p->>'slug','placement',place,'family',family,'device',dev,
  'destinationUrl',k->'publisherEditorial'->>'destinationUrl','sourceUrl',k->'publisherEditorial'->>'sourceUrl',
  'affiliateHost',lower(substring(k->'publisherEditorial'->>'destinationUrl' from '^https://([A-Za-z0-9.-]+)(?:[/?#]|$)')),
  'termsHost',lower(substring(k->'publisherEditorial'->>'sourceUrl' from '^https://([A-Za-z0-9.-]+)(?:[/?#]|$)')))
 into expected
 from jsonb_array_elements(snap->'campaigns') c
 join jsonb_array_elements(snap->'partners') p on p->>'id'=c->>'partnerId'
 join jsonb_array_elements(snap->'creatives') k on k->>'campaignId'=c->>'id'
 where c->>'id'=cid::text and k->>'id'=kid::text
 and exists(select 1 from jsonb_array_elements(snap->'assignments') a
  where a->>'campaignId'=cid::text and a->>'placement'=place and a->>'creativeId'=kid::text)
 and (p->'approvedDestinationHosts') ? lower(substring(k->'publisherEditorial'->>'destinationUrl' from '^https://([A-Za-z0-9.-]+)(?:[/?#]|$)'));
 IF reviewed THEN
  IF review_until IS NULL OR review_until<=clock_timestamp() THEN RETURN NULL; END IF;
  expected:=expected||jsonb_build_object('contextRevision',context_revision);
 END IF;
 if expected is null or expected<>p_meta or expected->>'affiliateHost' is null or expected->>'termsHost' is null then return null;end if;
 return jsonb_build_object('epoch',pol.epoch,'deadline',least((d->>'expiresAt')::timestamptz,(m->>'expiresAt')::timestamptz,session_end,review_until)) || CASE WHEN reviewed THEN jsonb_build_object('reviewUntil',review_until) ELSE '{}'::jsonb END;
exception when lock_not_available or invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow then return null;
end$exact$ AND provolatile='v' AND prosecdef=false AND prorettype='jsonb'::regtype AND proconfig=ARRAY['search_path=""']) THEN RAISE EXCEPTION 'Unexpected function publisher_measurement_context'; END IF;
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
 -- The highest intent is resolved before checking the binding; a stale or unbound
 -- winner is a denial, never a reason to fall back to a lower priority.
 IF NOT EXISTS(SELECT 1 FROM marketing_v2_private.surface_assignment_reviews b
 JOIN marketing_v2_private.surface_context_reviews r ON r.id=b.context_id
 WHERE b.assignment_id=chosen AND r.path=p_path AND r.revision=p_context_revision
 AND b.context_revision=r.revision AND r.enabled AND coalesce(r.entity_id,r.id)::text=cid)
 THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.marketing_assignments a WHERE a.id=chosen AND marketing_v2_private.valid_surface_assignment_review(a,partner)) THEN RETURN NULL; END IF;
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
END $exact$ AND provolatile='s' AND prosecdef=true AND prorettype='jsonb'::regtype AND proconfig=ARRAY['search_path=""']) THEN RAISE EXCEPTION 'Unexpected function read_reviewed_publisher_snapshot'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.issue_guest_measurement(text,text,jsonb,uuid,text,text)') AND prosrc=$exact$
declare ctx jsonb; ts timestamptz; expires timestamptz; bucket bigint; rate_hash text; scope_hash text; cap uuid; aid uuid; se uuid; pe uuid; sig text;
begin
 if p_scope is null or p_version is null or p_notice_sha256 is null then return null;end if;
 ctx:=marketing_v2_private.guest_measurement_context(p_country,p_path,p_meta);
 if ctx is null or ctx->>'version'<>p_version or ctx->>'noticeSha256'<>p_notice_sha256 then return null;end if;
 ts:=clock_timestamp();expires:=least(ts+interval '5 minutes',(ctx->>'reviewUntil')::timestamptz);
 if expires<=ts+interval '1 second' then return null;end if;
 bucket:=floor(extract(epoch from ts)/60)::bigint;
 se:=(ctx->>'epoch')::uuid;pe:=(ctx->>'policyEpoch')::uuid;cap:=gen_random_uuid();aid:=gen_random_uuid();
 scope_hash:=encode(sha256(convert_to(jsonb_build_array('guest-v1',p_scope,p_meta->>'placement',p_meta->>'campaignId')::text,'UTF8')),'hex');
 rate_hash:=encode(sha256(convert_to(jsonb_build_array('guest-v1',p_scope,bucket)::text,'UTF8')),'hex');
 sig:=encode(sha256(convert_to(jsonb_build_array(aid,se,pe,p_country,p_path,p_meta)::text,'UTF8')),'hex');
 -- Use the existing shared global transactional ceiling, including authenticated admissions.
 if not pg_try_advisory_xact_lock(1760593041,(bucket%2147483647)::integer) then return null;end if;
 if (select count(*) from marketing_v2_private.publisher_measurement_admissions where rate_bucket=bucket)>=120
 or (select count(*) from marketing_v2_private.publisher_measurement_admissions where rate_bucket=bucket and rate_sha256=rate_hash)>=24 then return null;end if;
 insert into marketing_v2_private.guest_measurement_admissions(id,capability_sha256,scope_sha256,binding_sha256,storage_epoch,policy_epoch,notice_version,notice_sha256,issued_at,expires_at)
 values(aid,encode(sha256(convert_to(cap::text,'UTF8')),'hex'),scope_hash,sig,se,pe,p_version,p_notice_sha256,ts,expires)
 on conflict(scope_sha256) do nothing;
 if not found then return null;end if;
 -- Reservation only; not an authenticated capability. Its binding never authorizes an Auth event.
 insert into marketing_v2_private.publisher_measurement_admissions(id,binding_sha256,scope_sha256,rate_bucket,rate_sha256,storage_epoch,issued_at,expires_at,retain_until)
 values(aid,sig,scope_hash,bucket,rate_hash,se,ts,ts+interval '15 seconds',greatest(ts+interval '15 seconds',to_timestamp((bucket+1)*60)));
 return jsonb_build_object('capability',cap,'expiresAt',to_char(expires at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end$exact$ AND provolatile='v' AND prosecdef=true AND prorettype='jsonb'::regtype AND proconfig=ARRAY['search_path=""']) THEN RAISE EXCEPTION 'Unexpected function issue_guest_measurement'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.record_guest_measurement(text,text,jsonb,uuid,text)') AND prosrc=$exact$
declare ctx jsonb; a marketing_v2_private.guest_measurement_admissions%rowtype; ts timestamptz; expiry timestamptz; sig text; eid uuid; imp uuid; inserted uuid; dest text;
begin
 if p_capability is null or p_event is null or p_event not in ('partner_promotion_impression','partner_promotion_click','partner_promotion_terms_click') then return false;end if;
 ctx:=marketing_v2_private.guest_measurement_context(p_country,p_path,p_meta);
 if ctx is null then return false;end if;
 select * into a from marketing_v2_private.guest_measurement_admissions where capability_sha256=encode(sha256(convert_to(p_capability::text,'UTF8')),'hex') for update;
 if not found or a.revoked_at is not null or a.storage_epoch::text<>ctx->>'epoch' or a.policy_epoch::text<>ctx->>'policyEpoch' then return false;end if;
 sig:=encode(sha256(convert_to(jsonb_build_array(a.id,a.storage_epoch,a.policy_epoch,p_country,p_path,p_meta)::text,'UTF8')),'hex');
 ts:=clock_timestamp();
 if sig<>a.binding_sha256 or (ctx ? 'reviewUntil' and (ctx->>'reviewUntil')::timestamptz<=ts) or ts>=a.expires_at or ts<a.issued_at or (p_event='partner_promotion_impression' and ts-a.issued_at<interval '1 second') then return false;end if;
 expiry:=a.issued_at+make_interval(secs=>(ctx->>'retainSeconds')::integer);
 if expiry<=ts then return false;end if;
 eid:=gen_random_uuid();dest:=case when p_event='partner_promotion_terms_click' then p_meta->>'termsHost' else p_meta->>'affiliateHost' end;
 if p_event='partner_promotion_impression' then imp:=eid;
 else select event_id into imp from marketing_v2_private.measurement_events where admission_id=a.id and event_name='partner_promotion_impression' and retain_until>ts;
 end if;
 insert into marketing_v2_private.measurement_events(event_id,admission_id,event_name,occurred_at,retain_until,campaign_id,creative_id,campaign_revision,creative_revision,partner,placement,page_family,device_class,destination_host,impression_id)
 values(eid,a.id,p_event,ts,expiry,(p_meta->>'campaignId')::uuid,(p_meta->>'creativeId')::uuid,(p_meta->>'campaignRevision')::integer,(p_meta->>'creativeRevision')::integer,p_meta->>'partner',p_meta->>'placement',p_meta->>'family',p_meta->>'device',dest,imp)
 on conflict(admission_id,event_name) do nothing returning event_id into inserted;
 if inserted is null then return false;end if;
 insert into marketing_v2_private.guest_measurement_receipts(admission_id,notice_version,notice_sha256,granted_at,retain_until)
 values(a.id,a.notice_version,a.notice_sha256,a.issued_at,expiry) on conflict(admission_id) do nothing;
 return true;
end$exact$ AND provolatile='v' AND prosecdef=true AND prorettype='boolean'::regtype AND proconfig=ARRAY['search_path=""']) THEN RAISE EXCEPTION 'Unexpected function record_guest_measurement'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.record_publisher_measurement(uuid,uuid,uuid,uuid,text,text,jsonb,uuid,text)') AND prosrc=$exact$
declare ctx jsonb; a marketing_v2_private.publisher_measurement_admissions%rowtype; sig text;
begin
 if p_capability is null or p_event is null or p_event not in ('partner_promotion_impression','partner_promotion_click','partner_promotion_terms_click') then return false;end if;
 ctx:=marketing_v2_private.publisher_measurement_context(p_subject,p_session,p_display,p_measurement,p_country,p_path,p_meta);
 if ctx is null then return false;end if;
 select * into a from marketing_v2_private.publisher_measurement_admissions where id=p_capability and expires_at>clock_timestamp() for update;
 if not found or a.storage_epoch::text is distinct from ctx->>'epoch' then return false;end if;
 sig:=encode(sha256(convert_to(jsonb_build_array(a.id,p_subject,p_session,p_display,p_measurement,a.storage_epoch,p_country,p_path,p_meta)::text,'UTF8')),'hex');
 if a.binding_sha256<>sig then return false;end if;
 return marketing_v2_private.record_admitted_measurement(p_subject,p_session,p_display,p_measurement,a.storage_epoch,a.id,a.issued_at,a.expires_at,
 p_country,p_event,(p_meta-array['destinationUrl','sourceUrl']) || CASE WHEN ctx ? 'reviewUntil' THEN jsonb_build_object('contextReviewUntil',ctx->>'reviewUntil') ELSE '{}'::jsonb END) is not null;
end$exact$ AND provolatile='v' AND prosecdef=true AND prorettype='boolean'::regtype AND proconfig=ARRAY['search_path=""']) THEN RAISE EXCEPTION 'Unexpected function record_publisher_measurement'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.record_admitted_measurement(uuid,uuid,uuid,uuid,uuid,uuid,timestamp with time zone,timestamp with time zone,text,text,jsonb)') AND prosrc=$exact$
declare
 pol marketing_v2_private.measurement_storage_control%rowtype;
 keyrow marketing_v2_private.measurement_admission_keys%rowtype;
 d jsonb; m jsonb; ts timestamptz; commercial_until timestamptz; session_until timestamptz; new_key uuid; sig text; cid uuid; crid uuid; crev integer; rrev integer;
 reviewed boolean; review_until timestamptz;
 par text; place text; fam text; dev text; ah text; th text; dest text; eid uuid; imp uuid; inserted uuid;
begin
 if p_subject is null or p_session is null or p_display_generation is null or p_measurement_generation is null
    or p_storage_epoch is null or p_admission is null or p_issued is null or p_expires is null
    or not isfinite(p_issued) or not isfinite(p_expires) or p_expires<=p_issued or p_expires>p_issued+interval '5 minutes'
    or p_country is null or p_country !~ '^[A-Z]{2}$'
    or p_event is null or p_event not in ('partner_promotion_impression','partner_promotion_click','partner_promotion_terms_click')
    or p_selection is null or jsonb_typeof(p_selection)<>'object' then return null;end if;
 -- The older owner-only admission path remains limited to 15 seconds.
 -- Longer capabilities must correspond to an existing publisher admission.
 if p_expires>p_issued+interval '15 seconds' and not exists(
   select 1 from marketing_v2_private.publisher_measurement_admissions a
   where a.id=p_admission and a.storage_epoch=p_storage_epoch and a.issued_at=p_issued and a.expires_at=p_expires
 ) then return null;end if;
 reviewed:=coalesce(p_selection->>'family' IN ('tournament','club','league','education','promotion_detail'),false);
 IF reviewed THEN
  IF jsonb_typeof(p_selection->'contextRevision') IS DISTINCT FROM 'number' OR jsonb_typeof(p_selection->'contextReviewUntil') IS DISTINCT FROM 'string'
   OR (p_selection->>'contextRevision')::integer<1 THEN RETURN NULL; END IF;
  review_until:=(p_selection->>'contextReviewUntil')::timestamptz;
  IF review_until IS NULL OR NOT isfinite(review_until) OR review_until<=clock_timestamp() OR NOT EXISTS(
   SELECT 1 FROM marketing_v2_private.publisher_measurement_admissions a WHERE a.id=p_admission AND a.storage_epoch=p_storage_epoch AND a.issued_at=p_issued AND a.expires_at=p_expires
  ) THEN RETURN NULL; END IF;
 END IF;
 if not (p_selection ?& array['campaignId','creativeId','campaignRevision','creativeRevision','partner','placement','family','device','affiliateHost','termsHost'])
    or p_selection-array['campaignId','creativeId','campaignRevision','creativeRevision','partner','placement','family','device','affiliateHost','termsHost']-(CASE WHEN reviewed THEN array['contextRevision','contextReviewUntil'] ELSE array[]::text[] END)<>'{}'::jsonb
 then return null;end if;
 if exists(select 1 from jsonb_each(p_selection) e where
    (e.key in ('campaignRevision','creativeRevision','contextRevision') and jsonb_typeof(e.value)<>'number')
    or (e.key not in ('campaignRevision','creativeRevision','contextRevision') and jsonb_typeof(e.value)<>'string')) then return null;end if;
 cid:=(p_selection->>'campaignId')::uuid;crid:=(p_selection->>'creativeId')::uuid;
 crev:=(p_selection->>'campaignRevision')::integer;rrev:=(p_selection->>'creativeRevision')::integer;
 par:=p_selection->>'partner';place:=p_selection->>'placement';fam:=p_selection->>'family';dev:=p_selection->>'device';
 ah:=p_selection->>'affiliateHost';th:=p_selection->>'termsHost';
 if crev<1 or rrev<1 or length(par)>80 or par !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    or dev not in ('desktop','mobile') or length(ah)>253 or length(th)>253
    or ah !~ '^([a-z0-9-]+\.)+[a-z]{2,63}$' or th !~ '^([a-z0-9-]+\.)+[a-z]{2,63}$'
    or not ((place in ('home_featured','home_directory') and fam='home') or
       (place in ('article_mid','article_end') and fam='article') or
       (place='article_sidebar' and fam='article' and dev='desktop') or
       (place='promotion_directory' and fam='promotion_directory') or
       (place='ranking_info' and fam='ranking') or
       (place='calendar_info' and fam='calendar') or
       (place='news_directory' and fam='news_index') or (place='tournament_info' and fam='tournament') or (place='club_info' and fam='club') or (place='league_info' and fam='league') or (place='education_end' and fam='education') or (place='promotion_detail' and fam='promotion_detail')) then return null;end if;
 perform 1 from marketing_v2_private.publication_control where singleton and enabled and not emergency_off for share;
 if not found then return null;end if;
 select * into pol from marketing_v2_private.measurement_storage_control where singleton and enabled and epoch=p_storage_epoch for share;
 if not found then return null;end if;
 perform 1 from marketing_v2_private.consent_policy where purpose in ('commercial_display','commercial_measurement') order by purpose for share;
 perform 1 from marketing_v2_private.consent_state where subject=p_subject and purpose in ('commercial_display','commercial_measurement') order by purpose for share;
 select s.not_after into session_until from auth.sessions s join auth.users u on u.id=s.user_id where s.id=p_session and s.user_id=p_subject
   and not u.is_anonymous and u.deleted_at is null for share of s,u;
 if not found then return null;end if;
 d:=marketing_v2_private.read_consent(p_subject,p_session,'commercial_display');
 m:=marketing_v2_private.read_consent(p_subject,p_session,'commercial_measurement');
 if d is null or m is null or d->>'generation' is distinct from p_display_generation::text
    or m->>'generation' is distinct from p_measurement_generation::text then return null;end if;
 select least(c.ends_at,c.review_due_at,k.legal_review_due_at) into commercial_until from public.marketing_campaigns c
 join public.marketing_creatives r on r.campaign_id=c.id and r.id=crid
 join public.marketing_partners p on p.id=c.partner_id
 join public.marketing_market_permissions k on k.campaign_id=c.id and k.country_code=p_country
 join public.marketing_placements l on l.key=place
 where c.id=cid and c.revision=crev and r.revision=rrev and c.status='approved' and r.approved
 and p.active and p.slug=par and ah=any(p.approved_destination_hosts)
 and c.starts_at<=clock_timestamp() and (c.ends_at>clock_timestamp() or (c.ends_at is null and c.documented_indefinite))
 and c.verified_at<=clock_timestamp() and c.review_due_at>clock_timestamp()
 and k.advertising='allowed' and k.operator_eligible and k.legal_reviewed_at<=clock_timestamp() and k.legal_review_due_at>clock_timestamp()
 and l.enabled and l.family=fam and l.format=r.format and r.device=dev and (not l.desktop_only or dev='desktop')
 for share of c,r,p,k,l;
 if not found then return null;end if;
 commercial_until:=least(commercial_until,review_until);
 ts:=clock_timestamp();
 if ts<p_issued or ts>=p_expires or (d->>'expiresAt')::timestamptz<=ts or (m->>'expiresAt')::timestamptz<=ts
    or (p_event='partner_promotion_impression' and ts-p_issued<interval '1 second') then return null;end if;
 if not exists(select 1 from auth.sessions s join auth.users u on u.id=s.user_id
    where s.id=p_session and s.user_id=p_subject and not u.is_anonymous and u.deleted_at is null
    and (s.not_after is null or s.not_after>ts) and (u.banned_until is null or u.banned_until<=ts)) then return null;end if;
 -- Salted per admission; only a short-lived binding is retained, no subject/session in event rows.
 sig:=encode(sha256(convert_to(jsonb_build_array(p_admission,p_subject,p_session,p_display_generation,p_measurement_generation,p_storage_epoch,p_country,p_selection)::text,'UTF8')),'hex');
 insert into marketing_v2_private.measurement_admission_keys(id,binding_sha256,issued_at,expires_at)
 values(p_admission,sig,p_issued,p_expires) on conflict(id) do nothing returning id into new_key;
 -- A purged binding cannot be re-created while any earlier event for it is retained.
 if new_key is not null and exists(select 1 from marketing_v2_private.measurement_events where admission_id=p_admission) then
  delete from marketing_v2_private.measurement_admission_keys where id=new_key;return null;end if;
 select * into keyrow from marketing_v2_private.measurement_admission_keys where id=p_admission for update;
 if not found or keyrow.binding_sha256<>sig or keyrow.issued_at<>p_issued or keyrow.expires_at<>p_expires then return null;end if;
 ts:=clock_timestamp();
 if ts>=p_expires or (d->>'expiresAt')::timestamptz<=ts or (m->>'expiresAt')::timestamptz<=ts
   or commercial_until is null or commercial_until<=ts or (session_until is not null and session_until<=ts) then return null;end if;
 eid:=gen_random_uuid();dest:=case when p_event='partner_promotion_terms_click' then th else ah end;
 if p_event='partner_promotion_impression' then imp:=eid;
 else select event_id into imp from marketing_v2_private.measurement_events
  where admission_id=p_admission and event_name='partner_promotion_impression' and retain_until>ts;
 end if;
 insert into marketing_v2_private.measurement_events(event_id,admission_id,event_name,occurred_at,retain_until,
 campaign_id,creative_id,campaign_revision,creative_revision,partner,placement,page_family,device_class,destination_host,impression_id)
 values(eid,p_admission,p_event,ts,ts+make_interval(secs=>pol.retain_seconds),cid,crid,crev,rrev,par,place,fam,dev,dest,imp)
 on conflict(admission_id,event_name) do nothing returning event_id into inserted;
 return inserted;
exception when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow then return null;
end$exact$ AND provolatile='v' AND prosecdef=false AND prorettype='uuid'::regtype AND proconfig=ARRAY['search_path=""']) THEN RAISE EXCEPTION 'Unexpected function record_admitted_measurement'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('marketing_v2_private.lock_reviewed_measurement_context(text,text,integer)') AND prosrc=$exact$
DECLARE r marketing_v2_private.surface_context_reviews%ROWTYPE; ctx jsonb;
BEGIN
 IF p_path IS NULL OR length(p_path)>512 OR p_revision IS NULL OR p_revision<1 OR p_place IS NULL OR p_place NOT IN ('tournament_info','club_info','league_info','education_end','promotion_detail') THEN RETURN NULL; END IF;
 -- Only reviewed measurement uses these short, nonwaiting locks. Registry
 -- first: excludes review writers, including new conflicting parent rows.
 LOCK TABLE marketing_v2_private.surface_context_reviews IN SHARE MODE NOWAIT;
 SELECT * INTO r FROM marketing_v2_private.surface_context_reviews WHERE path=p_path AND enabled AND revision=p_revision;
 IF NOT FOUND OR NOT ((p_place='tournament_info' and r.family='tournament') or (p_place='club_info' and r.family='club') or (p_place='league_info' and r.family='league') or (p_place='education_end' and r.family='education') or (p_place='promotion_detail' and r.family='promotion_detail')) THEN RETURN NULL; END IF;
 -- Protect both current entity rows and negative/uniqueness predicates against
 -- phantoms. A busy editor causes a missed measurement, not a stale event.
 CASE r.family
 WHEN 'tournament' THEN LOCK TABLE public.clubs,public.tournaments IN SHARE MODE NOWAIT;
 WHEN 'club' THEN LOCK TABLE public.clubs IN SHARE MODE NOWAIT;
 WHEN 'league' THEN LOCK TABLE public.leagues IN SHARE MODE NOWAIT;
 WHEN 'education' THEN
  IF p_path LIKE '/glosario/%' THEN LOCK TABLE public.glossary_terms IN SHARE MODE NOWAIT;
  ELSIF p_path LIKE '/academia/%' THEN LOCK TABLE public.academy_modules,public.academy_lessons IN SHARE MODE NOWAIT;
  END IF;
 WHEN 'promotion_detail' THEN LOCK TABLE public.blog_posts,marketing_v2_private.article_editorial_rules IN SHARE MODE NOWAIT;
 ELSE RETURN NULL;
 END CASE;
 -- A concurrent new exact intent or binding must not appear between snapshot
 -- and event insertion. Existing campaign/partner rows are locked in ID order.
 LOCK TABLE public.marketing_assignments,marketing_v2_private.surface_assignment_reviews IN SHARE MODE NOWAIT;
 PERFORM 1 FROM public.marketing_campaigns c JOIN public.marketing_partners p ON p.id=c.partner_id
 WHERE EXISTS(SELECT 1 FROM public.marketing_assignments a WHERE a.campaign_id=c.id AND a.enabled AND a.placement_key=p_place AND a.content_id=coalesce(r.entity_id,r.id)::text)
 ORDER BY c.id,p.id FOR SHARE OF c,p NOWAIT;
 IF r.partner_id IS NOT NULL THEN
  PERFORM 1 FROM public.marketing_partners WHERE id=r.partner_id FOR SHARE NOWAIT;
 END IF;
 ctx:=marketing_v2_private.read_reviewed_surface_context(p_path);
 IF ctx IS NULL OR (ctx->>'contextRevision')::integer IS DISTINCT FROM p_revision OR (ctx->>'reviewUntil')::timestamptz<=clock_timestamp() THEN RETURN NULL; END IF;
 RETURN ctx;
EXCEPTION WHEN lock_not_available OR invalid_text_representation OR numeric_value_out_of_range OR datetime_field_overflow THEN RETURN NULL;
END $exact$ AND provolatile='v' AND NOT prosecdef AND prorettype='jsonb'::regtype AND proconfig=ARRAY['search_path=""']) THEN RAISE EXCEPTION 'Unexpected reviewed measurement lock helper'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION marketing_v2_private.guest_measurement_context(p_country text, p_path text, p_meta jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare pol marketing_v2_private.measurement_storage_control%rowtype; gp marketing_v2_private.guest_measurement_policy%rowtype;
 ctx jsonb; snap jsonb; expected jsonb; article_id text; sponsor_id uuid; sponsor_slug text;
 placements text[]; family text; dev text; cid uuid; kid uuid; place text;
begin
 if p_country is null or p_country !~ '^[A-Z]{2}$' or p_country in ('XX','ZZ')
 or p_path is null or length(p_path)>512 or p_meta is null or jsonb_typeof(p_meta)<>'object'
 or pg_column_size(p_meta)>8192 then return null;end if;
 cid:=(p_meta->>'campaignId')::uuid;kid:=(p_meta->>'creativeId')::uuid;
 place:=p_meta->>'placement';dev:=p_meta->>'device';
 if cid is null or kid is null or place is null or dev is null or dev not in ('desktop','mobile') then return null;end if;
 perform 1 from marketing_v2_private.publication_control where singleton and enabled and not emergency_off for share;
 if not found then return null;end if;
 select * into pol from marketing_v2_private.measurement_storage_control where singleton and enabled for share;
 if not found then return null;end if;
 select * into gp from marketing_v2_private.guest_measurement_policy where singleton and enabled for share;
 if not found then return null;end if;
 if p_path='/' then family:='home';placements:=array['home_featured','home_directory'];
 elsif p_path='/promociones' then family:='promotion_directory';placements:=array['promotion_directory'];
 elsif p_path='/ranking' then family:='ranking';placements:=array['ranking_info'];
 elsif p_path='/calendar' then family:='calendar';placements:=array['calendar_info'];
 elsif p_path='/noticias' then family:='news_index';placements:=array['news_directory'];
 elsif p_path ~ '^/(noticias|blog)/[a-z0-9]+(-[a-z0-9]+)*$' then
  family:='article';
  -- The existing rule writer locks the article first; re-resolve after lock.
  perform 1 from public.blog_posts b where b.slug=split_part(p_path,'/',3) for share;
  ctx:=marketing_v2_private.read_publisher_content(p_path);
  if ctx is null then return null;end if;
  article_id:=ctx->>'contentId';
  sponsor_id:=(ctx->'sponsorship'->>'partnerId')::uuid;
  sponsor_slug:=ctx->'sponsorship'->>'partnerSlug';
  placements:=case when ctx->>'articleLength'='short' then array['article_end'] when dev='desktop' then array['article_mid','article_end','article_sidebar'] else array['article_mid','article_end'] end;
 else return null;end if;
 if not place=any(placements) then return null;end if;
 -- Current records, same row locks used by the storage layer. No write grants.
 perform 1 from public.marketing_campaigns c join public.marketing_creatives k on k.campaign_id=c.id and k.id=kid
 join public.marketing_partners p on p.id=c.partner_id
 join public.marketing_market_permissions mkt on mkt.campaign_id=c.id and mkt.country_code=p_country
 join public.marketing_placements l on l.key=place
 where c.id=cid for share of c,k,p,mkt,l;
 if not found then return null;end if;
 perform 1 from public.marketing_assignments a where a.placement_key=any(placements)
  and (a.content_id is null or a.content_id=article_id) order by a.id for share;
 snap:=marketing_v2_private.read_publisher_snapshot(p_country,18,dev,placements,article_id,null,sponsor_id,sponsor_slug);
 if snap is null then return null;end if;
 select jsonb_build_object('campaignId',c->>'id','creativeId',k->>'id','campaignRevision',c->'revision',
  'creativeRevision',k->'revision','partner',p->>'slug','placement',place,'family',family,'device',dev,
  'destinationUrl',k->'publisherEditorial'->>'destinationUrl','sourceUrl',k->'publisherEditorial'->>'sourceUrl',
  'affiliateHost',lower(substring(k->'publisherEditorial'->>'destinationUrl' from '^https://([A-Za-z0-9.-]+)(?:[/?#]|$)')),
  'termsHost',lower(substring(k->'publisherEditorial'->>'sourceUrl' from '^https://([A-Za-z0-9.-]+)(?:[/?#]|$)')))
 into expected
 from jsonb_array_elements(snap->'campaigns') c
 join jsonb_array_elements(snap->'partners') p on p->>'id'=c->>'partnerId'
 join jsonb_array_elements(snap->'creatives') k on k->>'campaignId'=c->>'id'
 where c->>'id'=cid::text and k->>'id'=kid::text
 and exists(select 1 from jsonb_array_elements(snap->'assignments') a
  where a->>'campaignId'=cid::text and a->>'placement'=place and a->>'creativeId'=kid::text)
 and (p->'approvedDestinationHosts') ? lower(substring(k->'publisherEditorial'->>'destinationUrl' from '^https://([A-Za-z0-9.-]+)(?:[/?#]|$)'));
 if expected is null or expected<>p_meta or expected->>'affiliateHost' is null or expected->>'termsHost' is null then return null;end if;
 return jsonb_build_object('epoch',pol.epoch,'policyEpoch',gp.epoch,'version',gp.version,'noticeSha256',gp.notice_sha256,'retainSeconds',pol.retain_seconds);
exception when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow then return null;
end$function$;

CREATE OR REPLACE FUNCTION marketing_v2_private.publisher_measurement_context(p_subject uuid, p_session uuid, p_display uuid, p_measurement uuid, p_country text, p_path text, p_meta jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare d jsonb; m jsonb; pol marketing_v2_private.measurement_storage_control%rowtype;
 ctx jsonb; snap jsonb; expected jsonb; article_id text; sponsor_id uuid; sponsor_slug text;
 placements text[]; family text; dev text; cid uuid; kid uuid; place text; session_end timestamptz;
begin
 if p_subject is null or p_session is null or p_display is null or p_measurement is null
 or p_country is null or p_country !~ '^[A-Z]{2}$' or p_country in ('XX','ZZ')
 or p_path is null or length(p_path)>512 or p_meta is null or jsonb_typeof(p_meta)<>'object'
 or pg_column_size(p_meta)>8192 then return null;end if;
 cid:=(p_meta->>'campaignId')::uuid;kid:=(p_meta->>'creativeId')::uuid;
 place:=p_meta->>'placement';dev:=p_meta->>'device';
 if cid is null or kid is null or place is null or dev is null or dev not in ('desktop','mobile') then return null;end if;
 perform 1 from marketing_v2_private.publication_control where singleton and enabled and not emergency_off for share;
 if not found then return null;end if;
 select * into pol from marketing_v2_private.measurement_storage_control where singleton and enabled for share;
 if not found then return null;end if;
 perform 1 from marketing_v2_private.consent_policy where purpose in ('commercial_display','commercial_measurement') order by purpose for share;
 perform 1 from marketing_v2_private.consent_state where subject=p_subject and purpose in ('commercial_display','commercial_measurement') order by purpose for share;
 select s.not_after into session_end from auth.sessions s join auth.users u on u.id=s.user_id
 where s.id=p_session and s.user_id=p_subject and not u.is_anonymous and u.deleted_at is null for share of s,u;
 if not found then return null;end if;
 d:=marketing_v2_private.read_consent(p_subject,p_session,'commercial_display');
 m:=marketing_v2_private.read_consent(p_subject,p_session,'commercial_measurement');
 if d is null or m is null or d->>'generation' is distinct from p_display::text or m->>'generation' is distinct from p_measurement::text then return null;end if;
 if p_path='/' then family:='home';placements:=array['home_featured','home_directory'];
 elsif p_path='/promociones' then family:='promotion_directory';placements:=array['promotion_directory'];
 elsif p_path='/ranking' then family:='ranking';placements:=array['ranking_info'];
 elsif p_path='/calendar' then family:='calendar';placements:=array['calendar_info'];
 elsif p_path='/noticias' then family:='news_index';placements:=array['news_directory'];
 elsif p_path ~ '^/(noticias|blog)/[a-z0-9]+(-[a-z0-9]+)*$' then
  family:='article';
  -- The existing rule writer locks the article first; re-resolve after lock.
  perform 1 from public.blog_posts b where b.slug=split_part(p_path,'/',3) for share;
  ctx:=marketing_v2_private.read_publisher_content(p_path);
  if ctx is null then return null;end if;
  article_id:=ctx->>'contentId';
  sponsor_id:=(ctx->'sponsorship'->>'partnerId')::uuid;
  sponsor_slug:=ctx->'sponsorship'->>'partnerSlug';
  placements:=case when ctx->>'articleLength'='short' then array['article_end'] when dev='desktop' then array['article_mid','article_end','article_sidebar'] else array['article_mid','article_end'] end;
 else return null;end if;
 if not place=any(placements) then return null;end if;
 -- Current records, same row locks used by the storage layer. No write grants.
 perform 1 from public.marketing_campaigns c join public.marketing_creatives k on k.campaign_id=c.id and k.id=kid
 join public.marketing_partners p on p.id=c.partner_id
 join public.marketing_market_permissions mkt on mkt.campaign_id=c.id and mkt.country_code=p_country
 join public.marketing_placements l on l.key=place
 where c.id=cid for share of c,k,p,mkt,l;
 if not found then return null;end if;
 perform 1 from public.marketing_assignments a where a.placement_key=any(placements)
  and (a.content_id is null or a.content_id=article_id) order by a.id for share;
 snap:=marketing_v2_private.read_publisher_snapshot(p_country,18,dev,placements,article_id,null,sponsor_id,sponsor_slug);
 if snap is null then return null;end if;
 select jsonb_build_object('campaignId',c->>'id','creativeId',k->>'id','campaignRevision',c->'revision',
  'creativeRevision',k->'revision','partner',p->>'slug','placement',place,'family',family,'device',dev,
  'destinationUrl',k->'publisherEditorial'->>'destinationUrl','sourceUrl',k->'publisherEditorial'->>'sourceUrl',
  'affiliateHost',lower(substring(k->'publisherEditorial'->>'destinationUrl' from '^https://([A-Za-z0-9.-]+)(?:[/?#]|$)')),
  'termsHost',lower(substring(k->'publisherEditorial'->>'sourceUrl' from '^https://([A-Za-z0-9.-]+)(?:[/?#]|$)')))
 into expected
 from jsonb_array_elements(snap->'campaigns') c
 join jsonb_array_elements(snap->'partners') p on p->>'id'=c->>'partnerId'
 join jsonb_array_elements(snap->'creatives') k on k->>'campaignId'=c->>'id'
 where c->>'id'=cid::text and k->>'id'=kid::text
 and exists(select 1 from jsonb_array_elements(snap->'assignments') a
  where a->>'campaignId'=cid::text and a->>'placement'=place and a->>'creativeId'=kid::text)
 and (p->'approvedDestinationHosts') ? lower(substring(k->'publisherEditorial'->>'destinationUrl' from '^https://([A-Za-z0-9.-]+)(?:[/?#]|$)'));
 if expected is null or expected<>p_meta or expected->>'affiliateHost' is null or expected->>'termsHost' is null then return null;end if;
 return jsonb_build_object('epoch',pol.epoch,'deadline',least((d->>'expiresAt')::timestamptz,(m->>'expiresAt')::timestamptz,session_end));
exception when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow then return null;
end$function$;

CREATE OR REPLACE FUNCTION marketing_v2_private.read_reviewed_publisher_snapshot(p_country text,p_declared_age integer,p_device text,p_path text,p_placement text,p_context_revision integer)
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
 -- The highest intent is resolved before checking the binding; a stale or unbound
 -- winner is a denial, never a reason to fall back to a lower priority.
 IF NOT EXISTS(SELECT 1 FROM marketing_v2_private.surface_assignment_reviews b
 JOIN marketing_v2_private.surface_context_reviews r ON r.id=b.context_id
 WHERE b.assignment_id=chosen AND r.path=p_path AND r.revision=p_context_revision
 AND b.context_revision=r.revision AND r.enabled AND coalesce(r.entity_id,r.id)::text=cid)
 THEN RETURN NULL; END IF;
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

CREATE OR REPLACE FUNCTION marketing_v2_private.issue_guest_measurement(p_country text,p_path text,p_meta jsonb,p_scope uuid,p_version text,p_notice_sha256 text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ctx jsonb; ts timestamptz; expires timestamptz; bucket bigint; rate_hash text; scope_hash text; cap uuid; aid uuid; se uuid; pe uuid; sig text;
begin
 if p_scope is null or p_version is null or p_notice_sha256 is null then return null;end if;
 ctx:=marketing_v2_private.guest_measurement_context(p_country,p_path,p_meta);
 if ctx is null or ctx->>'version'<>p_version or ctx->>'noticeSha256'<>p_notice_sha256 then return null;end if;
 ts:=clock_timestamp();expires:=ts+interval '5 minutes';bucket:=floor(extract(epoch from ts)/60)::bigint;
 se:=(ctx->>'epoch')::uuid;pe:=(ctx->>'policyEpoch')::uuid;cap:=gen_random_uuid();aid:=gen_random_uuid();
 scope_hash:=encode(sha256(convert_to(jsonb_build_array('guest-v1',p_scope,p_meta->>'placement',p_meta->>'campaignId')::text,'UTF8')),'hex');
 rate_hash:=encode(sha256(convert_to(jsonb_build_array('guest-v1',p_scope,bucket)::text,'UTF8')),'hex');
 sig:=encode(sha256(convert_to(jsonb_build_array(aid,se,pe,p_country,p_path,p_meta)::text,'UTF8')),'hex');
 -- Use the existing shared global transactional ceiling, including authenticated admissions.
 if not pg_try_advisory_xact_lock(1760593041,(bucket%2147483647)::integer) then return null;end if;
 if (select count(*) from marketing_v2_private.publisher_measurement_admissions where rate_bucket=bucket)>=120
 or (select count(*) from marketing_v2_private.publisher_measurement_admissions where rate_bucket=bucket and rate_sha256=rate_hash)>=24 then return null;end if;
 insert into marketing_v2_private.guest_measurement_admissions(id,capability_sha256,scope_sha256,binding_sha256,storage_epoch,policy_epoch,notice_version,notice_sha256,issued_at,expires_at)
 values(aid,encode(sha256(convert_to(cap::text,'UTF8')),'hex'),scope_hash,sig,se,pe,p_version,p_notice_sha256,ts,expires)
 on conflict(scope_sha256) do nothing;
 if not found then return null;end if;
 -- Reservation only; not an authenticated capability. Its binding never authorizes an Auth event.
 insert into marketing_v2_private.publisher_measurement_admissions(id,binding_sha256,scope_sha256,rate_bucket,rate_sha256,storage_epoch,issued_at,expires_at,retain_until)
 values(aid,sig,scope_hash,bucket,rate_hash,se,ts,ts+interval '15 seconds',greatest(ts+interval '15 seconds',to_timestamp((bucket+1)*60)));
 return jsonb_build_object('capability',cap,'expiresAt',to_char(expires at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end$$;

CREATE OR REPLACE FUNCTION marketing_v2_private.record_guest_measurement(p_country text,p_path text,p_meta jsonb,p_capability uuid,p_event text)
returns boolean language plpgsql security definer set search_path='' as $$
declare ctx jsonb; a marketing_v2_private.guest_measurement_admissions%rowtype; ts timestamptz; expiry timestamptz; sig text; eid uuid; imp uuid; inserted uuid; dest text;
begin
 if p_capability is null or p_event is null or p_event not in ('partner_promotion_impression','partner_promotion_click','partner_promotion_terms_click') then return false;end if;
 ctx:=marketing_v2_private.guest_measurement_context(p_country,p_path,p_meta);
 if ctx is null then return false;end if;
 select * into a from marketing_v2_private.guest_measurement_admissions where capability_sha256=encode(sha256(convert_to(p_capability::text,'UTF8')),'hex') for update;
 if not found or a.revoked_at is not null or a.storage_epoch::text<>ctx->>'epoch' or a.policy_epoch::text<>ctx->>'policyEpoch' then return false;end if;
 sig:=encode(sha256(convert_to(jsonb_build_array(a.id,a.storage_epoch,a.policy_epoch,p_country,p_path,p_meta)::text,'UTF8')),'hex');
 ts:=clock_timestamp();
 if sig<>a.binding_sha256 or ts>=a.expires_at or ts<a.issued_at or (p_event='partner_promotion_impression' and ts-a.issued_at<interval '1 second') then return false;end if;
 expiry:=a.issued_at+make_interval(secs=>(ctx->>'retainSeconds')::integer);
 if expiry<=ts then return false;end if;
 eid:=gen_random_uuid();dest:=case when p_event='partner_promotion_terms_click' then p_meta->>'termsHost' else p_meta->>'affiliateHost' end;
 if p_event='partner_promotion_impression' then imp:=eid;
 else select event_id into imp from marketing_v2_private.measurement_events where admission_id=a.id and event_name='partner_promotion_impression' and retain_until>ts;
 end if;
 insert into marketing_v2_private.measurement_events(event_id,admission_id,event_name,occurred_at,retain_until,campaign_id,creative_id,campaign_revision,creative_revision,partner,placement,page_family,device_class,destination_host,impression_id)
 values(eid,a.id,p_event,ts,expiry,(p_meta->>'campaignId')::uuid,(p_meta->>'creativeId')::uuid,(p_meta->>'campaignRevision')::integer,(p_meta->>'creativeRevision')::integer,p_meta->>'partner',p_meta->>'placement',p_meta->>'family',p_meta->>'device',dest,imp)
 on conflict(admission_id,event_name) do nothing returning event_id into inserted;
 if inserted is null then return false;end if;
 insert into marketing_v2_private.guest_measurement_receipts(admission_id,notice_version,notice_sha256,granted_at,retain_until)
 values(a.id,a.notice_version,a.notice_sha256,a.issued_at,expiry) on conflict(admission_id) do nothing;
 return true;
end$$;

CREATE OR REPLACE FUNCTION marketing_v2_private.record_publisher_measurement(
 p_subject uuid,p_session uuid,p_display uuid,p_measurement uuid,p_country text,p_path text,p_meta jsonb,p_capability uuid,p_event text)
returns boolean language plpgsql security definer set search_path='' as $$
declare ctx jsonb; a marketing_v2_private.publisher_measurement_admissions%rowtype; sig text;
begin
 if p_capability is null or p_event is null or p_event not in ('partner_promotion_impression','partner_promotion_click','partner_promotion_terms_click') then return false;end if;
 ctx:=marketing_v2_private.publisher_measurement_context(p_subject,p_session,p_display,p_measurement,p_country,p_path,p_meta);
 if ctx is null then return false;end if;
 select * into a from marketing_v2_private.publisher_measurement_admissions where id=p_capability and expires_at>clock_timestamp() for update;
 if not found or a.storage_epoch::text is distinct from ctx->>'epoch' then return false;end if;
 sig:=encode(sha256(convert_to(jsonb_build_array(a.id,p_subject,p_session,p_display,p_measurement,a.storage_epoch,p_country,p_path,p_meta)::text,'UTF8')),'hex');
 if a.binding_sha256<>sig then return false;end if;
 return marketing_v2_private.record_admitted_measurement(p_subject,p_session,p_display,p_measurement,a.storage_epoch,a.id,a.issued_at,a.expires_at,
 p_country,p_event,p_meta-array['destinationUrl','sourceUrl']) is not null;
end$$;

CREATE OR REPLACE FUNCTION marketing_v2_private.record_admitted_measurement(p_subject uuid, p_session uuid, p_display_generation uuid, p_measurement_generation uuid, p_storage_epoch uuid, p_admission uuid, p_issued timestamp with time zone, p_expires timestamp with time zone, p_country text, p_event text, p_selection jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 pol marketing_v2_private.measurement_storage_control%rowtype;
 keyrow marketing_v2_private.measurement_admission_keys%rowtype;
 d jsonb; m jsonb; ts timestamptz; commercial_until timestamptz; session_until timestamptz; new_key uuid; sig text; cid uuid; crid uuid; crev integer; rrev integer;
 par text; place text; fam text; dev text; ah text; th text; dest text; eid uuid; imp uuid; inserted uuid;
begin
 if p_subject is null or p_session is null or p_display_generation is null or p_measurement_generation is null
    or p_storage_epoch is null or p_admission is null or p_issued is null or p_expires is null
    or not isfinite(p_issued) or not isfinite(p_expires) or p_expires<=p_issued or p_expires>p_issued+interval '5 minutes'
    or p_country is null or p_country !~ '^[A-Z]{2}$'
    or p_event is null or p_event not in ('partner_promotion_impression','partner_promotion_click','partner_promotion_terms_click')
    or p_selection is null or jsonb_typeof(p_selection)<>'object' then return null;end if;
 -- The older owner-only admission path remains limited to 15 seconds.
 -- Longer capabilities must correspond to an existing publisher admission.
 if p_expires>p_issued+interval '15 seconds' and not exists(
   select 1 from marketing_v2_private.publisher_measurement_admissions a
   where a.id=p_admission and a.storage_epoch=p_storage_epoch and a.issued_at=p_issued and a.expires_at=p_expires
 ) then return null;end if;
 if not (p_selection ?& array['campaignId','creativeId','campaignRevision','creativeRevision','partner','placement','family','device','affiliateHost','termsHost'])
    or p_selection-array['campaignId','creativeId','campaignRevision','creativeRevision','partner','placement','family','device','affiliateHost','termsHost']<>'{}'::jsonb
 then return null;end if;
 if exists(select 1 from jsonb_each(p_selection) e where
    (e.key in ('campaignRevision','creativeRevision') and jsonb_typeof(e.value)<>'number')
    or (e.key not in ('campaignRevision','creativeRevision') and jsonb_typeof(e.value)<>'string')) then return null;end if;
 cid:=(p_selection->>'campaignId')::uuid;crid:=(p_selection->>'creativeId')::uuid;
 crev:=(p_selection->>'campaignRevision')::integer;rrev:=(p_selection->>'creativeRevision')::integer;
 par:=p_selection->>'partner';place:=p_selection->>'placement';fam:=p_selection->>'family';dev:=p_selection->>'device';
 ah:=p_selection->>'affiliateHost';th:=p_selection->>'termsHost';
 if crev<1 or rrev<1 or length(par)>80 or par !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    or dev not in ('desktop','mobile') or length(ah)>253 or length(th)>253
    or ah !~ '^([a-z0-9-]+\.)+[a-z]{2,63}$' or th !~ '^([a-z0-9-]+\.)+[a-z]{2,63}$'
    or not ((place in ('home_featured','home_directory') and fam='home') or
       (place in ('article_mid','article_end') and fam='article') or
       (place='article_sidebar' and fam='article' and dev='desktop') or
       (place='promotion_directory' and fam='promotion_directory') or
       (place='ranking_info' and fam='ranking') or
       (place='calendar_info' and fam='calendar') or
       (place='news_directory' and fam='news_index')) then return null;end if;
 perform 1 from marketing_v2_private.publication_control where singleton and enabled and not emergency_off for share;
 if not found then return null;end if;
 select * into pol from marketing_v2_private.measurement_storage_control where singleton and enabled and epoch=p_storage_epoch for share;
 if not found then return null;end if;
 perform 1 from marketing_v2_private.consent_policy where purpose in ('commercial_display','commercial_measurement') order by purpose for share;
 perform 1 from marketing_v2_private.consent_state where subject=p_subject and purpose in ('commercial_display','commercial_measurement') order by purpose for share;
 select s.not_after into session_until from auth.sessions s join auth.users u on u.id=s.user_id where s.id=p_session and s.user_id=p_subject
   and not u.is_anonymous and u.deleted_at is null for share of s,u;
 if not found then return null;end if;
 d:=marketing_v2_private.read_consent(p_subject,p_session,'commercial_display');
 m:=marketing_v2_private.read_consent(p_subject,p_session,'commercial_measurement');
 if d is null or m is null or d->>'generation' is distinct from p_display_generation::text
    or m->>'generation' is distinct from p_measurement_generation::text then return null;end if;
 select least(c.ends_at,c.review_due_at,k.legal_review_due_at) into commercial_until from public.marketing_campaigns c
 join public.marketing_creatives r on r.campaign_id=c.id and r.id=crid
 join public.marketing_partners p on p.id=c.partner_id
 join public.marketing_market_permissions k on k.campaign_id=c.id and k.country_code=p_country
 join public.marketing_placements l on l.key=place
 where c.id=cid and c.revision=crev and r.revision=rrev and c.status='approved' and r.approved
 and p.active and p.slug=par and ah=any(p.approved_destination_hosts)
 and c.starts_at<=clock_timestamp() and (c.ends_at>clock_timestamp() or (c.ends_at is null and c.documented_indefinite))
 and c.verified_at<=clock_timestamp() and c.review_due_at>clock_timestamp()
 and k.advertising='allowed' and k.operator_eligible and k.legal_reviewed_at<=clock_timestamp() and k.legal_review_due_at>clock_timestamp()
 and l.enabled and l.family=fam and l.format=r.format and r.device=dev and (not l.desktop_only or dev='desktop')
 for share of c,r,p,k,l;
 if not found then return null;end if;
 ts:=clock_timestamp();
 if ts<p_issued or ts>=p_expires or (d->>'expiresAt')::timestamptz<=ts or (m->>'expiresAt')::timestamptz<=ts
    or (p_event='partner_promotion_impression' and ts-p_issued<interval '1 second') then return null;end if;
 if not exists(select 1 from auth.sessions s join auth.users u on u.id=s.user_id
    where s.id=p_session and s.user_id=p_subject and not u.is_anonymous and u.deleted_at is null
    and (s.not_after is null or s.not_after>ts) and (u.banned_until is null or u.banned_until<=ts)) then return null;end if;
 -- Salted per admission; only a short-lived binding is retained, no subject/session in event rows.
 sig:=encode(sha256(convert_to(jsonb_build_array(p_admission,p_subject,p_session,p_display_generation,p_measurement_generation,p_storage_epoch,p_country,p_selection)::text,'UTF8')),'hex');
 insert into marketing_v2_private.measurement_admission_keys(id,binding_sha256,issued_at,expires_at)
 values(p_admission,sig,p_issued,p_expires) on conflict(id) do nothing returning id into new_key;
 -- A purged binding cannot be re-created while any earlier event for it is retained.
 if new_key is not null and exists(select 1 from marketing_v2_private.measurement_events where admission_id=p_admission) then
  delete from marketing_v2_private.measurement_admission_keys where id=new_key;return null;end if;
 select * into keyrow from marketing_v2_private.measurement_admission_keys where id=p_admission for update;
 if not found or keyrow.binding_sha256<>sig or keyrow.issued_at<>p_issued or keyrow.expires_at<>p_expires then return null;end if;
 ts:=clock_timestamp();
 if ts>=p_expires or (d->>'expiresAt')::timestamptz<=ts or (m->>'expiresAt')::timestamptz<=ts
   or commercial_until is null or commercial_until<=ts or (session_until is not null and session_until<=ts) then return null;end if;
 eid:=gen_random_uuid();dest:=case when p_event='partner_promotion_terms_click' then th else ah end;
 if p_event='partner_promotion_impression' then imp:=eid;
 else select event_id into imp from marketing_v2_private.measurement_events
  where admission_id=p_admission and event_name='partner_promotion_impression' and retain_until>ts;
 end if;
 insert into marketing_v2_private.measurement_events(event_id,admission_id,event_name,occurred_at,retain_until,
 campaign_id,creative_id,campaign_revision,creative_revision,partner,placement,page_family,device_class,destination_host,impression_id)
 values(eid,p_admission,p_event,ts,ts+make_interval(secs=>pol.retain_seconds),cid,crid,crev,rrev,par,place,fam,dev,dest,imp)
 on conflict(admission_id,event_name) do nothing returning event_id into inserted;
 return inserted;
exception when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow then return null;
end$function$;
DROP FUNCTION marketing_v2_private.lock_reviewed_measurement_context(text,text,integer) RESTRICT;
ALTER TABLE marketing_v2_private.measurement_events ADD CONSTRAINT reviewed_measurement_baseline_check CHECK ((placement in ('home_featured','home_directory') and page_family='home') or (placement in ('article_mid','article_end') and page_family='article') or (placement='article_sidebar' and page_family='article' and device_class='desktop') or (placement='promotion_directory' and page_family='promotion_directory') or (placement='ranking_info' and page_family='ranking') or (placement='calendar_info' and page_family='calendar') or (placement='news_directory' and page_family='news_index') or (placement='tournament_info' and page_family='tournament') or (placement='club_info' and page_family='club') or (placement='league_info' and page_family='league') or (placement='education_end' and page_family='education') or (placement='promotion_detail' and page_family='promotion_detail')) NOT VALID;
DO $constraint_guard$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint a JOIN pg_constraint b ON b.conrelid=a.conrelid AND b.conname='reviewed_measurement_baseline_check'
 WHERE a.conrelid='marketing_v2_private.measurement_events'::regclass AND a.conname='measurement_events_check1' AND a.convalidated AND a.contype='c'
 AND pg_get_expr(a.conbin,a.conrelid)=pg_get_expr(b.conbin,b.conrelid))
 THEN RAISE EXCEPTION 'Unexpected measurement constraint'; END IF;
END $constraint_guard$;
ALTER TABLE marketing_v2_private.measurement_events DROP CONSTRAINT reviewed_measurement_baseline_check,DROP CONSTRAINT measurement_events_check1,ADD CONSTRAINT measurement_events_check1 CHECK ((placement in ('home_featured','home_directory') and page_family='home') or (placement in ('article_mid','article_end') and page_family='article') or (placement='article_sidebar' and page_family='article' and device_class='desktop') or (placement='promotion_directory' and page_family='promotion_directory') or (placement='ranking_info' and page_family='ranking') or (placement='calendar_info' and page_family='calendar') or (placement='news_directory' and page_family='news_index'));
COMMIT;
