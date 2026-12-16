-- Only run on the isolated, unlinked CI database.
\set ON_ERROR_STOP on
begin;
do $$begin
 if (select enabled or not emergency_off from marketing_v2_private.publication_control where singleton) is distinct from false
 or (select enabled from marketing_v2_private.editor_control where singleton) is distinct from false
 or (select enabled from marketing_v2_private.upload_control where singleton) is distinct from false
 or (select count(*) from marketing_v2_private.consent_policy where enabled)<>0
 then raise exception 'Expected all migrated controls OFF';end if;
 if (select public from storage.buckets where id='marketing-v2-drafts') is distinct from false
 then raise exception 'Private bucket not private';end if;
 if has_function_privilege('anon','public.marketing_read_consent(uuid,uuid,text)','EXECUTE')
 or has_function_privilege('authenticated','public.marketing_read_consent(uuid,uuid,text)','EXECUTE')
 then raise exception 'Private consent read exposed';end if;
end$$;
insert into public.marketing_campaigns(partner_id,slug,title)
select id,'qa-migration-rollback','Synthetic rollback sentinel' from public.marketing_partners order by slug limit 1;
do $$begin
 if not exists(select 1 from public.marketing_campaigns where slug='qa-migration-rollback') then raise exception 'Missing synthetic sentinel';end if;
end$$;
create function pg_temp.protected_snapshot() returns jsonb language sql stable as $$
select jsonb_build_object(
 'campaigns',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from public.marketing_campaigns t),
 'partners',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from public.marketing_partners t),
 'permissions',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from public.marketing_market_permissions t),
 'creatives',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from public.marketing_creatives t),
 'placements',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from public.marketing_placements t),
 'assignments',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from public.marketing_assignments t),
 'changes',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from public.marketing_change_log t),
 'consent',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from marketing_v2_private.consent_state t),
 'buckets',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from storage.buckets t),
 'objects',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from storage.objects t));
$$;
update marketing_v2_private.publication_control set enabled=true,emergency_off=false where singleton;
update marketing_v2_private.editor_control set enabled=true where singleton;
update marketing_v2_private.upload_control set enabled=true where singleton;
update marketing_v2_private.consent_policy set enabled=true,version='qa-only',notice_sha256=repeat('a',64),ttl_seconds=60,retain_seconds=120;
create temp table before_off on commit preserve rows as select pg_temp.protected_snapshot() as data;
commit;
-- Operational rollback, not schema rollback. Explicitly commit OFF.
begin;
set local lock_timeout='2s';
set local statement_timeout='15s';
update marketing_v2_private.publication_control set enabled=false,emergency_off=true where singleton;
update marketing_v2_private.editor_control set enabled=false where singleton;
update marketing_v2_private.upload_control set enabled=false where singleton;
update marketing_v2_private.consent_policy set enabled=false;
commit;
do $$begin
 if (select enabled or not emergency_off from marketing_v2_private.publication_control where singleton) is distinct from false
 or (select enabled from marketing_v2_private.editor_control where singleton) is distinct from false
 or (select enabled from marketing_v2_private.upload_control where singleton) is distinct from false
 or exists(select 1 from marketing_v2_private.consent_policy where enabled)
 then raise exception 'Rollback not OFF';end if;
 if (select data from before_off) is distinct from pg_temp.protected_snapshot() then raise exception 'Protected data changed';end if;
end$$;
set role service_role;
do $$begin
 if public.marketing_read_page_snapshot('XY',21,'mobile',array['article_mid'],'qa-post','Noticias',null,null) is not null
 or public.marketing_read_asset_proof('XY',21,'mobile',array['article_mid'],'qa-post','Noticias',null,null,gen_random_uuid()) is not null
 or public.marketing_read_consent(gen_random_uuid(),gen_random_uuid(),'commercial_display') is not null
 then raise exception 'Read survived rollback';end if;
end$$;
reset role;
select 'PASS: migrated controls default OFF; committed operational rollback preserves marketing and consent rows and Storage metadata' as result;
