-- Synthetic mobile creativity for page renderer CI, no production.
insert into public.marketing_creatives(id,campaign_id,device,format,storage_path,width,height,alt,checksum,verified_mime,verified_bytes,verified_at,verified_by,registration_expected_revision,approved)
values('00000000-0000-4000-8000-000000004005','00000000-0000-4000-8000-000000004002','mobile','billboard','00000000-0000-4000-8000-000000004002/00000000-0000-4000-8000-000000004005.png',640,200,'Synthetic mobile asset',:'sha','image/png',:'bytes'::integer,now(),'00000000-0000-4000-8000-000000004009',1,true);
