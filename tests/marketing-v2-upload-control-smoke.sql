-- Synthetic only, after all nine candidates. All changes in this smoke test roll back.
\set ON_ERROR_STOP on
begin;
select set_config('qa.upload.actor',(select id::text from public.profiles where role='super_admin' order by id limit 1),true);
select set_config('qa.upload.player',(select id::text from public.profiles where role<>'super_admin' order by id limit 1),true);
do $$begin
 if nullif(current_setting('qa.upload.actor'),'') is null or nullif(current_setting('qa.upload.player'),'') is null then raise exception 'Missing QA actors';end if;
 if (select enabled from marketing_v2_private.upload_control where singleton) is distinct from false then raise exception 'Upload default not OFF';end if;
 if has_table_privilege('service_role','marketing_v2_private.upload_control','UPDATE')
 or has_table_privilege('authenticated','marketing_v2_private.upload_actor_rate','SELECT')
 or has_function_privilege('authenticated','public.marketing_admit_upload(uuid)','EXECUTE')
 or has_function_privilege('anon','public.marketing_admit_upload(uuid)','EXECUTE')
 or has_function_privilege('service_role','marketing_v2_private.require_upload_enabled()','EXECUTE')
 then raise exception 'Upload gate privilege leak';end if;
end$$;
update marketing_v2_private.editor_control set enabled=true where singleton;
set local role service_role;
do $$begin
 begin perform public.marketing_admit_upload(current_setting('qa.upload.actor')::uuid);raise exception 'Admission bypass';exception when insufficient_privilege then null;end;
 begin perform public.marketing_register_creative(current_setting('qa.upload.actor')::uuid,gen_random_uuid(),gen_random_uuid(),1,'desktop','billboard',970,250,'QA','image/png',100,repeat('a',64));raise exception 'Register bypass';exception when insufficient_privilege then if sqlerrm<>'Marketing upload disabled' then raise;end if;end;
end$$;
reset role;
update marketing_v2_private.upload_control set enabled=true where singleton;
update marketing_v2_private.editor_control set enabled=false where singleton;
set local role service_role;
do $$begin
 begin perform public.marketing_admit_upload(current_setting('qa.upload.actor')::uuid);raise exception 'Editor OFF bypass';exception when insufficient_privilege then null;end;
end$$;
reset role;
update marketing_v2_private.editor_control set enabled=true where singleton;
set local role service_role;
do $$begin
 begin perform public.marketing_admit_upload(current_setting('qa.upload.player')::uuid);raise exception 'Player admitted';exception when insufficient_privilege then null;end;
 for i in 1..6 loop
  if public.marketing_admit_upload(current_setting('qa.upload.actor')::uuid) is distinct from true then raise exception 'Admission failed';end if;
 end loop;
 begin perform public.marketing_admit_upload(current_setting('qa.upload.actor')::uuid);raise exception 'Actor rate bypass';exception when program_limit_exceeded then null;end;
 begin perform public.marketing_register_creative(current_setting('qa.upload.actor')::uuid,gen_random_uuid(),gen_random_uuid(),1,'desktop','billboard',970,250,'QA','image/jpeg',100,repeat('a',64));raise exception 'Non-PNG registration bypass';exception when invalid_parameter_value then null;end;
end$$;
reset role;
do $$begin
 if (select attempts from marketing_v2_private.upload_control where singleton)<>6 then raise exception 'Rejected admission charged global counter';end if;
end$$;
-- Isolate the global limit from the per-actor limit.
update marketing_v2_private.upload_actor_rate set attempts=1 where actor=current_setting('qa.upload.actor')::uuid;
update marketing_v2_private.upload_control set attempts=30 where singleton;
set local role service_role;
do $$begin
 begin perform public.marketing_admit_upload(current_setting('qa.upload.actor')::uuid);raise exception 'Global rate bypass';exception when program_limit_exceeded then null;end;
end$$;
reset role;
rollback;
select 'PASS: phase 6D separate upload gate, service-only admission, role, rates, PNG-only registration and rollback' as result;
