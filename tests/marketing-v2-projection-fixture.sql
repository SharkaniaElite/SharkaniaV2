-- TEST ONLY: disposable local owner inserts synthetic approved records.
insert into public.marketing_partners(id,slug,name,active,approved_destination_hosts) values
('00000000-0000-4000-8000-000000004001','qa-projection','Synthetic projection QA',true,array['partner.example']);
insert into public.marketing_campaigns(id,partner_id,slug,title,disclosure,source_url,destination_url,status,starts_at,ends_at,verified_at,review_due_at,min_age) values
('00000000-0000-4000-8000-000000004002','00000000-0000-4000-8000-000000004001','qa-projection','Synthetic QA campaign','Synthetic disclosure','https://source.example/terms','https://partner.example/details','approved',now()-interval '1 hour',now()+interval '1 hour',now()-interval '1 hour',now()+interval '30 minutes',21),
('00000000-0000-4000-8000-000000004003','00000000-0000-4000-8000-000000004001','qa-hidden','PRIVATE DRAFT MUST NOT LEAK',null,null,null,'draft',null,null,null,null,18);
insert into public.marketing_market_permissions(campaign_id,country_code,advertising,operator_eligible,evidence_url,legal_reviewed_at,legal_review_due_at)
values('00000000-0000-4000-8000-000000004002','XY','allowed',true,'https://legal.example/private-proof',now()-interval '1 hour',now()+interval '15 minutes');
insert into public.marketing_creatives(id,campaign_id,device,format,storage_path,width,height,alt,checksum,verified_mime,verified_bytes,verified_at,verified_by,registration_expected_revision,approved)
values('00000000-0000-4000-8000-000000004004','00000000-0000-4000-8000-000000004002','desktop','billboard','00000000-0000-4000-8000-000000004002/00000000-0000-4000-8000-000000004004.png',970,250,'Synthetic asset',:'sha','image/png',:'bytes'::integer,now(),'00000000-0000-4000-8000-000000004009',1,true);
update public.marketing_placements set enabled=true where key='article_mid';
insert into public.marketing_assignments(campaign_id,placement_key,enabled,content_id,category,priority)
values('00000000-0000-4000-8000-000000004002','article_mid',true,'qa-post','Noticias',1),
('00000000-0000-4000-8000-000000004003','article_mid',true,'qa-post','Noticias',999);
