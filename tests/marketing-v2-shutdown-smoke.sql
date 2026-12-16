-- Synthetic coordinated shutdown rehearsal only.
-- Run in the unlinked disposable CI database after the existing real-service fixtures.
-- No production migration, operator script, concurrency proof or cloud deployment.
\set ON_ERROR_STOP on
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';

do $$begin
 if (select enabled or not emergency_off from marketing_v2_private.publication_control where singleton) is distinct from false
 or (select enabled from marketing_v2_private.editor_control where singleton) is distinct from false
 or (select enabled from marketing_v2_private.upload_control where singleton) is distinct from false
 then raise exception 'Expected all three gates OFF before rehearsal';end if;
 if not exists(select 1 from public.marketing_campaigns where id='00000000-0000-4000-8000-000000004002' and slug='qa-projection')
 or not exists(select 1 from public.marketing_creatives where id='00000000-0000-4000-8000-000000004005')
 or not exists(select 1 from storage.objects where bucket_id='marketing-v2-drafts' and name='00000000-0000-4000-8000-000000004002/00000000-0000-4000-8000-000000004005.png')
 then raise exception 'Missing synthetic QA projection fixture';end if;
end$$;

select set_config('qa.shutdown.actor',(select id::text from public.profiles where role='super_admin' order by id limit 1),true);
do $$begin
 if nullif(current_setting('qa.shutdown.actor'),'') is null then raise exception 'Missing synthetic admin';end if;
end$$;

-- Establish a positive baseline within this transaction, never outside it.
update marketing_v2_private.publication_control set enabled=true,emergency_off=false where singleton;
update marketing_v2_private.editor_control set enabled=true where singleton;
update marketing_v2_private.upload_control set enabled=true where singleton;
set local role service_role;
do $$begin
 if public.marketing_read_page_snapshot('XY',21,'mobile',array['article_mid'],'qa-post','Noticias',null,null) is null
 or public.marketing_read_asset_proof('XY',21,'mobile',array['article_mid'],'qa-post','Noticias',null,null,'00000000-0000-4000-8000-000000004005') is null
 then raise exception 'Positive publication and asset baseline required';end if;
 if public.marketing_admit_upload(current_setting('qa.shutdown.actor')::uuid) is distinct from true
 then raise exception 'Positive upload admission baseline required';end if;
end$$;
reset role;

-- Exact row snapshots of synthetic marketing data, private object metadata, and counters.
-- Do not return row contents to CI logs.
create function pg_temp.marketing_shutdown_snapshot() returns jsonb language sql stable as $$
 select jsonb_build_object(
 'partners',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from public.marketing_partners t),
 'campaigns',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from public.marketing_campaigns t),
 'permissions',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from public.marketing_market_permissions t),
 'creatives',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from public.marketing_creatives t),
 'placements',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from public.marketing_placements t),
 'assignments',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from public.marketing_assignments t),
 'changes',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from public.marketing_change_log t),
 'bucket',(select to_jsonb(t) from storage.buckets t where id='marketing-v2-drafts'),
 'objects',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from storage.objects t where bucket_id='marketing-v2-drafts'),
 'actor_rates',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from marketing_v2_private.upload_actor_rate t),
 'global_counter',(select jsonb_build_object('window_start',window_start,'attempts',attempts) from marketing_v2_private.upload_control where singleton)
 );
$$;
create temporary table shutdown_before on commit drop as select pg_temp.marketing_shutdown_snapshot() as data;

-- Publication kill first; then editor and upload in their existing lock order.
-- This is single-session synthetic QA, NOT a production operator procedure.
update marketing_v2_private.publication_control set enabled=false,emergency_off=true where singleton;
update marketing_v2_private.editor_control set enabled=false where singleton;
update marketing_v2_private.upload_control set enabled=false where singleton;

set local role service_role;
do $$begin
 if public.marketing_read_page_snapshot('XY',21,'mobile',array['article_mid'],'qa-post','Noticias',null,null) is not null
 or public.marketing_read_asset_proof('XY',21,'mobile',array['article_mid'],'qa-post','Noticias',null,null,'00000000-0000-4000-8000-000000004005') is not null
 then raise exception 'Publication or private proof survived shutdown';end if;
 begin perform public.marketing_admit_upload(current_setting('qa.shutdown.actor')::uuid);
  raise exception 'Admission survived shutdown';
 exception when insufficient_privilege then
  if sqlerrm<>'Marketing editor disabled' then raise;end if;
 end;
 begin perform public.marketing_register_creative(current_setting('qa.shutdown.actor')::uuid,gen_random_uuid(),gen_random_uuid(),1,'desktop','billboard',970,250,'QA','image/png',100,repeat('a',64));
  raise exception 'Registration survived shutdown';
 exception when insufficient_privilege then
  if sqlerrm<>'Marketing editor disabled' then raise;end if;
 end;
end$$;
reset role;

select set_config('request.jwt.claim.sub',current_setting('qa.shutdown.actor'),true);
set local role authenticated;
do $$begin
 if not public.is_super_admin() then raise exception 'Expected actual synthetic superadmin';end if;
 begin perform public.marketing_save_draft(null,null,'{}');raise exception 'Simple write survived shutdown';
 exception when insufficient_privilege then if sqlerrm<>'Marketing editor disabled' then raise;end if;end;
 begin perform public.marketing_save_advanced_draft(null,null,'{}');raise exception 'Advanced write survived shutdown';
 exception when insufficient_privilege then if sqlerrm<>'Marketing editor disabled' then raise;end if;end;
 begin perform public.marketing_stop_draft(null,null,'paused','QA');raise exception 'Stop write survived shutdown';
 exception when insufficient_privilege then if sqlerrm<>'Marketing editor disabled' then raise;end if;end;
end$$;
reset role;
do $$begin
 if (select enabled or not emergency_off from marketing_v2_private.publication_control where singleton) is distinct from false
 or (select enabled from marketing_v2_private.editor_control where singleton) is distinct from false
 or (select enabled from marketing_v2_private.upload_control where singleton) is distinct from false
 then raise exception 'Shutdown did not leave all gates OFF';end if;
 if (select data from shutdown_before) is distinct from pg_temp.marketing_shutdown_snapshot()
 then raise exception 'Shutdown or rejected operations modified protected rows';end if;
end$$;
rollback;
do $$begin
 if (select enabled or not emergency_off from marketing_v2_private.publication_control where singleton) is distinct from false
 or (select enabled from marketing_v2_private.editor_control where singleton) is distinct from false
 or (select enabled from marketing_v2_private.upload_control where singleton) is distinct from false
 then raise exception 'Rehearsal rollback did not restore initial OFF state';end if;
end$$;
select 'PASS: coordinated synthetic SQL shutdown denies fresh projection, proof, editor and upload; marketing rows, private object metadata and counters preserved' as result;
