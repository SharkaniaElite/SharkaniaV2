-- Essential private device selection. Candidate after 12, no activation.
begin;
alter table public.marketing_assignments
 add column explicit_device_selection boolean not null default false,
 add column desktop_creative_id uuid,
 add column mobile_creative_id uuid,
 add constraint marketing_assignment_desktop_fk foreign key(desktop_creative_id,campaign_id) references public.marketing_creatives(id,campaign_id),
 add constraint marketing_assignment_mobile_fk foreign key(mobile_creative_id,campaign_id) references public.marketing_creatives(id,campaign_id),
 add constraint marketing_assignment_selection_mode check(
  (explicit_device_selection and creative_id is null) or
  (not explicit_device_selection and desktop_creative_id is null and mobile_creative_id is null));
create function marketing_v2_private.select_draft_creative(p_campaign uuid,p_expected_revision integer,p_placement text,p_device text,p_creative uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.marketing_campaigns%rowtype; a public.marketing_assignments%rowtype; p public.marketing_placements%rowtype;
begin
 perform marketing_v2_private.check_creative_admin();
 if p_device is null or p_device not in ('desktop','mobile') or p_campaign is null or p_expected_revision is null
 or p_expected_revision not between 1 and 2147483646 then raise exception 'Invalid selection' using errcode='22023';end if;
 select * into c from public.marketing_campaigns where id=p_campaign for update;
 if not found or c.status<>'draft' then raise exception 'Draft unavailable' using errcode='42501';end if;
 if c.revision<>p_expected_revision then raise exception 'Draft revision conflict' using errcode='40001';end if;
 select * into p from public.marketing_placements where key=p_placement for share;
 if not found or (p.desktop_only and p_device='mobile') then raise exception 'Incompatible placement' using errcode='22023';end if;
 select * into a from public.marketing_assignments where campaign_id=p_campaign and placement_key=p_placement and content_id is null and category is null for update;
 if not found or a.enabled or a.creative_id is not null or a.starts_at is not null or a.ends_at is not null or a.priority<>0
 or a.revision>=2147483647 then raise exception 'Disabled unscoped proposal required' using errcode='42501';end if;
 if p_creative is not null then
  perform 1 from public.marketing_creatives k join storage.objects o on o.bucket_id='marketing-v2-drafts' and o.name=k.storage_path
  join storage.buckets b on b.id=o.bucket_id and not b.public
  where k.id=p_creative and k.campaign_id=p_campaign and k.device=p_device and k.format=p.format and not k.approved
  and k.verified_at is not null and k.verified_mime='image/png' and k.verified_bytes between 1 and 2097152
  and k.checksum ~ '^[0-9a-f]{64}$' and o.metadata->>'size'=k.verified_bytes::text and o.metadata->>'mimetype'=k.verified_mime;
  if not found then raise exception 'Incompatible private creative' using errcode='22023';end if;
 end if;
 update public.marketing_assignments set explicit_device_selection=true,
  desktop_creative_id=case when p_device='desktop' then p_creative else desktop_creative_id end,
  mobile_creative_id=case when p_device='mobile' then p_creative else mobile_creative_id end,revision=a.revision+1
 where id=a.id;
 update public.marketing_campaigns set revision=c.revision+1,updated_at=now() where id=c.id;
 insert into public.marketing_change_log(actor_id,entity,entity_id,action,previous_revision,next_revision,reason)
 values(auth.uid(),'campaign',c.id::text,'draft_creative_selected',c.revision,c.revision+1,p_placement||':'||p_device||':'||coalesce(p_creative::text,'cleared'));
 return jsonb_build_object('id',c.id,'revision',c.revision+1);
end $$;
revoke all on function marketing_v2_private.select_draft_creative(uuid,integer,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.select_draft_creative(uuid,integer,text,text,uuid) to authenticated;
create function public.marketing_select_draft_creative(p_campaign uuid,p_expected_revision integer,p_placement text,p_device text,p_creative uuid)
returns jsonb language sql security invoker set search_path='' as $$
 select marketing_v2_private.select_draft_creative(p_campaign,p_expected_revision,p_placement,p_device,p_creative)
$$;
revoke all on function public.marketing_select_draft_creative(uuid,integer,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketing_select_draft_creative(uuid,integer,text,text,uuid) to authenticated;
-- Preserve existing public projection gates and legacy override behavior. Explicit
-- device selection never falls back to a different piece or device when absent.
create or replace function marketing_v2_private.read_page_snapshot(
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
   select a.id,a.campaign_id,a.placement_key,a.priority,a.content_id,a.category,a.starts_at,a.ends_at,case when a.explicit_device_selection then case when p_device='desktop' then a.desktop_creative_id else a.mobile_creative_id end else a.creative_id end as creative_id
   from public.marketing_assignments a join eligible e on e.id=a.campaign_id
   join public.marketing_placements p on p.key=a.placement_key
   where a.enabled and p.enabled and p.key=any(p_placements) and (not p.desktop_only or p_device='desktop')
     and (a.content_id is null or a.content_id=p_content_id)
     and (a.category is null or a.category=p_category)
     and (a.starts_at is null or a.starts_at<=statement_timestamp()) and (a.ends_at is null or a.ends_at>statement_timestamp())
     and exists(select 1 from valid_creatives k where k.campaign_id=a.campaign_id and k.format=p.format and
       (case when a.explicit_device_selection then (case when a.explicit_device_selection then case when p_device='desktop' then a.desktop_creative_id else a.mobile_creative_id end else a.creative_id end)=k.id else (a.creative_id is null or a.creative_id=k.id) end))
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
commit;
