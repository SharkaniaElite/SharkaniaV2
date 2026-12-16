-- Isolated local migration rehearsal ONLY. No writes or production execution.
\set ON_ERROR_STOP on
do $$
declare n integer; r text;
begin
 if (select enabled from marketing_v2_private.editor_control where singleton) is distinct from true
 or (select enabled from marketing_v2_private.upload_control where singleton) is distinct from true
 or (select enabled or not emergency_off from marketing_v2_private.publication_control where singleton) is distinct from false
 or exists(select 1 from marketing_v2_private.consent_policy where enabled)
 or exists(select 1 from public.marketing_assignments where enabled)
 then raise exception 'UX06B changed admission controls'; end if;
 select count(*) into n from information_schema.columns where table_schema='public' and table_name='marketing_creatives' and column_name in ('editorial_title','editorial_description','editorial_source_url','editorial_destination_url','editorial_verified_on','editorial_review_by','editorial_custom_text','editorial_custom_code') and is_nullable='YES';
 if n<>8 then raise exception 'Expected eight nullable editorial fields';end if;
 if exists(select 1 from marketing_v2_private.article_editorial_rules) then raise exception 'Unexpected seeded rule';end if;
 if not (select relrowsecurity from pg_class where oid='marketing_v2_private.article_editorial_rules'::regclass) then raise exception 'RLS missing';end if;
 foreach r in array array['anon','authenticated','service_role'] loop
  if has_table_privilege(r,'marketing_v2_private.article_editorial_rules','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then raise exception 'Unexpected direct rule access';end if;
 end loop;
 foreach r in array array['marketing_save_piece_editorial(uuid,integer,uuid,jsonb)','marketing_save_article_editorial_rule(uuid,integer,uuid)','marketing_read_article_editorial_preview(uuid,text)','marketing_save_article_proposal(uuid,integer,uuid,text,integer,uuid,uuid,boolean)'] loop
  if has_function_privilege('anon','public.'||r,'EXECUTE') or has_function_privilege('service_role','public.'||r,'EXECUTE') or not has_function_privilege('authenticated','public.'||r,'EXECUTE')
  or (select prosecdef from pg_proc where oid=to_regprocedure('public.'||r)) is distinct from false then raise exception 'Unexpected editorial RPC ACL or security mode';end if;
 end loop;
 if (select public from storage.buckets where id='marketing-v2-drafts') is distinct from false then raise exception 'Storage no longer private';end if;
end $$;
select 'PASS: UX06B additive schema, existing private gates, publication/consent OFF, nullable fields and RPC ACL preserved' as result;
