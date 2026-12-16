-- Isolated PG only: verifies SQL constraints and policy composition, NOT real Storage API/JWT.
\set ON_ERROR_STOP on
do $$
begin
 if not exists(select 1 from storage.buckets where id='marketing-v2-drafts' and not public
   and file_size_limit=2097152 and allowed_mime_types=array['image/png','image/jpeg','image/webp'])
 then raise exception 'Unsafe bucket definition'; end if;
 if has_table_privilege('authenticated','public.marketing_creatives','INSERT')
 or has_table_privilege('anon','public.marketing_creatives','SELECT')
 or has_table_privilege('service_role','public.marketing_creatives','INSERT')
 then raise exception 'Unexpected creative grant'; end if;
end $$;
-- Synthetic objects only, inserted directly into fixture tables; real objects must use Storage API.
set role service_role;
insert into storage.objects(bucket_id,name) values('marketing-v2-drafts','synthetic-private.png'),('legacy-test','synthetic-public.png');
reset role;
set role anon;
do $$
begin
 if exists(select 1 from storage.objects where bucket_id='marketing-v2-drafts') or
    exists(select 1 from storage.buckets where id='marketing-v2-drafts') then raise exception 'Anon read leak';end if;
 if not exists(select 1 from storage.objects where bucket_id='legacy-test') then raise exception 'Legacy read blocked';end if;
 begin
  insert into storage.objects(bucket_id,name) values('marketing-v2-drafts','bad.png');
  raise exception 'Anon write allowed';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',false);
do $$
declare n integer;
begin
 if exists(select 1 from storage.objects where bucket_id='marketing-v2-drafts') then raise exception 'Admin direct read leak';end if;
 update storage.buckets set public=true where id='marketing-v2-drafts';
 get diagnostics n=row_count; if n<>0 then raise exception 'Admin bucket update';end if;
 delete from storage.objects where bucket_id='marketing-v2-drafts';
 get diagnostics n=row_count; if n<>0 then raise exception 'Admin object delete';end if;
 begin
  update storage.objects set bucket_id='marketing-v2-drafts' where bucket_id='legacy-test';
  raise exception 'Cross-bucket move allowed';
 exception when insufficient_privilege then null;end;
 begin
  insert into storage.objects(bucket_id,name) values('marketing-v2-drafts','bad.png');
  raise exception 'Admin direct upload allowed';
 exception when insufficient_privilege then null;end;
 if not exists(select 1 from storage.objects where bucket_id='legacy-test') then raise exception 'Legacy changed';end if;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',false);
do $$
begin
 if exists(select 1 from storage.objects where bucket_id='marketing-v2-drafts') then raise exception 'Nonadmin read leak';end if;
 begin
  insert into storage.objects(bucket_id,name) values('marketing-v2-drafts','bad.png');
  raise exception 'Nonadmin upload';
 exception when insufficient_privilege then null;end;
end $$;
reset role;
do $$
declare c uuid; v uuid:=gen_random_uuid(); a uuid:='10000000-0000-0000-0000-000000000001'; path text;
begin
 select id into c from public.marketing_campaigns limit 1;
 if c is null then raise exception 'Missing synthetic campaign'; end if;
 path:=c::text||'/'||v::text||'.png';
 insert into public.marketing_creatives(id,campaign_id,device,format,storage_path,width,height,alt,checksum,verified_mime,verified_bytes,verified_at,verified_by)
 values(v,c,'desktop','billboard',path,970,250,'Synthetic creative',repeat('a',64),'image/png',100,now(),a);
 begin
  update public.marketing_creatives set storage_path='../other.png' where id=v;
  raise exception 'Invalid path allowed';
 exception when check_violation then null;end;
 begin
  update public.marketing_creatives set verified_mime='image/svg+xml' where id=v;
  raise exception 'SVG allowed';
 exception when check_violation then null;end;
 begin
  update public.marketing_creatives set verified_bytes=2097153 where id=v;
  raise exception 'Oversize allowed';
 exception when check_violation then null;end;
 begin
  update public.marketing_creatives set checksum='not-a-hash' where id=v;
  raise exception 'Invalid checksum allowed';
 exception when check_violation then null;end;
 begin
  update public.marketing_creatives set width=969 where id=v;
  raise exception 'Wrong dimensions allowed';
 exception when check_violation then null;end;
 if (select approved from public.marketing_creatives where id=v) then raise exception 'Approval leak';end if;
end $$;
select 'marketing private storage SQL tests passed' as result;
