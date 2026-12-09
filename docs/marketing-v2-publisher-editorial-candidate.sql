-- Review candidate after UX06B and publisher age candidates. No hosted apply.
-- Actual publisher reads only; no approval, activation, grants to browsers or data import.
begin;
create function marketing_v2_private.read_publisher_content(p_path text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare article public.blog_posts%rowtype; rule jsonb; v_slug text; partner_slug text; h2 integer;
begin
 if p_path is null or p_path !~ '^/(noticias|blog)/[a-z0-9]+(-[a-z0-9]+)*$' or length(p_path)>512 then return null;end if;
 if not exists(select 1 from marketing_v2_private.publication_control where singleton and enabled and not emergency_off) then return null;end if;
 v_slug:=split_part(p_path,'/',3);
 if (select count(*) from public.blog_posts b where b.slug=v_slug and b.published)<>1 then return null;end if;
 select * into article from public.blog_posts b where b.slug=v_slug and b.published
 and p_path=(case when b.category='Noticias' then '/noticias/' when b.category='Promociones' then '/promociones/' else '/blog/' end)||b.slug;
 if not found or article.body is null or jsonb_typeof(to_jsonb(article.body))<>'array' then return null;end if;
 rule:=marketing_v2_private.editorial_rule(article.id,article.slug);
 if rule->>'partnerId' is not null then
  select p.slug into partner_slug from public.marketing_partners p where p.id=(rule->>'partnerId')::uuid and p.active;
  if partner_slug is null then return null;end if;
 elsif rule->>'source'='legacy' then return null;
 end if;
 select count(*) into h2 from jsonb_array_elements(to_jsonb(article.body)) x where x->>'type'='h2';
 return jsonb_build_object('path',p_path,'family','article','contentId',article.id,'articleLength',case when h2<3 then 'short' else 'long' end,
 'sponsorship',case when partner_slug is null then jsonb_build_object('kind','none') else jsonb_build_object('kind','exclusive','partnerId',rule->>'partnerId','partnerSlug',partner_slug) end);
end $$;
revoke all on function marketing_v2_private.read_publisher_content(text) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.read_publisher_content(text) to service_role;
create function public.marketing_read_publisher_content(p_path text) returns jsonb language sql stable security invoker set search_path='' as $$
 select marketing_v2_private.read_publisher_content(p_path)
$$;
revoke all on function public.marketing_read_publisher_content(text) from public,anon,authenticated,service_role;
grant execute on function public.marketing_read_publisher_content(text) to service_role;

create function marketing_v2_private.read_publisher_snapshot(
 p_country text,p_declared_age integer,p_device text,p_placements text[],
 p_content_id text,p_category text,p_sponsor_id uuid,p_sponsor_slug text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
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
end $$;
revoke all on function marketing_v2_private.read_publisher_snapshot(text,integer,text,text[],text,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function marketing_v2_private.read_publisher_snapshot(text,integer,text,text[],text,text,uuid,text) to service_role;
create function public.marketing_read_publisher_snapshot(
 p_country text,p_declared_age integer,p_device text,p_placements text[],p_content_id text,p_category text,p_sponsor_id uuid,p_sponsor_slug text)
returns jsonb language sql stable security invoker set search_path='' as $$
 select marketing_v2_private.read_publisher_snapshot(p_country,p_declared_age,p_device,p_placements,p_content_id,p_category,p_sponsor_id,p_sponsor_slug)
$$;
revoke all on function public.marketing_read_publisher_snapshot(text,integer,text,text[],text,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.marketing_read_publisher_snapshot(text,integer,text,text[],text,text,uuid,text) to service_role;
commit;
