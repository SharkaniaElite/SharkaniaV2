-- TEST ONLY: disposable local directory, no real promotions or markets.
insert into public.marketing_partners(id,slug,name,active,approved_destination_hosts)
values('00000000-0000-4000-8000-000000004010','qa-directory','Synthetic directory partner',true,array['partner.example']);
insert into public.marketing_campaigns(id,partner_id,slug,title,disclosure,source_url,destination_url,status,starts_at,ends_at,verified_at,review_due_at,min_age)
values('00000000-0000-4000-8000-000000004011','00000000-0000-4000-8000-000000004010','qa-directory','Synthetic directory campaign','Synthetic disclosure','https://source.example/terms','https://partner.example/details','approved',now()-interval '1 hour',now()+interval '1 hour',now()-interval '1 hour',now()+interval '30 minutes',21);
insert into public.marketing_market_permissions(campaign_id,country_code,advertising,operator_eligible,evidence_url,legal_reviewed_at,legal_review_due_at)
values('00000000-0000-4000-8000-000000004011','XY','allowed',true,'https://legal.example/private-proof',now()-interval '1 hour',now()+interval '15 minutes');
insert into public.marketing_creatives(id,campaign_id,device,format,storage_path,width,height,alt,checksum,verified_mime,verified_bytes,verified_at,verified_by,registration_expected_revision,approved)
select id::uuid,campaign::uuid,device,'card',campaign||'/'||id||'.png',720,405,'Synthetic directory card',:'sha','image/png',:'bytes'::integer,now(),'00000000-0000-4000-8000-000000004009',1,true
from (values
('00000000-0000-4000-8000-000000004012','00000000-0000-4000-8000-000000004002','desktop'),
('00000000-0000-4000-8000-000000004013','00000000-0000-4000-8000-000000004011','desktop'),
('00000000-0000-4000-8000-000000004014','00000000-0000-4000-8000-000000004002','mobile'),
('00000000-0000-4000-8000-000000004015','00000000-0000-4000-8000-000000004011','mobile')
) as f(id,campaign,device);
update public.marketing_placements set enabled=true where key='promotion_directory';
insert into public.marketing_assignments(campaign_id,placement_key,enabled,priority) values
('00000000-0000-4000-8000-000000004002','promotion_directory',true,2),
('00000000-0000-4000-8000-000000004011','promotion_directory',true,1);
