-- ISOLATED CANDIDATE ONLY; after schema and draft writer. No deployment or migration.
-- No direct client access, including super admins. Future trusted server must authenticate
-- the actor, decode/re-encode bounded image bytes, and register metadata transactionally.
begin;
do $$
begin
 if not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='storage' and c.relname='objects' and c.relrowsecurity)
 or not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='storage' and c.relname='buckets' and c.relrowsecurity)
 then raise exception 'Storage RLS required'; end if;
 if exists(select 1 from public.marketing_creatives) then
  raise exception 'Existing creative rows require explicit reconciliation';
 end if;
end $$;
-- Deliberately fail on a name collision, rather than silently adopting a public bucket.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('marketing-v2-drafts','marketing-v2-drafts',false,2097152,
 array['image/png','image/jpeg','image/webp']);
-- Restrictive policies override even broad permissive legacy policies.
-- Service role bypasses RLS: ONLY a trusted server may possess that key.
create policy marketing_v2_private_objects on storage.objects
 as restrictive for all to public
 using (bucket_id <> 'marketing-v2-drafts')
 with check (bucket_id <> 'marketing-v2-drafts');
create policy marketing_v2_private_bucket on storage.buckets
 as restrictive for all to public
 using (id <> 'marketing-v2-drafts')
 with check (id <> 'marketing-v2-drafts');

-- Evidence is written only by a future privileged, audited server operation.
-- The constraints are not proof that a file was decoded or uploaded.
alter table public.marketing_creatives
 add column verified_mime text not null,
 add column verified_bytes integer not null,
 add column verified_at timestamptz not null,
 add column verified_by uuid not null,
 alter column checksum set not null,
 add constraint marketing_creative_mime check(verified_mime in ('image/png','image/jpeg','image/webp')),
 add constraint marketing_creative_bytes check(verified_bytes between 1 and 2097152),
 add constraint marketing_creative_sha256 check(checksum ~ '^[0-9a-f]{64}$'),
 add constraint marketing_creative_alt check(length(btrim(alt)) between 1 and 300),
 add constraint marketing_creative_path check(storage_path = campaign_id::text || '/' || id::text ||
  case verified_mime when 'image/png' then '.png' when 'image/jpeg' then '.jpg' when 'image/webp' then '.webp' else '' end),
 add constraint marketing_creative_unique_path unique(storage_path);
-- Preserve the previous grant boundary. No registration RPC or public URL yet.
revoke insert,update,delete,truncate on public.marketing_creatives from public,anon,authenticated,service_role;
commit;
