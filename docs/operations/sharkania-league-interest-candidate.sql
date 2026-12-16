-- CANDIDATE ONLY. Do not apply in production without separate owner GO.
begin;
create table public.sharkania_league_interest (
  id uuid primary key default gen_random_uuid(),
  season text not null check (season = '2027-01'),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  nickname text check (nickname is null or (char_length(nickname) between 1 and 40 and nickname !~ '[[:cntrl:]]')),
  consent_version text not null check (consent_version = 'jan-2027-reminder-v1'),
  created_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending','confirmed')),
  unique (season, phone)
);
create index sharkania_league_interest_season_status_idx on public.sharkania_league_interest(season, status);
alter table public.sharkania_league_interest enable row level security;
revoke all on public.sharkania_league_interest from public, anon, authenticated, service_role;
grant select, delete on public.sharkania_league_interest to authenticated;
grant update (status) on public.sharkania_league_interest to authenticated;
grant select, insert on public.sharkania_league_interest to service_role;
create policy interest_admin_read on public.sharkania_league_interest for select to authenticated
  using ((select public.is_super_admin()));
create policy interest_admin_review on public.sharkania_league_interest for update to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));
create policy interest_admin_delete on public.sharkania_league_interest for delete to authenticated
  using ((select public.is_super_admin()));
commit;
-- Rollback after disabling endpoint and frontend: revoke service_role grants,
-- preserve opted-in records privately until approved retention/deletion review;
-- only DROP TABLE after explicit approval and if no records need preservation.
