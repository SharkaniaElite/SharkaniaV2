-- SYNTHETIC storage metadata tables. NOT the real Storage API and NEVER run on production.
create schema storage;
create table storage.buckets(id text primary key,name text not null,public boolean not null default false,
 file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text not null references storage.buckets(id),
 name text not null, unique(bucket_id,name));
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;
grant usage on schema storage to anon,authenticated,service_role;
grant select,insert,update,delete on storage.buckets,storage.objects to anon,authenticated,service_role;
-- Intentionally broad legacy policy to test that the new restrictive boundary wins.
create policy synthetic_legacy_bucket on storage.buckets for all to public using(true) with check(true);
create policy synthetic_legacy_object on storage.objects for all to public using(true) with check(true);
insert into storage.buckets(id,name,public) values('legacy-test','legacy-test',true);
