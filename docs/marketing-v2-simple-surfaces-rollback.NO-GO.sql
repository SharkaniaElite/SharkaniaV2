-- Candidate rollback ONLY before new slots are activated or new events exist. NO HOSTED AUTHORIZATION.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM public.marketing_placements WHERE key IN ('ranking_info','calendar_info','news_directory','article_sidebar') AND enabled) OR EXISTS(SELECT 1 FROM public.marketing_assignments WHERE placement_key IN ('ranking_info','calendar_info','news_directory','article_sidebar') AND enabled) OR EXISTS(SELECT 1 FROM marketing_v2_private.measurement_events WHERE placement IN ('ranking_info','calendar_info','news_directory','article_sidebar')) THEN RAISE EXCEPTION 'No destructive rollback after activation; preserve events and use reviewed forward correction'; END IF;
 IF EXISTS(SELECT 1 FROM public.marketing_assignments WHERE placement_key='article_sidebar' AND content_id IS NOT NULL) THEN RAISE EXCEPTION 'Sidebar editorial drafts exist; preserve and use reviewed forward correction'; END IF;
 IF pg_get_functiondef(to_regprocedure('marketing_v2_private.admin_publication(uuid,integer,text,text[],text,text[],text,text,boolean)')) IS DISTINCT FROM $expected$CREATE OR REPLACE FUNCTION marketing_v2_private.admin_publication(p_id uuid, p_expected_revision integer, p_action text, p_countries text[], p_evidence text, p_hosts text[], p_disclosure text, p_reason text, p_confirmed boolean)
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
end $function$
$expected$ THEN RAISE EXCEPTION 'Unexpected candidate: admin_publication'; END IF;
 IF pg_get_functiondef(to_regprocedure('marketing_v2_private.guest_measurement_context(text,text,jsonb)')) IS DISTINCT FROM $expected$CREATE OR REPLACE FUNCTION marketing_v2_private.guest_measurement_context(p_country text, p_path text, p_meta jsonb)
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
end$function$
$expected$ THEN RAISE EXCEPTION 'Unexpected candidate: guest_measurement_context'; END IF;
 IF pg_get_functiondef(to_regprocedure('marketing_v2_private.publisher_measurement_context(uuid,uuid,uuid,uuid,text,text,jsonb)')) IS DISTINCT FROM $expected$CREATE OR REPLACE FUNCTION marketing_v2_private.publisher_measurement_context(p_subject uuid, p_session uuid, p_display uuid, p_measurement uuid, p_country text, p_path text, p_meta jsonb)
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
end$function$
$expected$ THEN RAISE EXCEPTION 'Unexpected candidate: publisher_measurement_context'; END IF;
 IF pg_get_functiondef(to_regprocedure('marketing_v2_private.read_publisher_snapshot(text,integer,text,text[],text,text,uuid,text)')) IS DISTINCT FROM $expected$CREATE OR REPLACE FUNCTION marketing_v2_private.read_publisher_snapshot(p_country text, p_declared_age integer, p_device text, p_placements text[], p_content_id text, p_category text, p_sponsor_id uuid, p_sponsor_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare snap jsonb; result jsonb; article boolean; chosen text[];
begin
 if p_category is not null or p_placements is null or cardinality(p_placements) not between 1 and 3
 or exists(select 1 from unnest(p_placements) p where p is null or p not in ('home_featured','home_directory','promotion_directory','article_mid','article_end','article_sidebar','ranking_info','calendar_info','news_directory')) then return null;end if;
 article:=p_content_id is not null;
 if article then
  if p_content_id !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  or exists(select 1 from unnest(p_placements) p where p not in ('article_mid','article_end','article_sidebar'))
  or ('article_sidebar'=any(p_placements) and p_device is distinct from 'desktop') then return null;end if;
 else
  if cardinality(p_placements)>2 or p_sponsor_id is not null or p_sponsor_slug is not null or exists(select 1 from unnest(p_placements) p where p in ('article_mid','article_end','article_sidebar')) then return null;end if;
 end if;
 snap:=marketing_v2_private.read_declared_page_snapshot(p_country,p_declared_age,p_device,p_placements,p_content_id,null,p_sponsor_id,p_sponsor_slug,'unknown',true);
 if snap is null then return null;end if;
 -- Determine editorial intent BEFORE eligibility filtering so an explicit empty,
 -- ineligible or ambiguous winner does not promote a lower-priority creative.
 with intents as (
  select a.id,a.placement_key,a.content_id,a.priority,a.explicit_device_selection,
    case when p_device='desktop' then a.desktop_creative_id else a.mobile_creative_id end piece_id
  from public.marketing_assignments a join public.marketing_campaigns c on c.id=a.campaign_id
  where a.enabled and a.placement_key=any(p_placements) and a.category is null
   and (a.content_id is null or a.content_id=p_content_id)
   and (p_sponsor_id is null or (c.partner_id=p_sponsor_id and a.content_id=p_content_id))
   and (a.starts_at is null or a.starts_at<=statement_timestamp())
   and (a.ends_at is null or a.ends_at>statement_timestamp())
 ), ranked as (
  select i.*,dense_rank() over(partition by placement_key order by (content_id is not null) desc,priority desc) position
  from intents i
 ), exact as (
  select r.* from ranked r where (not article or (position=1 and
    (select count(*) from ranked t where t.placement_key=r.placement_key and t.position=1)=1))
   and explicit_device_selection and piece_id is not null
 )
 select coalesce(array_agg(a->>'id'),array[]::text[]) into chosen
 from jsonb_array_elements(snap->'assignments') a join exact e on e.id::text=a->>'id' and e.piece_id::text=a->>'creativeId'
 join public.marketing_creatives k on k.id=e.piece_id
 where nullif(btrim(k.editorial_title),'') is not null
  and k.editorial_destination_url is not null and k.editorial_source_url is not null
  and k.editorial_verified_on<= (statement_timestamp() at time zone 'UTC')::date
  and k.editorial_review_by> (statement_timestamp() at time zone 'UTC')::date;
 select snap || jsonb_build_object(
 'assignments',coalesce((select jsonb_agg(a order by a->>'id') from jsonb_array_elements(snap->'assignments') a where a->>'id'=any(chosen)),'[]'::jsonb),
 'creatives',coalesce((select jsonb_agg(k||jsonb_build_object('publisherEditorial',jsonb_build_object(
   'title',c.editorial_title,'sourceUrl',c.editorial_source_url,'destinationUrl',c.editorial_destination_url,
   'description',coalesce(c.editorial_description,''),'customText',coalesce(c.editorial_custom_text,''),'customCode',coalesce(c.editorial_custom_code,''),
   'reviewUntil',to_char(c.editorial_review_by::timestamp,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) order by k->>'id')
  from jsonb_array_elements(snap->'creatives') k join public.marketing_creatives c on c.id::text=k->>'id'
  where exists(select 1 from jsonb_array_elements(snap->'assignments') a where a->>'id'=any(chosen) and a->>'creativeId'=k->>'id')),'[]'::jsonb))
 into result;
 return result;
end $function$
$expected$ THEN RAISE EXCEPTION 'Unexpected candidate: read_publisher_snapshot'; END IF;
 IF pg_get_functiondef(to_regprocedure('marketing_v2_private.record_admitted_measurement(uuid,uuid,uuid,uuid,uuid,uuid,timestamp with time zone,timestamp with time zone,text,text,jsonb)')) IS DISTINCT FROM $expected$CREATE OR REPLACE FUNCTION marketing_v2_private.record_admitted_measurement(p_subject uuid, p_session uuid, p_display_generation uuid, p_measurement_generation uuid, p_storage_epoch uuid, p_admission uuid, p_issued timestamp with time zone, p_expires timestamp with time zone, p_country text, p_event text, p_selection jsonb)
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
end$function$
$expected$ THEN RAISE EXCEPTION 'Unexpected candidate: record_admitted_measurement'; END IF;
 IF pg_get_functiondef(to_regprocedure('marketing_v2_private.read_article_editorial_preview(uuid,text)')) IS DISTINCT FROM $expected$CREATE OR REPLACE FUNCTION marketing_v2_private.read_article_editorial_preview(p_article uuid, p_placement text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
 perform marketing_v2_private.check_creative_admin();
 if p_article is null or p_placement is null or p_placement not in ('article_mid','article_end','article_sidebar')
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
    'sourceUrl',coalesce(k.editorial_source_url,''),'verifiedOn',coalesce(k.editorial_verified_on::text,''),'reviewBy',coalesce(k.editorial_review_by::text,''),
    'customText',coalesce(k.editorial_custom_text,''),'customCode',coalesce(k.editorial_custom_code,''))) order by k.id),'[]'::jsonb) from pieces k),
  'invalid', (select count(*)>200 or coalesce(bool_or(a.enabled or a.creative_id is not null or a.starts_at is not null or a.ends_at is not null
    or (a.content_id is not null and not a.explicit_device_selection) or a.priority not between 0 and 100),false) from proposals a))
 into result from article;
 if result is null then raise exception 'Unknown article' using errcode='22023';end if;
 if (result->>'invalid')::boolean then raise exception 'Preview scope exceeds bounds or contains unsupported proposal' using errcode='22023';end if;
 return result-'invalid';
end $function$
$expected$ THEN RAISE EXCEPTION 'Unexpected candidate: read_article_editorial_preview'; END IF;
 IF pg_get_functiondef(to_regprocedure('marketing_v2_private.save_advanced_draft(uuid,integer,jsonb)')) IS DISTINCT FROM $expected$CREATE OR REPLACE FUNCTION marketing_v2_private.save_advanced_draft(p_id uuid, p_expected_revision integer, p_payload jsonb)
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
end $function$
$expected$ THEN RAISE EXCEPTION 'Unexpected candidate: save_advanced_draft'; END IF;
 IF pg_get_functiondef(to_regprocedure('marketing_v2_private.save_article_proposal(uuid,integer,uuid,text,integer,uuid,uuid,boolean)')) IS DISTINCT FROM $expected$CREATE OR REPLACE FUNCTION marketing_v2_private.save_article_proposal(p_campaign uuid, p_expected_revision integer, p_article uuid, p_placement text, p_priority integer, p_desktop uuid, p_mobile uuid, p_remove boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.marketing_campaigns%rowtype; a public.marketing_assignments%rowtype; d text; k uuid; article_slug text; aid uuid; v_rule jsonb;
begin
 c:=marketing_v2_private.lock_editorial_draft(p_campaign,p_expected_revision);
 if p_article is null or p_placement is null or p_placement not in ('article_mid','article_end','article_sidebar')
 or p_priority is null or p_priority not between 0 and 100 or p_remove is null
 or (p_remove and (p_desktop is not null or p_mobile is not null))
 or (p_placement='article_sidebar' and p_mobile is not null)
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
  perform 1 from public.marketing_placements where key=p_placement and family='article' and ((p_placement='article_sidebar' and format='rectangle' and desktop_only) or (p_placement<>'article_sidebar' and format='billboard' and not desktop_only)) for share;
  if not found then raise exception 'Incompatible placement' using errcode='22023';end if;
  if a.id is null and (select count(*) from public.marketing_assignments where campaign_id=c.id and content_id is not null)>=200
  then raise exception 'Article proposal limit' using errcode='22023';end if;
  foreach d in array array['desktop','mobile'] loop
   k:=case when d='desktop' then p_desktop else p_mobile end;
   if k is not null then
    perform 1 from public.marketing_creatives x join storage.objects o on o.bucket_id='marketing-v2-drafts' and o.name=x.storage_path
    join storage.buckets b on b.id=o.bucket_id and not b.public
    where x.id=k and x.campaign_id=c.id and x.device=d and x.format=case when p_placement='article_sidebar' then 'rectangle' else 'billboard' end and not x.approved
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
end $function$
$expected$ THEN RAISE EXCEPTION 'Unexpected candidate: save_article_proposal'; END IF;
END
$guard$;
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
 (a.placement_key not in ('home_featured','home_directory','promotion_directory','article_mid','article_end')
 or a.enabled or not a.explicit_device_selection or a.creative_id is not null or a.category is not null
 or a.starts_at is not null or a.ends_at is not null
 or (a.content_id is null and a.desktop_creative_id is null and a.mobile_creative_id is null)
 or (a.content_id is not null and (a.placement_key not in ('article_mid','article_end') or not exists(select 1 from public.blog_posts b where b.id::text=a.content_id and b.published)))))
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
 elsif p_path ~ '^/(noticias|blog)/[a-z0-9]+(-[a-z0-9]+)*$' then
  family:='article';
  -- The existing rule writer locks the article first; re-resolve after lock.
  perform 1 from public.blog_posts b where b.slug=split_part(p_path,'/',3) for share;
  ctx:=marketing_v2_private.read_publisher_content(p_path);
  if ctx is null then return null;end if;
  article_id:=ctx->>'contentId';
  sponsor_id:=(ctx->'sponsorship'->>'partnerId')::uuid;
  sponsor_slug:=ctx->'sponsorship'->>'partnerSlug';
  placements:=case when ctx->>'articleLength'='short' then array['article_end'] else array['article_mid','article_end'] end;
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
 elsif p_path ~ '^/(noticias|blog)/[a-z0-9]+(-[a-z0-9]+)*$' then
  family:='article';
  -- The existing rule writer locks the article first; re-resolve after lock.
  perform 1 from public.blog_posts b where b.slug=split_part(p_path,'/',3) for share;
  ctx:=marketing_v2_private.read_publisher_content(p_path);
  if ctx is null then return null;end if;
  article_id:=ctx->>'contentId';
  sponsor_id:=(ctx->'sponsorship'->>'partnerId')::uuid;
  sponsor_slug:=ctx->'sponsorship'->>'partnerSlug';
  placements:=case when ctx->>'articleLength'='short' then array['article_end'] else array['article_mid','article_end'] end;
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

CREATE OR REPLACE FUNCTION marketing_v2_private.read_publisher_snapshot(p_country text, p_declared_age integer, p_device text, p_placements text[], p_content_id text, p_category text, p_sponsor_id uuid, p_sponsor_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare snap jsonb; result jsonb; article boolean; chosen text[];
begin
 if p_category is not null or p_placements is null or cardinality(p_placements) not between 1 and 2
 or exists(select 1 from unnest(p_placements) p where p is null or p not in ('home_featured','home_directory','promotion_directory','article_mid','article_end')) then return null;end if;
 article:=p_content_id is not null;
 if article then
  if p_content_id !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  or exists(select 1 from unnest(p_placements) p where p not in ('article_mid','article_end')) then return null;end if;
 else
  if p_sponsor_id is not null or p_sponsor_slug is not null or exists(select 1 from unnest(p_placements) p where p in ('article_mid','article_end')) then return null;end if;
 end if;
 snap:=marketing_v2_private.read_declared_page_snapshot(p_country,p_declared_age,p_device,p_placements,p_content_id,null,p_sponsor_id,p_sponsor_slug,'unknown',true);
 if snap is null then return null;end if;
 -- Determine editorial intent BEFORE eligibility filtering so an explicit empty,
 -- ineligible or ambiguous winner does not promote a lower-priority creative.
 with intents as (
  select a.id,a.placement_key,a.content_id,a.priority,a.explicit_device_selection,
    case when p_device='desktop' then a.desktop_creative_id else a.mobile_creative_id end piece_id
  from public.marketing_assignments a join public.marketing_campaigns c on c.id=a.campaign_id
  where a.enabled and a.placement_key=any(p_placements) and a.category is null
   and (a.content_id is null or a.content_id=p_content_id)
   and (p_sponsor_id is null or (c.partner_id=p_sponsor_id and a.content_id=p_content_id))
   and (a.starts_at is null or a.starts_at<=statement_timestamp())
   and (a.ends_at is null or a.ends_at>statement_timestamp())
 ), ranked as (
  select i.*,dense_rank() over(partition by placement_key order by (content_id is not null) desc,priority desc) position
  from intents i
 ), exact as (
  select r.* from ranked r where (not article or (position=1 and
    (select count(*) from ranked t where t.placement_key=r.placement_key and t.position=1)=1))
   and explicit_device_selection and piece_id is not null
 )
 select coalesce(array_agg(a->>'id'),array[]::text[]) into chosen
 from jsonb_array_elements(snap->'assignments') a join exact e on e.id::text=a->>'id' and e.piece_id::text=a->>'creativeId'
 join public.marketing_creatives k on k.id=e.piece_id
 where nullif(btrim(k.editorial_title),'') is not null
  and k.editorial_destination_url is not null and k.editorial_source_url is not null
  and k.editorial_verified_on<= (statement_timestamp() at time zone 'UTC')::date
  and k.editorial_review_by> (statement_timestamp() at time zone 'UTC')::date;
 select snap || jsonb_build_object(
 'assignments',coalesce((select jsonb_agg(a order by a->>'id') from jsonb_array_elements(snap->'assignments') a where a->>'id'=any(chosen)),'[]'::jsonb),
 'creatives',coalesce((select jsonb_agg(k||jsonb_build_object('publisherEditorial',jsonb_build_object(
   'title',c.editorial_title,'sourceUrl',c.editorial_source_url,'destinationUrl',c.editorial_destination_url,
   'description',coalesce(c.editorial_description,''),'customText',coalesce(c.editorial_custom_text,''),'customCode',coalesce(c.editorial_custom_code,''),
   'reviewUntil',to_char(c.editorial_review_by::timestamp,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) order by k->>'id')
  from jsonb_array_elements(snap->'creatives') k join public.marketing_creatives c on c.id::text=k->>'id'
  where exists(select 1 from jsonb_array_elements(snap->'assignments') a where a->>'id'=any(chosen) and a->>'creativeId'=k->>'id')),'[]'::jsonb))
 into result;
 return result;
end $function$;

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
       (place='promotion_directory' and fam='promotion_directory')) then return null;end if;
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

CREATE OR REPLACE FUNCTION marketing_v2_private.read_article_editorial_preview(p_article uuid, p_placement text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    'sourceUrl',coalesce(k.editorial_source_url,''),'verifiedOn',coalesce(k.editorial_verified_on::text,''),'reviewBy',coalesce(k.editorial_review_by::text,''),
    'customText',coalesce(k.editorial_custom_text,''),'customCode',coalesce(k.editorial_custom_code,''))) order by k.id),'[]'::jsonb) from pieces k),
  'invalid', (select count(*)>200 or coalesce(bool_or(a.enabled or a.creative_id is not null or a.starts_at is not null or a.ends_at is not null
    or (a.content_id is not null and not a.explicit_device_selection) or a.priority not between 0 and 100),false) from proposals a))
 into result from article;
 if result is null then raise exception 'Unknown article' using errcode='22023';end if;
 if (result->>'invalid')::boolean then raise exception 'Preview scope exceeds bounds or contains unsupported proposal' using errcode='22023';end if;
 return result-'invalid';
end $function$;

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
end $function$;

CREATE OR REPLACE FUNCTION marketing_v2_private.save_article_proposal(p_campaign uuid, p_expected_revision integer, p_article uuid, p_placement text, p_priority integer, p_desktop uuid, p_mobile uuid, p_remove boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

ALTER TABLE marketing_v2_private.measurement_events DROP CONSTRAINT measurement_events_check1, ADD CONSTRAINT measurement_events_check1 CHECK ((((placement = ANY (ARRAY['home_featured'::text, 'home_directory'::text])) AND (page_family = 'home'::text)) OR ((placement = ANY (ARRAY['article_mid'::text, 'article_end'::text])) AND (page_family = 'article'::text)) OR ((placement = 'promotion_directory'::text) AND (page_family = 'promotion_directory'::text))));
COMMIT;
