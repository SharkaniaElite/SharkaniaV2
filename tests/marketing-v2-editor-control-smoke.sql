-- Execute only after previous isolated QA and editor-control candidate.
\set ON_ERROR_STOP on
select set_config('qa.editor.actor',(select id::text from public.profiles where role='super_admin' order by id limit 1),false);
do $$begin
 if current_setting('qa.editor.actor')='' then raise exception 'Missing synthetic admin';end if;
 if (select enabled from marketing_v2_private.editor_control where singleton) is distinct from false then raise exception 'Default not OFF';end if;
 if has_table_privilege('authenticated','marketing_v2_private.editor_control','UPDATE') or has_table_privilege('service_role','marketing_v2_private.editor_control','UPDATE') or has_function_privilege('authenticated','marketing_v2_private.require_editor_enabled()','EXECUTE') then raise exception 'Gate bypass';end if;
end$$;
select set_config('request.jwt.claim.sub',current_setting('qa.editor.actor'),false);
set role authenticated;
do $$begin
 if not public.is_super_admin() then raise exception 'Expected synthetic admin';end if;
 begin perform public.marketing_save_draft(null,null,'{}');raise exception 'Simple bypass';exception when insufficient_privilege then null;end;
 begin perform public.marketing_save_advanced_draft(null,null,'{}');raise exception 'Advanced bypass';exception when insufficient_privilege then null;end;
 begin perform public.marketing_stop_draft(null,null,'paused','test');raise exception 'Stop bypass';exception when insufficient_privilege then null;end;
 begin perform marketing_v2_private.save_advanced_draft(null,null,'{}');raise exception 'Private bypass';exception when insufficient_privilege then null;end;
end$$;
reset role;
update marketing_v2_private.editor_control set enabled=true where singleton;
set role authenticated;
do $$declare p jsonb:='{"title":"Phase6 synthetic","partner":"wptglobal","summary":"Synthetic only","sourceUrl":"","destinationUrl":"","startsAt":"","endsAt":"","reviewDueAt":"","placements":["article_end"]}';r jsonb;cid uuid;
begin
 r:=public.marketing_save_advanced_draft(null,null,p);cid:=(r->>'id')::uuid;
 if (r->>'revision')::int<>1 then raise exception 'Create failed';end if;
 r:=public.marketing_save_advanced_draft(cid,1,p);
 if (r->>'revision')::int<>2 then raise exception 'Update failed';end if;
 begin perform public.marketing_save_advanced_draft(cid,1,p);raise exception 'Conflict bypass';exception when serialization_failure then null;end;
 r:=public.marketing_stop_draft(cid,2,'paused','Synthetic stop');
 if r->>'status'<>'paused' then raise exception 'Pause failed';end if;
 if exists(select 1 from public.marketing_assignments where campaign_id=cid and enabled) then raise exception 'Assignment enabled';end if;
 if exists(select 1 from public.marketing_market_permissions where campaign_id=cid) then raise exception 'Permission created';end if;
 perform set_config('qa.editor.campaign',cid::text,false);
end$$;
reset role;
update marketing_v2_private.editor_control set enabled=false where singleton;
set role authenticated;
do $$begin
 begin perform public.marketing_stop_draft(current_setting('qa.editor.campaign')::uuid,3,'archived','Synthetic stop');raise exception 'OFF transition bypass';exception when insufficient_privilege then null;end;
 if (select revision from public.marketing_campaigns where id=current_setting('qa.editor.campaign')::uuid)<>3 then raise exception 'OFF write changed revision';end if;
end$$;
reset role;
select 'PASS: phase 6 editor DB gate OFF/direct RPC denial, revision, pause and OFF again' as result;
