-- B06 REVIEW CANDIDATE, after existing schema/projection/asset functions. No production apply.
-- Explicit per-market declaration support; all existing rows remain verified-only.
-- No new permission, legal review, campaign approval, public browser RPC or credentials.
begin;
alter table public.marketing_market_permissions add column age_control_method text not null default 'verified'
 check(age_control_method in ('verified','declared_18'));
alter table public.marketing_market_permissions add column network_risk_method text not null default 'clear_required'
 check(network_risk_method in ('clear_required','wpt_location_only')),
 add constraint marketing_declared_risk_method_check check(network_risk_method<>'wpt_location_only' or age_control_method='declared_18'),
 add column publisher_territorial_scope text not null default 'location_and_residence'
 check(publisher_territorial_scope in ('location_only','location_and_residence'));
-- Location-only must be independently and explicitly configured; a VPN risk exception does not prove residence.

-- A separate RPC prevents a declaration from being sent as verified age to existing callers.
-- The old numeric threshold is used only as an internal min_age filter. The returned
-- snapshot is restricted again to the exact market's explicitly opted-in campaigns.
create function marketing_v2_private.read_declared_page_snapshot(
 p_country text,p_declared_age integer,p_device text,p_placements text[],
 p_content_id text,p_category text,p_sponsor_id uuid,p_sponsor_slug text,p_network_risk text default 'clear',p_location_only boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare snap jsonb; ids text[];
begin
 if p_declared_age is distinct from 18 or p_network_risk is null or p_network_risk not in ('clear','unknown') or p_location_only is null then return null;end if;
 snap:=marketing_v2_private.read_page_snapshot(p_country,18,p_device,p_placements,p_content_id,p_category,p_sponsor_id,p_sponsor_slug);
 if snap is null then return null;end if;
 select coalesce(array_agg(c->>'id'),array[]::text[]) into ids
 from jsonb_array_elements(snap->'campaigns') c
 join public.marketing_campaigns mc on mc.id::text=c->>'id'
 join public.marketing_market_permissions m on m.campaign_id=mc.id and m.country_code=p_country
 join public.marketing_partners p on p.id=mc.partner_id
 where mc.min_age=18 and m.age_control_method='declared_18'
   and (not p_location_only or m.publisher_territorial_scope='location_only')
   and (p_network_risk='clear' or (m.network_risk_method='wpt_location_only' and p.slug='wpt-global'));
 return snap || jsonb_build_object(
 'campaigns',coalesce((select jsonb_agg(c) from jsonb_array_elements(snap->'campaigns') c where c->>'id'=any(ids)),'[]'::jsonb),
 'partners',coalesce((select jsonb_agg(p) from jsonb_array_elements(snap->'partners') p where exists(
  select 1 from jsonb_array_elements(snap->'campaigns') c where c->>'id'=any(ids) and c->>'partnerId'=p->>'id')),'[]'::jsonb),
 'permissions',coalesce((select jsonb_agg(m||jsonb_build_object('ageControlMethod','declared_18','networkRiskMethod',case when p_network_risk='unknown' then 'wpt_location_only' else 'clear_required' end))
  from jsonb_array_elements(snap->'permissions') m where m->>'campaignId'=any(ids) and m->>'countryCode'=p_country),'[]'::jsonb),
 'creatives',coalesce((select jsonb_agg(c) from jsonb_array_elements(snap->'creatives') c where c->>'campaignId'=any(ids)),'[]'::jsonb),
 'assignments',coalesce((select jsonb_agg(a) from jsonb_array_elements(snap->'assignments') a where a->>'campaignId'=any(ids)),'[]'::jsonb));
end $$;
revoke all on function marketing_v2_private.read_declared_page_snapshot(text,integer,text,text[],text,text,uuid,text,text,boolean) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.read_declared_page_snapshot(text,integer,text,text[],text,text,uuid,text,text,boolean) to service_role;
create function public.marketing_read_declared_page_snapshot(
 p_country text,p_declared_age integer,p_device text,p_placements text[],
 p_content_id text,p_category text,p_sponsor_id uuid,p_sponsor_slug text,p_network_risk text default 'clear',p_location_only boolean default false)
returns jsonb language sql stable security invoker set search_path='' as $$
 select marketing_v2_private.read_declared_page_snapshot(p_country,p_declared_age,p_device,p_placements,p_content_id,p_category,p_sponsor_id,p_sponsor_slug,p_network_risk,p_location_only)
$$;
revoke all on function public.marketing_read_declared_page_snapshot(text,integer,text,text[],text,text,uuid,text,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.marketing_read_declared_page_snapshot(text,integer,text,text[],text,text,uuid,text,text,boolean) to service_role;

create function marketing_v2_private.read_declared_asset_proof(
 p_country text,p_declared_age integer,p_device text,p_placements text[],
 p_content_id text,p_category text,p_sponsor_id uuid,p_sponsor_slug text,p_creative uuid,p_network_risk text default 'clear',p_location_only boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare snap jsonb;
begin
 if p_creative is null then return null;end if;
 snap:=marketing_v2_private.read_declared_page_snapshot(p_country,p_declared_age,p_device,p_placements,p_content_id,p_category,p_sponsor_id,p_sponsor_slug,p_network_risk,p_location_only);
 if snap is null or not exists(select 1 from jsonb_array_elements(snap->'creatives') c where c->>'id'=p_creative::text) then return null;end if;
 return marketing_v2_private.read_asset_proof(p_country,18,p_device,p_placements,p_content_id,p_category,p_sponsor_id,p_sponsor_slug,p_creative);
end $$;
revoke all on function marketing_v2_private.read_declared_asset_proof(text,integer,text,text[],text,text,uuid,text,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.read_declared_asset_proof(text,integer,text,text[],text,text,uuid,text,uuid,text,boolean) to service_role;
create function public.marketing_read_declared_asset_proof(
 p_country text,p_declared_age integer,p_device text,p_placements text[],
 p_content_id text,p_category text,p_sponsor_id uuid,p_sponsor_slug text,p_creative uuid,p_network_risk text default 'clear',p_location_only boolean default false)
returns jsonb language sql stable security invoker set search_path='' as $$
 select marketing_v2_private.read_declared_asset_proof(p_country,p_declared_age,p_device,p_placements,p_content_id,p_category,p_sponsor_id,p_sponsor_slug,p_creative,p_network_risk,p_location_only)
$$;
revoke all on function public.marketing_read_declared_asset_proof(text,integer,text,text[],text,text,uuid,text,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.marketing_read_declared_asset_proof(text,integer,text,text[],text,text,uuid,text,uuid,text,boolean) to service_role;
commit;
