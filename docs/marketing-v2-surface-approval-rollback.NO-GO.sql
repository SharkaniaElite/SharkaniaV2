-- NO GO: preactivation only, preserve all review history.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
LOCK TABLE marketing_v2_private.surface_context_reviews IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM public.marketing_placements WHERE key IN ('tournament_info','club_info','league_info','education_end','promotion_detail') AND enabled) OR EXISTS(SELECT 1 FROM public.marketing_assignments WHERE placement_key IN ('tournament_info','club_info','league_info','education_end','promotion_detail') AND enabled) OR EXISTS(SELECT 1 FROM marketing_v2_private.measurement_events WHERE placement IN ('tournament_info','club_info','league_info','education_end','promotion_detail')) OR EXISTS(SELECT 1 FROM marketing_v2_private.surface_assignment_reviews) OR EXISTS(SELECT 1 FROM public.marketing_change_log WHERE action IN ('draft_context_saved','draft_context_removed')) THEN RAISE EXCEPTION 'Reviewed proposal history or activation exists; use forward correction'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.admin_publication(uuid,integer,text,text[],text,text[],text,text,boolean)') AND prosrc=$exact$
declare actor uuid:=auth.uid(); c public.marketing_campaigns%rowtype; partner public.marketing_partners%rowtype;
 ts timestamptz:=statement_timestamp(); today_utc date:=(statement_timestamp() at time zone 'UTC')::date;
 selected uuid[]; expected_hosts text[]; supplied_hosts text[]; slots text[]; country text; new_state text;
begin
 perform marketing_v2_private.require_editor_enabled();
 if actor is null or marketing_v2_private.consent_current_session() is null then raise exception 'Live admin session required' using errcode='42501';end if;
 perform 1 from public.profiles where id=actor and role='super_admin' for share;
 if not found then raise exception 'Super admin required' using errcode='42501';end if;
 if p_action is null or p_action not in ('approve','pause','archive') or p_confirmed is distinct from true or
    p_reason is null or length(btrim(p_reason)) not between 1 and 500 then raise exception 'Explicit confirmation and reason required' using errcode='22023';end if;
 -- Serialize context review changes before taking campaign/assignment locks.
 if p_action='approve' then lock table marketing_v2_private.surface_context_reviews in share mode; end if;
 select * into c from public.marketing_campaigns where id=p_id for update;
 if not found or c.status='archived' then raise exception 'Campaign unavailable' using errcode='42501';end if;
 if p_expected_revision is distinct from c.revision then raise exception 'Revision conflict' using errcode='40001';end if;
 if p_action<>'approve' then
  if p_action='pause' and c.status<>'approved' then raise exception 'Only an approved campaign can be paused here' using errcode='22023';end if;
  new_state:=case when p_action='pause' then 'paused' else 'archived' end;
  update public.marketing_campaigns set status=new_state,revision=revision+1,updated_at=ts where id=c.id;
  update public.marketing_assignments set enabled=false,revision=revision+1 where campaign_id=c.id and enabled;
  insert into public.marketing_change_log(actor_id,entity,entity_id,action,previous_revision,next_revision,reason)
  values(actor,'campaign',c.id::text,'publication_'||new_state,c.revision,c.revision+1,btrim(p_reason));
  return jsonb_build_object('id',c.id,'revision',c.revision+1,'status',new_state);
 end if;
 if c.status not in ('draft','paused') then raise exception 'Pause before reapproval' using errcode='22023';end if;
 select * into partner from public.marketing_partners where id=c.partner_id for update;
 if not found or partner.slug<>'wptglobal' or c.min_age<>18 then raise exception 'Publisher mode not available for this partner or age' using errcode='22023';end if;
 if c.starts_at is null or c.ends_at is null or c.ends_at<=ts or c.review_due_at is null or c.review_due_at<=ts
  or c.review_due_at>c.ends_at or c.review_due_at<=c.starts_at
  or marketing_v2_private.publication_host(c.source_url) is null or marketing_v2_private.publication_host(c.destination_url) is null
  or p_disclosure is null or length(btrim(p_disclosure)) not between 1 and 500 then
  raise exception 'Complete campaign dates, HTTPS sources, destination and disclosure' using errcode='22023';end if;
 if p_countries is null or cardinality(p_countries) not between 1 and 30
  or exists(select 1 from unnest(p_countries) x where x is null or x !~ '^[A-Z]{2}$')
  or cardinality(p_countries)<>(select count(distinct x) from unnest(p_countries) x)
  or marketing_v2_private.publication_host(p_evidence) is null then raise exception 'Explicit approved countries and evidence required' using errcode='22023';end if;
 -- The actor attests the actual permissions; no country is approved by default.
 -- Current publisher runtime can only serve the agreed WPT declared-age/location-only contract.
 perform 1 from public.marketing_assignments where campaign_id=c.id order by id for update;
 perform 1 from public.marketing_creatives where campaign_id=c.id order by id for update;
 perform 1 from public.marketing_market_permissions where campaign_id=c.id order by country_code for update;
 if not exists(select 1 from public.marketing_assignments where campaign_id=c.id)
 or (select count(*) from public.marketing_assignments where campaign_id=c.id)>200
 or exists(select 1 from public.marketing_assignments a where a.campaign_id=c.id and
 (a.placement_key not in ('home_featured','home_directory','promotion_directory','article_mid','article_end','article_sidebar','ranking_info','calendar_info','news_directory','tournament_info','club_info','league_info','education_end','promotion_detail')
 or a.enabled or not a.explicit_device_selection or a.creative_id is not null or a.category is not null
 or a.starts_at is not null or a.ends_at is not null
 or (a.content_id is null and a.desktop_creative_id is null and a.mobile_creative_id is null)
 or (a.placement_key in ('tournament_info','club_info','league_info','education_end','promotion_detail') and not marketing_v2_private.valid_surface_assignment_review(a,c.partner_id))
 or (a.content_id is not null and a.placement_key not in ('tournament_info','club_info','league_info','education_end','promotion_detail') and (a.placement_key not in ('article_mid','article_end','article_sidebar') or not exists(select 1 from public.blog_posts b where b.id::text=a.content_id and b.published and (a.placement_key<>'article_sidebar' or case when jsonb_typeof(to_jsonb(b.body))='array' then (select count(*) from jsonb_array_elements(to_jsonb(b.body)) x where x->>'type'='h2')>=3 else false end))))))
 then raise exception 'Unsupported, incomplete or unreviewed placement proposal' using errcode='22023';end if;
 select array_agg(distinct placement_key order by placement_key) into slots from public.marketing_assignments where campaign_id=c.id;
 perform 1 from public.marketing_placements where key=any(slots) order by key for update;
 if exists(select 1 from public.marketing_assignments a join public.marketing_placements p on p.key=a.placement_key
 where a.campaign_id<>c.id and a.enabled and p.key=any(slots) and not p.enabled)
 then raise exception 'Shared placement has another disabled publication; review separately' using errcode='22023';end if;
 select array_agg(distinct z.id order by z.id) into selected from public.marketing_assignments a
 cross join lateral (values(a.desktop_creative_id,'desktop'),(a.mobile_creative_id,'mobile')) z(id,device)
 where a.campaign_id=c.id and z.id is not null;
 if selected is null or cardinality(selected)>100 then raise exception 'Select at least one reviewed piece' using errcode='22023';end if;
 if exists(select 1 from public.marketing_assignments a join public.marketing_placements p on p.key=a.placement_key
 cross join lateral(values(a.desktop_creative_id,'desktop'),(a.mobile_creative_id,'mobile')) z(id,device)
 left join public.marketing_creatives k on k.id=z.id and k.campaign_id=c.id
 where a.campaign_id=c.id and z.id is not null and (k.id is null or k.device<>z.device or k.format<>p.format or (p.desktop_only and z.device='mobile')
 or nullif(btrim(k.editorial_title),'') is null or marketing_v2_private.publication_host(k.editorial_source_url) is null
 or marketing_v2_private.publication_host(k.editorial_destination_url) is null
 or k.editorial_verified_on is null or k.editorial_verified_on>today_utc or k.editorial_review_by is null or k.editorial_review_by<=today_utc
 or k.verified_at>ts or k.verified_mime<>'image/png' or not exists(select 1 from storage.objects o where o.bucket_id='marketing-v2-drafts' and o.name=k.storage_path and o.metadata->>'size'=k.verified_bytes::text and o.metadata->>'mimetype'=k.verified_mime)))
 or not exists(select 1 from storage.buckets where id='marketing-v2-drafts' and not public)
 then raise exception 'Selected pieces require verified private PNG and complete current editorial metadata' using errcode='22023';end if;
 select array_agg(distinct h order by h) into expected_hosts from
 (select marketing_v2_private.publication_host(c.destination_url) h
 union select marketing_v2_private.publication_host(k.editorial_destination_url) from public.marketing_creatives k where k.id=any(selected)) x;
 select array_agg(distinct x order by x) into supplied_hosts from unnest(p_hosts) x;
 if supplied_hosts is distinct from expected_hosts or cardinality(p_hosts)<>cardinality(supplied_hosts)
 then raise exception 'Approve exactly the displayed destination hosts' using errcode='22023';end if;
 -- Avoid broadening another approved campaign through a shared partner change.
 if exists(select 1 from public.marketing_campaigns where partner_id=partner.id and id<>c.id and status='approved')
 and (not partner.active or not(expected_hosts <@ partner.approved_destination_hosts))
 then raise exception 'Shared partner permissions require separate review' using errcode='22023';end if;
 update public.marketing_partners set active=true,approved_destination_hosts=(select array_agg(distinct h order by h) from unnest(approved_destination_hosts||expected_hosts) h),
 revision=revision+1,updated_at=ts where id=partner.id;
 update public.marketing_market_permissions set advertising='denied',operator_eligible=false,revision=revision+1
 where campaign_id=c.id and advertising='allowed' and not(country_code=any(p_countries));
 foreach country in array p_countries loop
  insert into public.marketing_market_permissions(campaign_id,country_code,advertising,operator_eligible,evidence_url,legal_reviewed_at,legal_review_due_at,age_control_method,network_risk_method,publisher_territorial_scope)
  values(c.id,country,'allowed',true,p_evidence,ts,c.review_due_at,'declared_18','wpt_location_only','location_only')
  on conflict(campaign_id,country_code) do update set advertising='allowed',operator_eligible=true,evidence_url=excluded.evidence_url,legal_reviewed_at=excluded.legal_reviewed_at,legal_review_due_at=excluded.legal_review_due_at,
    age_control_method=excluded.age_control_method,network_risk_method=excluded.network_risk_method,publisher_territorial_scope=excluded.publisher_territorial_scope,revision=marketing_market_permissions.revision+1;
 end loop;
 update public.marketing_creatives set approved=(id=any(selected)),revision=revision+1
 where campaign_id=c.id and approved is distinct from (id=any(selected));
 update public.marketing_placements set enabled=true,revision=revision+1 where key=any(slots) and not enabled;
 update public.marketing_assignments set enabled=true,revision=revision+1 where campaign_id=c.id;
 update public.marketing_campaigns set status='approved',verified_at=ts,disclosure=btrim(p_disclosure),revision=revision+1,updated_at=ts where id=c.id;
 insert into public.marketing_change_log(actor_id,entity,entity_id,action,previous_revision,next_revision,reason)
 values(actor,'campaign',c.id::text,'publication_approved',c.revision,c.revision+1,btrim(p_reason)||' | countries='||array_to_string(p_countries,',')||' | hosts='||array_to_string(expected_hosts,','));
 return jsonb_build_object('id',c.id,'revision',c.revision+1,'status','approved');
end $exact$ AND provolatile='v' AND prosecdef=true AND prorettype='jsonb'::regtype AND proconfig=ARRAY['search_path=""']) THEN RAISE EXCEPTION 'Unexpected function marketing_v2_private.admin_publication'; END IF;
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
END $exact$ AND provolatile='s' AND prosecdef=true AND prorettype='jsonb'::regtype AND proconfig=ARRAY['search_path=""']) THEN RAISE EXCEPTION 'Unexpected function marketing_v2_private.read_reviewed_publisher_snapshot'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.valid_surface_assignment_review(public.marketing_assignments,uuid)') AND prosrc=$exact$
DECLARE r marketing_v2_private.surface_context_reviews%ROWTYPE; ctx jsonb; bound_revision integer;
BEGIN
 IF a.id IS NULL OR a.content_id IS NULL OR a.category IS NOT NULL OR a.creative_id IS NOT NULL OR NOT a.explicit_device_selection
 OR a.starts_at IS NOT NULL OR a.ends_at IS NOT NULL OR a.priority NOT BETWEEN 0 AND 100 THEN RETURN false; END IF;
 SELECT b.context_revision INTO bound_revision FROM marketing_v2_private.surface_assignment_reviews b WHERE b.assignment_id=a.id;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT x.* INTO r FROM marketing_v2_private.surface_context_reviews x JOIN marketing_v2_private.surface_assignment_reviews b ON b.context_id=x.id WHERE b.assignment_id=a.id;
 IF NOT FOUND OR r.enabled IS NOT TRUE OR bound_revision IS DISTINCT FROM r.revision OR coalesce(r.entity_id,r.id)::text IS DISTINCT FROM a.content_id
 OR (r.partner_id IS NOT NULL AND r.partner_id IS DISTINCT FROM p_partner)
 OR a.placement_key IS DISTINCT FROM (CASE r.family WHEN 'tournament' THEN 'tournament_info' WHEN 'club' THEN 'club_info' WHEN 'league' THEN 'league_info' WHEN 'education' THEN 'education_end' WHEN 'promotion_detail' THEN 'promotion_detail' END)
 OR NOT EXISTS(SELECT 1 FROM public.marketing_partners WHERE id=p_partner AND slug='wptglobal')
 OR NOT EXISTS(SELECT 1 FROM public.marketing_placements WHERE key=a.placement_key AND family=r.family AND format='compact' AND NOT desktop_only)
 THEN RETURN false; END IF;
 ctx:=marketing_v2_private.evaluate_surface_context(r,false,false);
 RETURN ctx IS NOT NULL AND (ctx->>'contentId') IS NOT DISTINCT FROM a.content_id;
END $exact$ AND provolatile='s' AND prosecdef=false AND prorettype='boolean'::regtype AND proconfig=ARRAY['search_path=""']) THEN RAISE EXCEPTION 'Unexpected function marketing_v2_private.valid_surface_assignment_review'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('marketing_v2_private.read_surface_publication_contexts(uuid,integer)') AND prosrc=$exact$
DECLARE c public.marketing_campaigns%ROWTYPE; result jsonb;
BEGIN
 PERFORM marketing_v2_private.require_editor_enabled();
 IF auth.uid() IS NULL OR marketing_v2_private.consent_current_session() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND role='super_admin')
 THEN RAISE EXCEPTION 'Live super admin required' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM public.marketing_campaigns WHERE id=p_campaign AND status IN ('draft','paused','approved');
 IF NOT FOUND THEN RAISE EXCEPTION 'Campaign unavailable' USING ERRCODE='42501'; END IF;
 IF c.revision IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'Revision conflict' USING ERRCODE='40001'; END IF;
 IF (SELECT count(*) FROM public.marketing_assignments WHERE campaign_id=c.id)>200 THEN RAISE EXCEPTION 'Proposal limit' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('assignmentId',a.id,'path',r.path,'contextRevision',r.revision,
 'boundRevision',b.context_revision,'eligible',marketing_v2_private.valid_surface_assignment_review(a,c.partner_id)) ORDER BY a.id),'[]'::jsonb)
 INTO result FROM public.marketing_assignments a LEFT JOIN marketing_v2_private.surface_assignment_reviews b ON b.assignment_id=a.id
 LEFT JOIN marketing_v2_private.surface_context_reviews r ON r.id=b.context_id WHERE a.campaign_id=c.id AND a.placement_key IN ('tournament_info','club_info','league_info','education_end','promotion_detail');
 RETURN result;
END $exact$ AND provolatile='s' AND prosecdef=true AND prorettype='jsonb'::regtype AND proconfig=ARRAY['search_path=""']) THEN RAISE EXCEPTION 'Unexpected function marketing_v2_private.read_surface_publication_contexts'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('public.marketing_read_surface_publication_contexts(uuid,integer)') AND prosrc=$exact$
 SELECT marketing_v2_private.read_surface_publication_contexts(p_campaign,p_expected_revision)
$exact$ AND provolatile='s' AND prosecdef=false AND prorettype='jsonb'::regtype AND proconfig=ARRAY['search_path=""']) THEN RAISE EXCEPTION 'Unexpected function public.marketing_read_surface_publication_contexts'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION marketing_v2_private.admin_publication(p_id uuid, p_expected_revision integer, p_action text, p_countries text[], p_evidence text, p_hosts text[], p_disclosure text, p_reason text, p_confirmed boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=auth.uid(); c public.marketing_campaigns%rowtype; partner public.marketing_partners%rowtype;
 ts timestamptz:=statement_timestamp(); today_utc date:=(statement_timestamp() at time zone 'UTC')::date;
 selected uuid[]; expected_hosts text[]; supplied_hosts text[]; slots text[]; country text; new_state text;
begin
 perform marketing_v2_private.require_editor_enabled();
 if actor is null or marketing_v2_private.consent_current_session() is null then raise exception 'Live admin session required' using errcode='42501';end if;
 perform 1 from public.profiles where id=actor and role='super_admin' for share;
 if not found then raise exception 'Super admin required' using errcode='42501';end if;
 if p_action is null or p_action not in ('approve','pause','archive') or p_confirmed is distinct from true or
    p_reason is null or length(btrim(p_reason)) not between 1 and 500 then raise exception 'Explicit confirmation and reason required' using errcode='22023';end if;
 select * into c from public.marketing_campaigns where id=p_id for update;
 if not found or c.status='archived' then raise exception 'Campaign unavailable' using errcode='42501';end if;
 if p_expected_revision is distinct from c.revision then raise exception 'Revision conflict' using errcode='40001';end if;
 if p_action<>'approve' then
  if p_action='pause' and c.status<>'approved' then raise exception 'Only an approved campaign can be paused here' using errcode='22023';end if;
  new_state:=case when p_action='pause' then 'paused' else 'archived' end;
  update public.marketing_campaigns set status=new_state,revision=revision+1,updated_at=ts where id=c.id;
  update public.marketing_assignments set enabled=false,revision=revision+1 where campaign_id=c.id and enabled;
  insert into public.marketing_change_log(actor_id,entity,entity_id,action,previous_revision,next_revision,reason)
  values(actor,'campaign',c.id::text,'publication_'||new_state,c.revision,c.revision+1,btrim(p_reason));
  return jsonb_build_object('id',c.id,'revision',c.revision+1,'status',new_state);
 end if;
 if c.status not in ('draft','paused') then raise exception 'Pause before reapproval' using errcode='22023';end if;
 select * into partner from public.marketing_partners where id=c.partner_id for update;
 if not found or partner.slug<>'wptglobal' or c.min_age<>18 then raise exception 'Publisher mode not available for this partner or age' using errcode='22023';end if;
 if c.starts_at is null or c.ends_at is null or c.ends_at<=ts or c.review_due_at is null or c.review_due_at<=ts
  or c.review_due_at>c.ends_at or c.review_due_at<=c.starts_at
  or marketing_v2_private.publication_host(c.source_url) is null or marketing_v2_private.publication_host(c.destination_url) is null
  or p_disclosure is null or length(btrim(p_disclosure)) not between 1 and 500 then
  raise exception 'Complete campaign dates, HTTPS sources, destination and disclosure' using errcode='22023';end if;
 if p_countries is null or cardinality(p_countries) not between 1 and 30
  or exists(select 1 from unnest(p_countries) x where x is null or x !~ '^[A-Z]{2}$')
  or cardinality(p_countries)<>(select count(distinct x) from unnest(p_countries) x)
  or marketing_v2_private.publication_host(p_evidence) is null then raise exception 'Explicit approved countries and evidence required' using errcode='22023';end if;
 -- The actor attests the actual permissions; no country is approved by default.
 -- Current publisher runtime can only serve the agreed WPT declared-age/location-only contract.
 perform 1 from public.marketing_assignments where campaign_id=c.id order by id for update;
 perform 1 from public.marketing_creatives where campaign_id=c.id order by id for update;
 perform 1 from public.marketing_market_permissions where campaign_id=c.id order by country_code for update;
 if not exists(select 1 from public.marketing_assignments where campaign_id=c.id)
 or (select count(*) from public.marketing_assignments where campaign_id=c.id)>200
 or exists(select 1 from public.marketing_assignments a where a.campaign_id=c.id and
 (a.placement_key not in ('home_featured','home_directory','promotion_directory','article_mid','article_end','article_sidebar','ranking_info','calendar_info','news_directory')
 or a.enabled or not a.explicit_device_selection or a.creative_id is not null or a.category is not null
 or a.starts_at is not null or a.ends_at is not null
 or (a.content_id is null and a.desktop_creative_id is null and a.mobile_creative_id is null)
 or (a.content_id is not null and (a.placement_key not in ('article_mid','article_end','article_sidebar') or not exists(select 1 from public.blog_posts b where b.id::text=a.content_id and b.published and (a.placement_key<>'article_sidebar' or case when jsonb_typeof(to_jsonb(b.body))='array' then (select count(*) from jsonb_array_elements(to_jsonb(b.body)) x where x->>'type'='h2')>=3 else false end))))))
 then raise exception 'Unsupported, incomplete or unreviewed placement proposal' using errcode='22023';end if;
 select array_agg(distinct placement_key order by placement_key) into slots from public.marketing_assignments where campaign_id=c.id;
 perform 1 from public.marketing_placements where key=any(slots) order by key for update;
 if exists(select 1 from public.marketing_assignments a join public.marketing_placements p on p.key=a.placement_key
 where a.campaign_id<>c.id and a.enabled and p.key=any(slots) and not p.enabled)
 then raise exception 'Shared placement has another disabled publication; review separately' using errcode='22023';end if;
 select array_agg(distinct z.id order by z.id) into selected from public.marketing_assignments a
 cross join lateral (values(a.desktop_creative_id,'desktop'),(a.mobile_creative_id,'mobile')) z(id,device)
 where a.campaign_id=c.id and z.id is not null;
 if selected is null or cardinality(selected)>100 then raise exception 'Select at least one reviewed piece' using errcode='22023';end if;
 if exists(select 1 from public.marketing_assignments a join public.marketing_placements p on p.key=a.placement_key
 cross join lateral(values(a.desktop_creative_id,'desktop'),(a.mobile_creative_id,'mobile')) z(id,device)
 left join public.marketing_creatives k on k.id=z.id and k.campaign_id=c.id
 where a.campaign_id=c.id and z.id is not null and (k.id is null or k.device<>z.device or k.format<>p.format or (p.desktop_only and z.device='mobile')
 or nullif(btrim(k.editorial_title),'') is null or marketing_v2_private.publication_host(k.editorial_source_url) is null
 or marketing_v2_private.publication_host(k.editorial_destination_url) is null
 or k.editorial_verified_on is null or k.editorial_verified_on>today_utc or k.editorial_review_by is null or k.editorial_review_by<=today_utc
 or k.verified_at>ts or k.verified_mime<>'image/png' or not exists(select 1 from storage.objects o where o.bucket_id='marketing-v2-drafts' and o.name=k.storage_path and o.metadata->>'size'=k.verified_bytes::text and o.metadata->>'mimetype'=k.verified_mime)))
 or not exists(select 1 from storage.buckets where id='marketing-v2-drafts' and not public)
 then raise exception 'Selected pieces require verified private PNG and complete current editorial metadata' using errcode='22023';end if;
 select array_agg(distinct h order by h) into expected_hosts from
 (select marketing_v2_private.publication_host(c.destination_url) h
 union select marketing_v2_private.publication_host(k.editorial_destination_url) from public.marketing_creatives k where k.id=any(selected)) x;
 select array_agg(distinct x order by x) into supplied_hosts from unnest(p_hosts) x;
 if supplied_hosts is distinct from expected_hosts or cardinality(p_hosts)<>cardinality(supplied_hosts)
 then raise exception 'Approve exactly the displayed destination hosts' using errcode='22023';end if;
 -- Avoid broadening another approved campaign through a shared partner change.
 if exists(select 1 from public.marketing_campaigns where partner_id=partner.id and id<>c.id and status='approved')
 and (not partner.active or not(expected_hosts <@ partner.approved_destination_hosts))
 then raise exception 'Shared partner permissions require separate review' using errcode='22023';end if;
 update public.marketing_partners set active=true,approved_destination_hosts=(select array_agg(distinct h order by h) from unnest(approved_destination_hosts||expected_hosts) h),
 revision=revision+1,updated_at=ts where id=partner.id;
 update public.marketing_market_permissions set advertising='denied',operator_eligible=false,revision=revision+1
 where campaign_id=c.id and advertising='allowed' and not(country_code=any(p_countries));
 foreach country in array p_countries loop
  insert into public.marketing_market_permissions(campaign_id,country_code,advertising,operator_eligible,evidence_url,legal_reviewed_at,legal_review_due_at,age_control_method,network_risk_method,publisher_territorial_scope)
  values(c.id,country,'allowed',true,p_evidence,ts,c.review_due_at,'declared_18','wpt_location_only','location_only')
  on conflict(campaign_id,country_code) do update set advertising='allowed',operator_eligible=true,evidence_url=excluded.evidence_url,legal_reviewed_at=excluded.legal_reviewed_at,legal_review_due_at=excluded.legal_review_due_at,
    age_control_method=excluded.age_control_method,network_risk_method=excluded.network_risk_method,publisher_territorial_scope=excluded.publisher_territorial_scope,revision=marketing_market_permissions.revision+1;
 end loop;
 update public.marketing_creatives set approved=(id=any(selected)),revision=revision+1
 where campaign_id=c.id and approved is distinct from (id=any(selected));
 update public.marketing_placements set enabled=true,revision=revision+1 where key=any(slots) and not enabled;
 update public.marketing_assignments set enabled=true,revision=revision+1 where campaign_id=c.id;
 update public.marketing_campaigns set status='approved',verified_at=ts,disclosure=btrim(p_disclosure),revision=revision+1,updated_at=ts where id=c.id;
 insert into public.marketing_change_log(actor_id,entity,entity_id,action,previous_revision,next_revision,reason)
 values(actor,'campaign',c.id::text,'publication_approved',c.revision,c.revision+1,btrim(p_reason)||' | countries='||array_to_string(p_countries,',')||' | hosts='||array_to_string(expected_hosts,','));
 return jsonb_build_object('id',c.id,'revision',c.revision+1,'status','approved');
end $function$;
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
DROP FUNCTION public.marketing_read_surface_publication_contexts(uuid,integer) RESTRICT;
DROP FUNCTION marketing_v2_private.read_surface_publication_contexts(uuid,integer) RESTRICT;
DROP FUNCTION marketing_v2_private.valid_surface_assignment_review(public.marketing_assignments,uuid) RESTRICT;
COMMIT;
