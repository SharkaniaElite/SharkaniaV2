-- ISOLATED CANDIDATE. No public asset URL or endpoint. Service-only proof.
begin;
create function marketing_v2_private.read_asset_proof(
 p_country text,p_age integer,p_device text,p_placements text[],p_content_id text,p_category text,p_sponsor_id uuid,p_sponsor_slug text,p_creative uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare snapshot jsonb; proof jsonb;
begin
 if p_creative is null then return null; end if;
 snapshot:=marketing_v2_private.read_page_snapshot(p_country,p_age,p_device,p_placements,p_content_id,p_category,p_sponsor_id,p_sponsor_slug);
 if snapshot is null or not exists(select 1 from jsonb_array_elements(snapshot->'creatives') c where c->>'id'=p_creative::text) then return null; end if;
 -- The server must additionally confirm the selected ID with the page resolver.
 -- Proof never goes to the browser. No signed URL, no direct bucket access.
 select jsonb_build_object('id',k.id,'campaignId',k.campaign_id,'path',k.storage_path,'sha256',k.checksum,'bytes',k.verified_bytes,'mime',k.verified_mime,'revision',k.revision)
 into proof from public.marketing_creatives k
 where k.id=p_creative and k.approved;
 return proof;
end $$;
revoke all on function marketing_v2_private.read_asset_proof(text,integer,text,text[],text,text,uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.read_asset_proof(text,integer,text,text[],text,text,uuid,text,uuid) to service_role;
create function public.marketing_read_asset_proof(
 p_country text,p_age integer,p_device text,p_placements text[],p_content_id text,p_category text,p_sponsor_id uuid,p_sponsor_slug text,p_creative uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select marketing_v2_private.read_asset_proof(p_country,p_age,p_device,p_placements,p_content_id,p_category,p_sponsor_id,p_sponsor_slug,p_creative)
$$;
revoke all on function public.marketing_read_asset_proof(text,integer,text,text[],text,text,uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketing_read_asset_proof(text,integer,text,text[],text,text,uuid,text,uuid) to service_role;
commit;
