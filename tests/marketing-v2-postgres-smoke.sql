-- Runs AFTER fixture, schema candidate and writer candidate in a disposable PostgreSQL 17 instance.
\set ON_ERROR_STOP on
do $$
begin
 if (select count(*) from public.marketing_partners where active)<>0 or
    (select count(*) from public.marketing_placements where enabled)<>0 then raise exception 'Unsafe seed'; end if;
 if has_function_privilege('anon','public.marketing_save_draft(uuid,integer,jsonb)','EXECUTE') then raise exception 'Anon RPC grant';end if;
 if has_table_privilege('authenticated','public.marketing_campaigns','INSERT') or
    has_table_privilege('authenticated','public.marketing_change_log','UPDATE') then raise exception 'Direct write grant';end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',false);
do $$
begin
 if (select count(*) from public.marketing_partners)<>0 then raise exception 'Nonadmin read'; end if;
 begin
  perform public.marketing_save_draft(null,null,'{}'::jsonb);
  raise exception 'Nonadmin write';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',false);
do $$
declare
 p jsonb := '{"title":"Synthetic draft","partner":"wptglobal","summary":"Test only","sourceUrl":"","destinationUrl":"","startsAt":"","endsAt":"","reviewDueAt":"","placements":["article_mid","article_end"]}';
 r jsonb; v_id uuid;
begin
 r:=public.marketing_save_draft(null,null,p);
 v_id:=(r->>'id')::uuid;
 if (r->>'revision')::int<>1 then raise exception 'Create revision'; end if;
 if (select status from public.marketing_campaigns where id=v_id)<>'draft' then raise exception 'Not draft'; end if;
 if (select count(*) from public.marketing_assignments where campaign_id=v_id and not enabled)<>2 then raise exception 'Assignments';end if;
 if (select count(*) from public.marketing_market_permissions where campaign_id=v_id)<>0 then raise exception 'Permission leak';end if;
 r:=public.marketing_save_draft(v_id,1,jsonb_set(p,'{placements}','["article_end"]'));
 if (r->>'revision')::int<>2 or (select count(*) from public.marketing_assignments where campaign_id=v_id)<>1 then raise exception 'Update';end if;
 begin
  perform public.marketing_save_draft(v_id,1,p);
  raise exception 'Stale update allowed';
 exception when serialization_failure then null; end;
 begin
  perform public.marketing_save_draft(v_id,2,p||'{"status":"approved"}'::jsonb);
  raise exception 'Approval field allowed';
 exception when invalid_parameter_value then null;end;
 begin
  perform public.marketing_save_draft(v_id,2,jsonb_set(p,'{placements}','["unknown"]'));
  raise exception 'Unknown placement allowed';
 exception when invalid_parameter_value then null;end;
 begin
  update public.marketing_campaigns set status='approved' where id=v_id;
  raise exception 'Direct update allowed';
 exception when insufficient_privilege then null;end;
 if (select count(*) from public.marketing_change_log where entity_id=v_id::text)<>2 then raise exception 'Audit or rollback';end if;
 if (select revision from public.marketing_campaigns where id=v_id)<>2 then raise exception 'Failed write mutated revision';end if;
end $$;
reset role;
select 'marketing draft isolation tests passed' as result;
