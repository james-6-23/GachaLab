-- ============================================================================
-- GachaLab (1 in 100 Billion) - Social Profiles, Public Binders & Card Gifts
-- Additive migration (safe for live databases & Supabase MCP)
--
-- Security guarantees:
--   * Zero direct client write access to card_gifts; all mutations run inside
--     atomic SECURITY DEFINER RPCs with search_path = '' and (select auth.uid())
--   * Public archive RPC projects strictly non-sensitive collection fields
--     (keys, cardWishes, nameOverrides, favorites) and never exposes pity/packs
--   * Daily send (5) / receive (5) quotas enforced server-side in Postgres
--   * Realtime publication enabled for player_saves and card_gifts
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Extend public.profiles with bio & social privacy preferences
-- ----------------------------------------------------------------------------

alter table public.profiles
  add column if not exists bio text not null default '',
  add column if not exists archive_public boolean not null default true,
  add column if not exists accept_gifts boolean not null default true;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_bio_len' and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_bio_len check (char_length(bio) <= 120);
  end if;
end $$;

grant update (display_name, avatar_card_key, bio, archive_public, accept_gifts)
  on public.profiles to authenticated;

-- ----------------------------------------------------------------------------
-- 2. public.card_gifts
-- ----------------------------------------------------------------------------

create table if not exists public.card_gifts (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  card_key text not null,
  card_wish integer not null default 0 check (card_wish between 0 and 999),
  card_name text not null,
  card_tier smallint not null default 0 check (card_tier between 0 and 4),
  card_score integer not null default 0 check (card_score between 0 and 500),
  message text not null default '',
  status text not null default 'pending',
  send_day text not null,
  claim_day text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  constraint card_gifts_no_self check (sender_id <> recipient_id),
  constraint card_gifts_card_key_fmt check (card_key ~ '^\d+:\d+$'),
  constraint card_gifts_card_name_len check (char_length(btrim(card_name)) between 1 and 40),
  constraint card_gifts_message_len check (char_length(message) <= 80),
  constraint card_gifts_status_check check (status in ('pending', 'claimed', 'declined', 'cancelled'))
);

create index if not exists idx_card_gifts_recipient_status
  on public.card_gifts (recipient_id, status, created_at desc);

create index if not exists idx_card_gifts_sender_created
  on public.card_gifts (sender_id, created_at desc);

create index if not exists idx_card_gifts_sender_day
  on public.card_gifts (sender_id, send_day, status);

create index if not exists idx_card_gifts_recipient_day
  on public.card_gifts (recipient_id, claim_day, status);

create unique index if not exists idx_card_gifts_pending_unique
  on public.card_gifts (recipient_id, card_key)
  where status = 'pending';

alter table public.card_gifts enable row level security;

revoke all on public.card_gifts from public, anon, authenticated;
grant select on public.card_gifts to authenticated;
grant all on public.card_gifts to service_role;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'card_gifts' and policyname = 'card_gifts_select_participant'
  ) then
    create policy card_gifts_select_participant on public.card_gifts
      for select
      to authenticated
      using ((select auth.uid()) in (sender_id, recipient_id));
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 3. Public player search & read-only archive projection RPCs
-- ----------------------------------------------------------------------------

create or replace function public.search_public_players(
  p_query text default '',
  p_limit integer default 20
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_q text := left(btrim(coalesce(p_query, '')), 40);
  v_lim integer := greatest(1, least(40, coalesce(p_limit, 20)));
  v_rows jsonb;
begin
  select coalesce(jsonb_agg(item), '[]'::jsonb)
  into v_rows
  from (
    select jsonb_build_object(
      'userId', p.id,
      'username', p.username,
      'displayName', p.display_name,
      'avatarCardKey', p.avatar_card_key,
      'bio', p.bio,
      'archivePublic', p.archive_public,
      'acceptGifts', p.accept_gifts,
      'createdAt', p.created_at,
      'level', coalesce(e.level, 1),
      'totalCards', coalesce(e.total_cards, 0),
      'historicalUnique', coalesce(e.historical_unique, 0),
      'urCount', coalesce(e.ur_count, 0),
      'ssrCount', coalesce(e.ssr_count, 0),
      'srCount', coalesce(e.sr_count, 0),
      'compositeScore', coalesce(e.composite_score, 0),
      'luckTitle', coalesce(e.luck_title, '初入史册')
    ) as item
    from public.profiles p
    left join public.leaderboard_entries e on e.user_id = p.id
    where not p.is_banned
      and not p.leaderboard_hidden
      and (
        v_q = ''
        or p.username ilike ('%' || v_q || '%')
        or p.display_name ilike ('%' || v_q || '%')
      )
    order by coalesce(e.composite_score, 0) desc, p.created_at desc
    limit v_lim
  ) sub;

  return v_rows;
end;
$$;

revoke all on function public.search_public_players(text, integer) from public;
grant execute on function public.search_public_players(text, integer) to anon, authenticated, service_role;

create or replace function public.get_public_player_archive(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_viewer uuid := (select auth.uid());
  v_is_self boolean;
  v_profile public.profiles%rowtype;
  v_lb public.leaderboard_entries%rowtype;
  v_has_lb boolean := false;
  v_save jsonb;
  v_collection jsonb := null;
begin
  select * into v_profile from public.profiles where id = p_user_id;
  if not found or v_profile.is_banned then
    return null;
  end if;

  v_is_self := (v_viewer is not null and v_viewer = v_profile.id);
  if v_profile.leaderboard_hidden and not v_is_self then
    return null;
  end if;

  select * into v_lb from public.leaderboard_entries where user_id = v_profile.id;
  v_has_lb := found;

  if v_profile.archive_public or v_is_self then
    select save_data into v_save from public.player_saves where user_id = v_profile.id;
    if v_save is not null then
      v_collection := jsonb_build_object(
        'keys', coalesce(v_save -> 'keys', '[]'::jsonb),
        'cardWishes', coalesce(v_save -> 'cardWishes', '{}'::jsonb),
        'nameOverrides', coalesce(v_save -> 'nameOverrides', '{}'::jsonb),
        'favorites', coalesce(v_save -> 'favorites', '[]'::jsonb)
      );
    else
      v_collection := jsonb_build_object(
        'keys', '[]'::jsonb,
        'cardWishes', '{}'::jsonb,
        'nameOverrides', '{}'::jsonb,
        'favorites', '[]'::jsonb
      );
    end if;
  end if;

  return jsonb_build_object(
    'profile', jsonb_build_object(
      'id', v_profile.id,
      'username', v_profile.username,
      'displayName', v_profile.display_name,
      'avatarCardKey', v_profile.avatar_card_key,
      'bio', v_profile.bio,
      'archivePublic', v_profile.archive_public,
      'acceptGifts', v_profile.accept_gifts,
      'createdAt', v_profile.created_at
    ),
    'stats', case when v_has_lb then jsonb_build_object(
      'level', v_lb.level,
      'totalCards', v_lb.total_cards,
      'historicalUnique', v_lb.historical_unique,
      'draws', v_lb.draws,
      'chronicles', v_lb.chronicles,
      'urCount', v_lb.ur_count,
      'ssrCount', v_lb.ssr_count,
      'srCount', v_lb.sr_count,
      'litRegions', v_lb.lit_regions,
      'nationsCount', v_lb.nations_count,
      'timeSpanYears', v_lb.time_span_years,
      'topCardScore', v_lb.top_card_score,
      'topCardTier', v_lb.top_card_tier,
      'topCardKey', v_lb.top_card_key,
      'topCardName', v_lb.top_card_name,
      'luckRateBp', v_lb.luck_rate_bp,
      'luckTitle', v_lb.luck_title,
      'compositeScore', v_lb.composite_score,
      'updatedAt', v_lb.updated_at
    ) else null end,
    'collection', v_collection
  );
end;
$$;

revoke all on function public.get_public_player_archive(uuid) from public;
grant execute on function public.get_public_player_archive(uuid) to anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. Card Gift Inbox & Atomic Gift Mutation RPCs
-- ----------------------------------------------------------------------------

create or replace function private.gift_quota_json(
  p_user_id uuid,
  p_send_limit integer default 5,
  p_receive_limit integer default 5
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day text := to_char(now() at time zone 'UTC', 'YYYY-MM-DD');
  v_sent integer;
  v_recv integer;
  v_pend integer;
begin
  select count(*) into v_sent
  from public.card_gifts
  where sender_id = p_user_id and send_day = v_day and status in ('pending', 'claimed');

  select count(*) into v_recv
  from public.card_gifts
  where recipient_id = p_user_id and claim_day = v_day and status = 'claimed';

  select count(*) into v_pend
  from public.card_gifts
  where recipient_id = p_user_id and status = 'pending';

  return jsonb_build_object(
    'day', v_day,
    'sentToday', v_sent,
    'sendLimit', p_send_limit,
    'receivedToday', v_recv,
    'receiveLimit', p_receive_limit,
    'pendingCount', v_pend
  );
end;
$$;

revoke all on function private.gift_quota_json(uuid, integer, integer) from public, anon, authenticated;

create or replace function private.gift_row_json(p_gift_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', g.id,
    'senderId', g.sender_id,
    'senderUsername', su.username,
    'senderDisplayName', su.display_name,
    'senderAvatarCardKey', su.avatar_card_key,
    'recipientId', g.recipient_id,
    'recipientUsername', ru.username,
    'recipientDisplayName', ru.display_name,
    'recipientAvatarCardKey', ru.avatar_card_key,
    'cardKey', g.card_key,
    'cardWish', g.card_wish,
    'cardName', g.card_name,
    'cardTier', g.card_tier,
    'cardScore', g.card_score,
    'message', g.message,
    'status', g.status,
    'sendDay', g.send_day,
    'claimDay', g.claim_day,
    'createdAt', g.created_at,
    'resolvedAt', g.resolved_at
  )
  from public.card_gifts g
  join public.profiles su on su.id = g.sender_id
  join public.profiles ru on ru.id = g.recipient_id
  where g.id = p_gift_id;
$$;

revoke all on function private.gift_row_json(uuid) from public, anon, authenticated;

create or replace function public.get_my_gift_inbox()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_pending jsonb;
  v_claimed jsonb;
  v_sent jsonb;
begin
  if v_uid is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(private.gift_row_json(g.id) order by g.created_at desc), '[]'::jsonb)
  into v_pending
  from (
    select id, created_at from public.card_gifts
    where recipient_id = v_uid and status = 'pending'
    order by created_at desc
    limit 60
  ) g;

  select coalesce(jsonb_agg(private.gift_row_json(g.id) order by coalesce(g.resolved_at, g.created_at) desc), '[]'::jsonb)
  into v_claimed
  from (
    select id, created_at, resolved_at from public.card_gifts
    where recipient_id = v_uid and status in ('claimed', 'declined')
    order by coalesce(resolved_at, created_at) desc
    limit 50
  ) g;

  select coalesce(jsonb_agg(private.gift_row_json(g.id) order by g.created_at desc), '[]'::jsonb)
  into v_sent
  from (
    select id, created_at from public.card_gifts
    where sender_id = v_uid
    order by created_at desc
    limit 50
  ) g;

  return jsonb_build_object(
    'pending', v_pending,
    'claimed', v_claimed,
    'sent', v_sent,
    'quota', private.gift_quota_json(v_uid, 5, 5)
  );
end;
$$;

revoke all on function public.get_my_gift_inbox() from public, anon;
grant execute on function public.get_my_gift_inbox() to authenticated, service_role;

create or replace function public.send_card_gift(
  p_recipient_id uuid,
  p_card_key text,
  p_card_wish integer default 0,
  p_card_name text default '',
  p_card_tier smallint default 0,
  p_card_score integer default 0,
  p_message text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sender_id uuid := (select auth.uid());
  v_sender public.profiles%rowtype;
  v_recipient public.profiles%rowtype;
  v_sender_save jsonb;
  v_recipient_save jsonb;
  v_day text := to_char(now() at time zone 'UTC', 'YYYY-MM-DD');
  v_send_limit integer := 5;
  v_sent_today integer;
  v_key text := btrim(coalesce(p_card_key, ''));
  v_name text := left(btrim(coalesce(p_card_name, '')), 40);
  v_msg text := left(btrim(coalesce(p_message, '')), 80);
  v_gift_id uuid;
begin
  if v_sender_id is null then
    return jsonb_build_object('ok', false, 'error', '请先登录账号');
  end if;
  if p_recipient_id is null or p_recipient_id = v_sender_id then
    return jsonb_build_object('ok', false, 'error', '不能将卡片赠送给自己');
  end if;
  if v_key !~ '^\d+:\d+$' then
    return jsonb_build_object('ok', false, 'error', '无效的卡片编号');
  end if;
  if char_length(v_name) = 0 then
    return jsonb_build_object('ok', false, 'error', '缺少卡片名称');
  end if;

  select * into v_sender from public.profiles where id = v_sender_id;
  if not found or v_sender.is_banned then
    return jsonb_build_object('ok', false, 'error', '当前账号状态异常，无法赠送');
  end if;

  select * into v_recipient from public.profiles where id = p_recipient_id;
  if not found or v_recipient.is_banned then
    return jsonb_build_object('ok', false, 'error', '未找到目标玩家或对方账号已受限');
  end if;
  if not v_recipient.accept_gifts then
    return jsonb_build_object('ok', false, 'error', '对方已关闭接收好友赠卡');
  end if;

  -- Serialize per-sender daily send limit check
  perform pg_advisory_xact_lock(hashtext('gift_send:' || v_sender_id::text));

  select save_data into v_sender_save from public.player_saves where user_id = v_sender_id;
  if v_sender_save is null or not coalesce((v_sender_save -> 'keys') ? v_key, false) then
    return jsonb_build_object('ok', false, 'error', '你的云端图鉴中尚未收录这张卡片');
  end if;
  if coalesce((v_sender_save -> 'gifted') ? v_key, false) then
    return jsonb_build_object('ok', false, 'error', '获赠的卡片不可二次转赠给其他玩家');
  end if;
  if coalesce((v_sender_save -> 'nameOverrides') ? v_key, false) then
    return jsonb_build_object('ok', false, 'error', '同名之缘卡片不可赠送');
  end if;

  select save_data into v_recipient_save from public.player_saves where user_id = p_recipient_id;
  if v_recipient_save is not null and coalesce((v_recipient_save -> 'keys') ? v_key, false) then
    return jsonb_build_object('ok', false, 'error', '对方图鉴中已经收录了这张卡片');
  end if;

  select count(*) into v_sent_today
  from public.card_gifts
  where sender_id = v_sender_id and send_day = v_day and status in ('pending', 'claimed');

  if v_sent_today >= v_send_limit then
    return jsonb_build_object('ok', false, 'error', '今日赠送次数已达上限（5/5）');
  end if;

  if exists (
    select 1 from public.card_gifts
    where recipient_id = p_recipient_id and card_key = v_key and status = 'pending'
  ) then
    return jsonb_build_object('ok', false, 'error', '对方收件箱中已有一份相同的待领取卡片');
  end if;

  insert into public.card_gifts (
    sender_id, recipient_id, card_key, card_wish, card_name, card_tier, card_score,
    message, status, send_day
  ) values (
    v_sender_id, p_recipient_id, v_key,
    greatest(0, least(999, coalesce(p_card_wish, 0))),
    v_name,
    greatest(0, least(4, coalesce(p_card_tier, 0))),
    greatest(0, least(500, coalesce(p_card_score, 0))),
    v_msg, 'pending', v_day
  )
  returning id into v_gift_id;

  return jsonb_build_object(
    'ok', true,
    'gift', private.gift_row_json(v_gift_id),
    'quota', private.gift_quota_json(v_sender_id, v_send_limit, 5)
  );
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'error', '对方收件箱中已有一份相同的待领取卡片');
end;
$$;

revoke all on function public.send_card_gift(uuid, text, integer, text, smallint, integer, text) from public, anon;
grant execute on function public.send_card_gift(uuid, text, integer, text, smallint, integer, text) to authenticated, service_role;

create or replace function public.claim_card_gift(p_gift_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_gift public.card_gifts%rowtype;
  v_save jsonb;
  v_day text := to_char(now() at time zone 'UTC', 'YYYY-MM-DD');
  v_receive_limit integer := 5;
  v_recv_today integer;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', '请先登录账号');
  end if;

  perform pg_advisory_xact_lock(hashtext('gift_claim:' || v_uid::text));

  select * into v_gift from public.card_gifts where id = p_gift_id for update;
  if not found or v_gift.recipient_id <> v_uid then
    return jsonb_build_object('ok', false, 'error', '未找到该礼物');
  end if;
  if v_gift.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', '该礼物已被处理或已撤回');
  end if;

  select count(*) into v_recv_today
  from public.card_gifts
  where recipient_id = v_uid and claim_day = v_day and status = 'claimed';

  if v_recv_today >= v_receive_limit then
    return jsonb_build_object('ok', false, 'error', '今日领取次数已达上限（5/5）');
  end if;

  select save_data into v_save from public.player_saves where user_id = v_uid;
  if v_save is not null and coalesce((v_save -> 'keys') ? v_gift.card_key, false) then
    return jsonb_build_object('ok', false, 'error', '你的图鉴已拥有此卡，可点击「婉拒」退还额度给对方');
  end if;

  update public.card_gifts
  set status = 'claimed', claim_day = v_day, resolved_at = now()
  where id = p_gift_id;

  return jsonb_build_object(
    'ok', true,
    'gift', private.gift_row_json(p_gift_id),
    'quota', private.gift_quota_json(v_uid, 5, v_receive_limit)
  );
end;
$$;

revoke all on function public.claim_card_gift(uuid) from public, anon;
grant execute on function public.claim_card_gift(uuid) to authenticated, service_role;

create or replace function public.decline_card_gift(p_gift_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_gift public.card_gifts%rowtype;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', '请先登录账号');
  end if;

  select * into v_gift from public.card_gifts where id = p_gift_id for update;
  if not found or v_gift.recipient_id <> v_uid then
    return jsonb_build_object('ok', false, 'error', '未找到该礼物');
  end if;
  if v_gift.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', '该礼物已无法婉拒');
  end if;

  update public.card_gifts
  set status = 'declined', resolved_at = now()
  where id = p_gift_id;

  return jsonb_build_object(
    'ok', true,
    'gift', private.gift_row_json(p_gift_id),
    'quota', private.gift_quota_json(v_uid, 5, 5)
  );
end;
$$;

revoke all on function public.decline_card_gift(uuid) from public, anon;
grant execute on function public.decline_card_gift(uuid) to authenticated, service_role;

create or replace function public.cancel_card_gift(p_gift_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_gift public.card_gifts%rowtype;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', '请先登录账号');
  end if;

  select * into v_gift from public.card_gifts where id = p_gift_id for update;
  if not found or v_gift.sender_id <> v_uid then
    return jsonb_build_object('ok', false, 'error', '未找到你送出的该礼物');
  end if;
  if v_gift.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', '对方已处理该礼物，无法撤回');
  end if;

  update public.card_gifts
  set status = 'cancelled', resolved_at = now()
  where id = p_gift_id;

  return jsonb_build_object(
    'ok', true,
    'gift', private.gift_row_json(p_gift_id),
    'quota', private.gift_quota_json(v_uid, 5, 5)
  );
end;
$$;

revoke all on function public.cancel_card_gift(uuid) from public, anon;
grant execute on function public.cancel_card_gift(uuid) to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5. Enable Supabase Realtime on player_saves & card_gifts (idempotent)
-- ----------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'player_saves'
    ) then
      alter publication supabase_realtime add table public.player_saves;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'card_gifts'
    ) then
      alter publication supabase_realtime add table public.card_gifts;
    end if;
  end if;
end $$;
