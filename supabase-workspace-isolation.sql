-- =============================================================================
-- GrowthPilot AI — Strict Per-User Workspace Isolation Migration
-- Safe to run multiple times (idempotent) in Supabase SQL Editor.
-- =============================================================================

-- 1. Articles (SEO Content Generation)
create table if not exists public.articles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  keyword text,
  mode text,
  mode_name text,
  language text,
  seo_title text not null,
  meta_description text,
  slug text,
  article_html text not null,
  word_count integer default 0,
  keyword_density_percent numeric default 0,
  og_tags jsonb default '{}'::jsonb,
  schema jsonb default '{}'::jsonb,
  table_of_contents jsonb default '[]'::jsonb,
  lsi_keywords jsonb default '[]'::jsonb,
  images jsonb default '[]'::jsonb,
  internal_link_placeholders jsonb default '[]'::jsonb,
  external_link_placeholders jsonb default '[]'::jsonb,
  seo_audit jsonb default '{}'::jsonb,
  mode_audit jsonb,
  generation_settings jsonb,
  status text default 'draft',
  created_at timestamptz not null default now()
);

alter table public.articles add column if not exists user_id uuid references auth.users(id) on delete cascade;
create index if not exists articles_user_created_idx on public.articles (user_id, created_at desc);
alter table public.articles enable row level security;

drop policy if exists "Users can manage their own articles" on public.articles;
create policy "Users can manage their own articles"
  on public.articles for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 2. Keyword Research Reports
create table if not exists public.keyword_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  topic text not null,
  language text,
  report jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.keyword_reports add column if not exists user_id uuid references auth.users(id) on delete cascade;
create index if not exists keyword_reports_user_created_idx on public.keyword_reports (user_id, created_at desc);
alter table public.keyword_reports enable row level security;

drop policy if exists "Users can manage their own keyword reports" on public.keyword_reports;
create policy "Users can manage their own keyword reports"
  on public.keyword_reports for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 3. Trend Bookmarks (Composite uniqueness per user + link, not global link)
create table if not exists public.trend_bookmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  title text not null,
  proposed_title text,
  link text not null,
  source_name text,
  source_category text,
  topic text,
  language text,
  score numeric default 0,
  opportunity_type text,
  target_keyword text,
  reason text,
  trend_payload jsonb default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.trend_bookmarks add column if not exists user_id uuid references auth.users(id) on delete cascade;
-- Drop old global unique constraint on link if it existed
alter table public.trend_bookmarks drop constraint if exists trend_bookmarks_link_key;
create unique index if not exists trend_bookmarks_user_link_idx on public.trend_bookmarks (user_id, link);
alter table public.trend_bookmarks enable row level security;

drop policy if exists "Users can manage their own trend bookmarks" on public.trend_bookmarks;
create policy "Users can manage their own trend bookmarks"
  on public.trend_bookmarks for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 4. Generic Per-User Workspace Store (Calendar, WP Config, Social, GP2, Execution Settings)
create table if not exists public.user_workspace_data (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_key text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  unique (user_id, workspace_key)
);

create index if not exists user_workspace_data_user_key_idx on public.user_workspace_data (user_id, workspace_key);
alter table public.user_workspace_data enable row level security;

drop policy if exists "Users can manage their own workspace data" on public.user_workspace_data;
create policy "Users can manage their own workspace data"
  on public.user_workspace_data for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
