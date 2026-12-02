-- ============================================================================
-- GachaLab (1 in 100 Billion) - Optional Supabase Schema Migration
-- Compatible with PostgreSQL 15+ / Supabase Cloud & Self-Hosted
--
-- Security guarantees:
--   * RLS enabled on every table in public
--   * Explicit least-privilege GRANTs (including column-level UPDATE on profiles)
--   * Uses TO anon / TO authenticated + (select auth.uid()) (never deprecated auth.role())
--   * Never trusts user_metadata for authorization (admin role lives in app_metadata)
--   * View uses WITH (security_invoker = true) so RLS is always enforced
--   * SECURITY DEFINER triggers live in non-exposed `private` schema with search_path = ''
-- ============================================================================

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema public to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 1. Helper functions in private schema
-- ----------------------------------------------------------------------------

create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke execute on function private.set_updated_at() from public, anon, authenticated;

create or replace function private.compute_composite_score(
  p_level integer,
  p_total_cards integer,
  p_historical_unique integer,
  p_ur_count integer,
  p_ssr_count integer,
  p_sr_count integer,
  p_lit_regions smallint,
  p_nations_count integer,
  p_top_card_score integer
)
returns integer
language sql
immutable
set search_path = ''
as $$
  select greatest(
    0,
    least(
      2000000000,
      (coalesce(p_level, 1)::bigint * 120)
      + (coalesce(p_total_cards, 0)::bigint * 10)
      + (coalesce(p_historical_unique, 0)::bigint * 80)
      + (coalesce(p_ur_count, 0)::bigint * 300)
      + (coalesce(p_ssr_count, 0)::bigint * 80)
      + (coalesce(p_sr_count, 0)::bigint * 15)
      + (coalesce(p_lit_regions, 0)::bigint * 60)
      + (coalesce(p_nations_count, 0)::bigint * 15)
      + (coalesce(p_top_card_score, 0)::bigint * 2)
    )
  )::integer;
$$;

revoke execute on function private.compute_composite_score(
  integer, integer, integer, integer, integer, integer, smallint, integer, integer
) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. public.profiles
-- ----------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  display_name text not null,
  avatar_card_key text,
  is_banned boolean not null default false,
  leaderboard_hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_username_format check (username ~ '^[a-z0-9_-]{3,24}$'),
  constraint profiles_display_name_len check (char_length(btrim(display_name)) between 1 and 24),
  constraint profiles_avatar_card_key_len check (avatar_card_key is null or char_length(avatar_card_key) <= 48)
);

create index if not exists idx_profiles_created_at on public.profiles (created_at desc);
create index if not exists idx_profiles_moderation on public.profiles (is_banned, leaderboard_hidden);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

alter table public.profiles enable row level security;

revoke all on public.profiles from public, anon, authenticated;
grant select on public.profiles to anon, authenticated;
-- Players can only edit display_name & avatar_card_key; never username/is_banned/leaderboard_hidden
grant update (display_name, avatar_card_key) on public.profiles to authenticated;
grant all on public.profiles to service_role;

drop policy if exists profiles_select_public on public.profiles;
drop policy if exists profiles_select_own on public.profiles;
drop policy if exists profiles_select_anon on public.profiles;
create policy profiles_select_anon on public.profiles
  for select
  to anon
  using (not is_banned and not leaderboard_hidden);

drop policy if exists profiles_select_authenticated on public.profiles;
create policy profiles_select_authenticated on public.profiles
  for select
  to authenticated
  using ((not is_banned and not leaderboard_hidden) or (select auth.uid()) = id);

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update
  to authenticated
  using ((select auth.uid()) = id and not is_banned)
  with check ((select auth.uid()) = id and not is_banned);

-- Automatically provision a profile row whenever a new auth.users row is created.
-- Never reads roles or privileges from raw_user_meta_data.
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_raw_username text;
  v_username text;
  v_display text;
begin
  v_raw_username := lower(coalesce(
    nullif(btrim(new.raw_user_meta_data ->> 'username'), ''),
    split_part(coalesce(new.email, ''), '@', 1)
  ));
  v_raw_username := regexp_replace(v_raw_username, '[^a-z0-9_-]', '', 'g');

  if v_raw_username ~ '^[a-z0-9_-]{3,24}$' then
    v_username := v_raw_username;
  else
    v_username := 'u_' || substr(replace(new.id::text, '-', ''), 1, 12);
  end if;

  -- Guard against rare username collision if created out-of-band
  if exists (select 1 from public.profiles where username = v_username) then
    v_username := substr(v_username, 1, 15) || '_' || substr(replace(new.id::text, '-', ''), 1, 8);
  end if;

  v_display := btrim(coalesce(
    nullif(new.raw_user_meta_data ->> 'display_name', ''),
    v_username
  ));
  v_display := left(v_display, 24);
  if char_length(v_display) = 0 then
    v_display := v_username;
  end if;

  insert into public.profiles (id, username, display_name)
  values (new.id, v_username, v_display)
  on conflict (id) do nothing;

  return new;
end;
$$;

revoke execute on function private.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- ----------------------------------------------------------------------------
-- 3. public.player_saves
-- ----------------------------------------------------------------------------

create table if not exists public.player_saves (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  save_data jsonb not null,
  save_version integer not null default 2 check (save_version between 1 and 100),
  revision bigint not null default 1 check (revision >= 1),
  client_updated_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint player_saves_object_and_size check (
    jsonb_typeof(save_data) = 'object'
    and octet_length(save_data::text) <= 2097152
  )
);

create or replace function private.bump_player_save_meta()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    new.revision := old.revision + 1;
  else
    new.revision := greatest(1, coalesce(new.revision, 1));
  end if;
  return new;
end;
$$;

revoke execute on function private.bump_player_save_meta() from public, anon, authenticated;

drop trigger if exists trg_player_saves_meta on public.player_saves;
create trigger trg_player_saves_meta
  before insert or update on public.player_saves
  for each row execute function private.bump_player_save_meta();

alter table public.player_saves enable row level security;

revoke all on public.player_saves from public, anon, authenticated;
grant select, insert, update on public.player_saves to authenticated;
grant all on public.player_saves to service_role;

drop policy if exists player_saves_select_own on public.player_saves;
create policy player_saves_select_own on public.player_saves
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists player_saves_insert_own on public.player_saves;
create policy player_saves_insert_own on public.player_saves
  for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and not p.is_banned
    )
  );

drop policy if exists player_saves_update_own on public.player_saves;
create policy player_saves_update_own on public.player_saves
  for update
  to authenticated
  using (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and not p.is_banned
    )
  )
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and not p.is_banned
    )
  );

-- ----------------------------------------------------------------------------
-- 4. public.leaderboard_entries
-- ----------------------------------------------------------------------------

create table if not exists public.leaderboard_entries (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  level integer not null default 1 check (level between 1 and 100000),
  total_cards integer not null default 0 check (total_cards between 0 and 500000),
  historical_unique integer not null default 0 check (historical_unique between 0 and 50000),
  draws integer not null default 0 check (draws between 0 and 10000000),
  chronicles integer not null default 0 check (chronicles between 0 and 10000000),
  ur_count integer not null default 0 check (ur_count between 0 and 100000),
  ssr_count integer not null default 0 check (ssr_count between 0 and 500000),
  sr_count integer not null default 0 check (sr_count between 0 and 500000),
  lit_regions smallint not null default 0 check (lit_regions between 0 and 20),
  nations_count integer not null default 0 check (nations_count between 0 and 1000),
  time_span_years integer not null default 0 check (time_span_years between 0 and 500000),
  top_card_score integer not null default 0 check (top_card_score between 0 and 500),
  top_card_tier smallint not null default 0 check (top_card_tier between 0 and 4),
  top_card_key text,
  top_card_name text,
  luck_rate_bp integer not null default 0 check (luck_rate_bp between 0 and 10000),
  luck_title text not null default '初入史册',
  composite_score integer not null default 0 check (composite_score >= 0),
  updated_at timestamptz not null default now(),
  constraint leaderboard_hist_le_total check (historical_unique <= total_cards),
  constraint leaderboard_rarity_le_total check (ur_count + ssr_count + sr_count <= total_cards),
  constraint leaderboard_top_card_key_len check (top_card_key is null or char_length(top_card_key) <= 48),
  constraint leaderboard_top_card_name_len check (top_card_name is null or char_length(top_card_name) <= 40),
  constraint leaderboard_luck_title_len check (char_length(luck_title) between 1 and 32)
);

-- Server-computed composite_score prevents clients from submitting mismatched totals
create or replace function private.sync_leaderboard_entry()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.composite_score := private.compute_composite_score(
    new.level,
    new.total_cards,
    new.historical_unique,
    new.ur_count,
    new.ssr_count,
    new.sr_count,
    new.lit_regions,
    new.nations_count,
    new.top_card_score
  );
  new.updated_at := now();
  return new;
end;
$$;

revoke execute on function private.sync_leaderboard_entry() from public, anon, authenticated;

drop trigger if exists trg_leaderboard_sync on public.leaderboard_entries;
create trigger trg_leaderboard_sync
  before insert or update on public.leaderboard_entries
  for each row execute function private.sync_leaderboard_entry();

-- Dedicated composite / partial indexes for all 5 leaderboard tabs
create index if not exists idx_lb_composite
  on public.leaderboard_entries (composite_score desc, level desc, total_cards desc, updated_at asc);

create index if not exists idx_lb_cards
  on public.leaderboard_entries (total_cards desc, level desc, composite_score desc);

create index if not exists idx_lb_famous
  on public.leaderboard_entries (historical_unique desc, ur_count desc, composite_score desc);

create index if not exists idx_lb_top_card
  on public.leaderboard_entries (top_card_score desc, top_card_tier desc, composite_score desc);

create index if not exists idx_lb_luck_eligible
  on public.leaderboard_entries (luck_rate_bp desc, ur_count desc, total_cards desc)
  where total_cards >= 20;

alter table public.leaderboard_entries enable row level security;

revoke all on public.leaderboard_entries from public, anon, authenticated;
grant select on public.leaderboard_entries to anon, authenticated;
grant insert, update on public.leaderboard_entries to authenticated;
grant all on public.leaderboard_entries to service_role;

drop policy if exists leaderboard_select_public on public.leaderboard_entries;
drop policy if exists leaderboard_select_own on public.leaderboard_entries;
drop policy if exists leaderboard_select_anon on public.leaderboard_entries;
create policy leaderboard_select_anon on public.leaderboard_entries
  for select
  to anon
  using (
    exists (
      select 1 from public.profiles p
      where p.id = user_id and not p.is_banned and not p.leaderboard_hidden
    )
  );

drop policy if exists leaderboard_select_authenticated on public.leaderboard_entries;
create policy leaderboard_select_authenticated on public.leaderboard_entries
  for select
  to authenticated
  using (
    (select auth.uid()) = user_id
    or exists (
      select 1 from public.profiles p
      where p.id = user_id and not p.is_banned and not p.leaderboard_hidden
    )
  );

drop policy if exists leaderboard_insert_own on public.leaderboard_entries;
create policy leaderboard_insert_own on public.leaderboard_entries
  for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and not p.is_banned
    )
  );

drop policy if exists leaderboard_update_own on public.leaderboard_entries;
create policy leaderboard_update_own on public.leaderboard_entries
  for update
  to authenticated
  using (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and not p.is_banned
    )
  )
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and not p.is_banned
    )
  );

-- ----------------------------------------------------------------------------
-- 5. public.leaderboard_rankings (SECURITY INVOKER View)
-- ----------------------------------------------------------------------------

create or replace view public.leaderboard_rankings
with (security_invoker = true)
as
select
  e.user_id,
  p.username,
  p.display_name,
  p.avatar_card_key,
  e.level,
  e.total_cards,
  e.historical_unique,
  e.draws,
  e.chronicles,
  e.ur_count,
  e.ssr_count,
  e.sr_count,
  e.lit_regions,
  e.nations_count,
  e.time_span_years,
  e.top_card_score,
  e.top_card_tier,
  e.top_card_key,
  e.top_card_name,
  e.luck_rate_bp,
  e.luck_title,
  e.composite_score,
  e.updated_at
from public.leaderboard_entries e
join public.profiles p on p.id = e.user_id
where not p.is_banned
  and not p.leaderboard_hidden;

revoke all on public.leaderboard_rankings from public, anon, authenticated;
grant select on public.leaderboard_rankings to anon, authenticated;
grant select on public.leaderboard_rankings to service_role;

-- ----------------------------------------------------------------------------
-- 6. public.admin_audit_logs (Server Secret Key only; zero client access)
-- ----------------------------------------------------------------------------

create table if not exists public.admin_audit_logs (
  id bigint generated always as identity primary key,
  admin_user_id uuid references auth.users(id) on delete set null,
  admin_username text not null,
  action text not null,
  target_user_id uuid,
  target_username text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_admin_audit_created_at
  on public.admin_audit_logs (created_at desc);

create index if not exists idx_admin_audit_target
  on public.admin_audit_logs (target_user_id, created_at desc);

create index if not exists idx_admin_audit_admin_user_id
  on public.admin_audit_logs (admin_user_id);

alter table public.admin_audit_logs enable row level security;
revoke all on public.admin_audit_logs from public, anon, authenticated;
grant all on public.admin_audit_logs to service_role;
grant usage, select on all sequences in schema public to service_role;

-- ----------------------------------------------------------------------------
-- 7. Service-role-only helper to revoke all active sessions by user_id
--    (Used by Node admin server on password reset, ban, and user deletion)
-- ----------------------------------------------------------------------------

create or replace function public.admin_revoke_user_sessions(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_user not in ('postgres', 'service_role', 'supabase_admin')
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  delete from auth.sessions where user_id = p_user_id;
end;
$$;

revoke all on function public.admin_revoke_user_sessions(uuid) from public, anon, authenticated;
grant execute on function public.admin_revoke_user_sessions(uuid) to service_role;
