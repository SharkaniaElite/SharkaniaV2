-- B06: owner-confirmed publication lifecycle. Candidate; deploy only after isolated QA.
begin;
create function marketing_v2_private.publication_host(p_url text) returns text
language sql immutable set search_path='' as $$
 select case when length(p_url)<=2000 and p_url ~ '^https://([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?([/?#][^[:space:]\\]*)?$'
 then lower(substring(p_url from '^https://([^/?#]+)')) else null end
$$;
revoke all on function marketing_v2_private.publication_host(text) from public,anon,authenticated,service_role;

create function marketing_v2_private.admin_publication(p_id uuid,p_expected_revision integer,p_action text,p_countries text[],p_evidence text,p_hosts text[],p_disclosure text,p_reason text,p_confirmed boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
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
end $$;
revoke all on function marketing_v2_private.admin_publication(uuid,integer,text,text[],text,text[],text,text,boolean) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.admin_publication(uuid,integer,text,text[],text,text[],text,text,boolean) to authenticated;
create function public.marketing_admin_publication(p_id uuid,p_expected_revision integer,p_action text,p_countries text[],p_evidence text,p_hosts text[],p_disclosure text,p_reason text,p_confirmed boolean) returns jsonb
language sql security invoker set search_path='' as $$
 select marketing_v2_private.admin_publication(p_id,p_expected_revision,p_action,p_countries,p_evidence,p_hosts,p_disclosure,p_reason,p_confirmed)
$$;
revoke all on function public.marketing_admin_publication(uuid,integer,text,text[],text,text[],text,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.marketing_admin_publication(uuid,integer,text,text[],text,text[],text,text,boolean) to authenticated;
commit;
