-- Synthetic legacy sources for browser QA only. Never production.
create table public.site_settings(key text primary key,value jsonb not null);
create table public.blog_posts(id uuid primary key default gen_random_uuid(),slug text not null,title text not null,excerpt text,category text not null,published boolean not null,published_at timestamptz,tags text[],image_thumbnail text,image_hero text,custom_banner_mid_src text,custom_banner_mid_href text,custom_banner_final_src text,custom_banner_final_href text,body jsonb);
alter table public.site_settings enable row level security;
alter table public.blog_posts enable row level security;
revoke all on public.site_settings,public.blog_posts from public,anon,authenticated,service_role;
grant select on public.site_settings,public.blog_posts to authenticated;
create policy qa_admin_settings_read on public.site_settings for select to authenticated using((select public.is_super_admin()));
create policy qa_admin_posts_read on public.blog_posts for select to authenticated using((select public.is_super_admin()));
insert into public.site_settings(key,value) values('banners','{"bonusCode":"","floatingCta":{"active":false},"slots":{"mid":{"enabled":true,"desktop":{"src":"https://example.test/fixture.png","href":"https://example.test/fixture","width":970,"height":250,"label":"Synthetic legacy","partner_id":"wptglobal","verified_on":"2026-11-01","review_by":"2026-12-01"}}}}');
insert into public.blog_posts(slug,title,category,published,tags,custom_banner_mid_src,custom_banner_mid_href,body) values
('qa-promo','Synthetic promotion','Promociones',true,array['partner:wptglobal','verified-on:2026-11-01','review-by:2026-12-01'],'https://example.test/fixture.png','https://example.test/fixture','[]'),
('bases-oficiales-liga-sharkania-noviembre-2026','Synthetic exclusive article','Noticias',true,null,null,null,'[]');
notify pgrst,'reload schema';
