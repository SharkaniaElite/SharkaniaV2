-- REVIEW CANDIDATE ONLY. Not a migration and not applied anywhere.
-- Requires isolated Supabase environment, role/advisor/rollback tests, approved migration.
begin;
create table public.marketing_partners (
 id uuid primary key default gen_random_uuid(), slug text not null unique, name text not null,
 logo_asset text, official_url text, default_disclosure text, active boolean not null default false,
 approved_destination_hosts text[] not null default '{}', revision integer not null default 1 check (revision>0),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.marketing_campaigns (
 id uuid primary key default gen_random_uuid(), partner_id uuid not null references public.marketing_partners(id),
 slug text not null, title text not null, summary text, category text,
 status text not null default 'draft' check(status in ('draft','approved','paused','archived')),
 starts_at timestamptz, ends_at timestamptz, documented_indefinite boolean not null default false,
 verified_at timestamptz, review_due_at timestamptz, source_url text, destination_url text,
 promo_code text, disclosure text, min_age integer not null default 18 check(min_age>=18),
 revision integer not null default 1 check(revision>0), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(partner_id,slug), check(ends_at is null or starts_at is null or ends_at>starts_at),
 check(review_due_at is null or verified_at is null or review_due_at>verified_at),
 check(status<>'approved' or (starts_at is not null and (ends_at is not null or documented_indefinite)
   and verified_at is not null and review_due_at is not null and source_url is not null
   and destination_url is not null and nullif(btrim(disclosure),'') is not null))
);
create table public.marketing_market_permissions (
 campaign_id uuid not null references public.marketing_campaigns(id), country_code text not null check(country_code ~ '^[A-Z]{2}$'),
 advertising text not null default 'pending' check(advertising in ('pending','allowed','denied')),
 operator_eligible boolean not null default false, evidence_url text, legal_reviewed_at timestamptz, legal_review_due_at timestamptz,
 revision integer not null default 1 check(revision>0), primary key(campaign_id,country_code),
 check(advertising<>'allowed' or (operator_eligible and evidence_url is not null and legal_reviewed_at is not null
   and legal_review_due_at is not null and legal_review_due_at>legal_reviewed_at))
);
create table public.marketing_creatives (
 id uuid primary key default gen_random_uuid(), campaign_id uuid not null references public.marketing_campaigns(id),
 device text not null check(device in ('desktop','mobile')), format text not null check(format in ('billboard','compact','rectangle','card')),
 storage_path text not null, width integer not null check(width>0), height integer not null check(height>0),
 alt text not null, checksum text, approved boolean not null default false, revision integer not null default 1 check(revision>0),
 unique(id,campaign_id),
 check((format='billboard' and ((device='desktop' and width=970 and height=250) or (device='mobile' and width=640 and height=200)))
 or (format='compact' and ((device='desktop' and width=728 and height=90) or (device='mobile' and width=320 and height=100)))
 or (format='rectangle' and width=300 and height=250) or (format='card' and width=720 and height=405))
);
create table public.marketing_placements (
 key text primary key, name text not null, family text not null, format text not null check(format in ('billboard','compact','rectangle','card')),
 desktop_only boolean not null default false, enabled boolean not null default false, page_limit integer not null check(page_limit between 1 and 2),
 revision integer not null default 1 check(revision>0)
);
create table public.marketing_assignments (
 id uuid primary key default gen_random_uuid(), campaign_id uuid not null references public.marketing_campaigns(id),
 placement_key text not null references public.marketing_placements(key), enabled boolean not null default false,
 priority integer not null default 0, content_id text, category text, starts_at timestamptz, ends_at timestamptz,
 creative_id uuid, revision integer not null default 1 check(revision>0),
 foreign key(creative_id,campaign_id) references public.marketing_creatives(id,campaign_id),
 check(ends_at is null or starts_at is null or ends_at>starts_at),
 unique nulls not distinct(campaign_id,placement_key,content_id,category)
);
create table public.marketing_change_log (
 id uuid primary key default gen_random_uuid(), actor_id uuid not null, changed_at timestamptz not null default now(),
 entity text not null, entity_id text not null, action text not null, previous_revision integer, next_revision integer,
 reason text not null
);
-- No browser writes or public reads, even if default grants exist.
-- Future transactional service must validate super-admin JWT, revision, legal evidence and append audit atomically.
do $$
declare t text;
begin
 foreach t in array array['marketing_partners','marketing_campaigns','marketing_market_permissions',
   'marketing_creatives','marketing_placements','marketing_assignments','marketing_change_log']
 loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on table public.%I from public, anon, authenticated, service_role',t);
  execute format('grant select on table public.%I to authenticated',t);
  execute format('create policy marketing_admin_read on public.%I for select to authenticated using ((select public.is_super_admin()))',t);
 end loop;
end $$;
-- No service-role write grants until the transactional writer and audit contract are implemented/tested.
commit;
