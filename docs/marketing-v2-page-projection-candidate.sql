-- ISOLATED REVIEW CANDIDATE. Apply after schema/storage/creative candidates.
-- No public endpoint, no publication writer, no production migration.
begin;
create table marketing_v2_private.publication_control(
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 emergency_off boolean not null default true
);
alter table marketing_v2_private.publication_control enable row level security;
revoke all on marketing_v2_private.publication_control from public,anon,authenticated,service_role;
insert into marketing_v2_private.publication_control(singleton) values(true);

create function marketing_v2_private.read_page_snapshot(
 p_country text,p_age integer,p_device text,p_placements text[],
 p_content_id text,p_category text,p_sponsor_id uuid,p_sponsor_slug text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if p_country is null or p_country !~ '^[A-Z]{2}$' or p_age is null or p_age not between 18 and 120
 or p_device is null or p_device not in ('desktop','mobile')
 or p_placements is null or cardinality(p_placements) not between 1 and 3
 or exists(select 1 from unnest(p_placements) k where k is null or not exists(select 1 from public.marketing_placements m where m.key=k))
 or (select count(distinct k) from unnest(p_placements) k)<>cardinality(p_placements)
 or (p_content_id is not null and length(btrim(p_content_id)) not between 1 and 300)
 or (p_category is not null and length(btrim(p_category)) not between 1 and 120)
 or ((p_sponsor_id is null)<>(p_sponsor_slug is null))
 or (p_sponsor_slug is not null and p_sponsor_slug !~ '^[a-z0-9-]{1,80}$')
 then return null; end if;
 if not exists(select 1 from marketing_v2_private.publication_control where singleton and enabled and not emergency_off)
 then return null; end if;
 -- Single statement snapshot. Time comes from database, never the browser.
 with eligible as materialized (
   select c.id,c.partner_id,c.title,c.disclosure,c.source_url,c.destination_url,c.starts_at,c.ends_at,
     c.documented_indefinite,c.verified_at,c.review_due_at,c.min_age,c.revision,p.slug as partner_slug,p.approved_destination_hosts,
     m.country_code,m.evidence_url,m.legal_reviewed_at,m.legal_review_due_at
   from public.marketing_campaigns c
   join public.marketing_partners p on p.id=c.partner_id
   join public.marketing_market_permissions m on m.campaign_id=c.id and m.country_code=p_country
   where c.status='approved' and p.active and c.min_age<=p_age
     and (p_sponsor_id is null or (p.id=p_sponsor_id and p.slug=p_sponsor_slug))
     and c.starts_at<=statement_timestamp() and (c.ends_at>statement_timestamp() or (c.ends_at is null and c.documented_indefinite))
     and c.verified_at<=statement_timestamp() and c.review_due_at>statement_timestamp()
     and m.advertising='allowed' and m.operator_eligible and m.legal_reviewed_at<=statement_timestamp() and m.legal_review_due_at>statement_timestamp()
     and nullif(btrim(c.disclosure),'') is not null and c.source_url is not null and c.destination_url is not null and m.evidence_url is not null
 ), valid_creatives as materialized (
   select k.id,k.campaign_id,k.device,k.format,k.width,k.height,k.alt,k.revision
   from public.marketing_creatives k join eligible e on e.id=k.campaign_id
   where k.approved and k.device=p_device and k.verified_at<=statement_timestamp()
   and exists(select 1 from storage.objects o where o.bucket_id='marketing-v2-drafts' and o.name=k.storage_path
    and o.metadata->>'size'=k.verified_bytes::text and o.metadata->>'mimetype'=k.verified_mime)
   and exists(select 1 from storage.buckets b where b.id='marketing-v2-drafts' and not b.public)
 ), assignments as materialized (
   select a.id,a.campaign_id,a.placement_key,a.priority,a.content_id,a.category,a.starts_at,a.ends_at,a.creative_id
   from public.marketing_assignments a join eligible e on e.id=a.campaign_id
   join public.marketing_placements p on p.key=a.placement_key
   where a.enabled and p.enabled and p.key=any(p_placements) and (not p.desktop_only or p_device='desktop')
     and (a.content_id is null or a.content_id=p_content_id)
     and (a.category is null or a.category=p_category)
     and (a.starts_at is null or a.starts_at<=statement_timestamp()) and (a.ends_at is null or a.ends_at>statement_timestamp())
     and exists(select 1 from valid_creatives k where k.campaign_id=a.campaign_id and k.format=p.format and (a.creative_id is null or a.creative_id=k.id))
 ), selected as materialized (
   select e.* from eligible e where exists(select 1 from assignments a where a.campaign_id=e.id)
 ), pieces as materialized (
   select k.* from valid_creatives k
   where exists(select 1 from assignments a join public.marketing_placements p on p.key=a.placement_key
     where a.campaign_id=k.campaign_id and p.format=k.format and (a.creative_id is null or a.creative_id=k.id))
 )
 select case when (select count(*) from assignments)>200 or (select count(*) from pieces)>200 or (select count(*) from selected)>200 then null
 else jsonb_build_object(
 'partners',coalesce((select jsonb_agg(jsonb_build_object('id',p.partner_id,'active',true,'slug',p.partner_slug,'approvedDestinationHosts',p.approved_destination_hosts)) from (select distinct partner_id,partner_slug,approved_destination_hosts from selected) p),'[]'::jsonb),
 'campaigns',coalesce((select jsonb_agg(jsonb_build_object('id',id,'partnerId',partner_id,'status','approved','title',title,'disclosure',disclosure,'sourceUrl',source_url,'destinationUrl',destination_url,
   'startsAt',to_char(starts_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'endsAt',to_char(ends_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
   'documentedIndefinite',documented_indefinite,'verifiedAt',to_char(verified_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'reviewDueAt',to_char(review_due_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'minAge',min_age,'revision',revision)) from selected),'[]'::jsonb),
 'permissions',coalesce((select jsonb_agg(jsonb_build_object('campaignId',id,'countryCode',country_code,'advertising','allowed','operatorEligible',true,'evidenceUrl',evidence_url,
   'legalReviewedAt',to_char(legal_reviewed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'legalReviewDueAt',to_char(legal_review_due_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) from selected),'[]'::jsonb),
 'creatives',coalesce((select jsonb_agg(jsonb_build_object('id',id,'campaignId',campaign_id,'device',device,'format',format,'width',width,'height',height,'alt',alt,'approved',true,'revision',revision)) from pieces),'[]'::jsonb),
 'assignments',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',id,'campaignId',campaign_id,'placement',placement_key,'enabled',true,'priority',priority,'contentId',content_id,'category',category,
   'startsAt',to_char(starts_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'endsAt',to_char(ends_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'creativeId',creative_id))) from assignments),'[]'::jsonb),
 'enabledPlacements',coalesce((select jsonb_agg(key) from public.marketing_placements where enabled and key=any(p_placements) and (not desktop_only or p_device='desktop')),'[]'::jsonb)
 ) end into result;
 return result;
end $$;
revoke all on function marketing_v2_private.read_page_snapshot(text,integer,text,text[],text,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.read_page_snapshot(text,integer,text,text[],text,text,uuid,text) to service_role;
create function public.marketing_read_page_snapshot(
 p_country text,p_age integer,p_device text,p_placements text[],p_content_id text,p_category text,p_sponsor_id uuid,p_sponsor_slug text)
returns jsonb language sql stable security invoker set search_path='' as $$
 select marketing_v2_private.read_page_snapshot(p_country,p_age,p_device,p_placements,p_content_id,p_category,p_sponsor_id,p_sponsor_slug)
$$;
revoke all on function public.marketing_read_page_snapshot(text,integer,text,text[],text,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.marketing_read_page_snapshot(text,integer,text,text[],text,text,uuid,text) to service_role;
commit;
