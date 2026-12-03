import { questsForDay } from '@/core/dailyQuests';
import {
  LUCK_MIN_CARDS,
  type LeaderboardBoardId,
  type LeaderboardTaskProgress,
} from '@/core/leaderboardMetrics';
import { dayKey } from '@/core/progression';
import { todaysBirthdayIds } from '@/core/todayInHistory';
import { getAccessToken, getSupabaseClient } from '@/cloud/client';
import { getCachedRuntimeConfig } from '@/cloud/runtimeConfig';

export interface LeaderboardRow {
  userId: string;
  username: string;
  displayName: string;
  avatarCardKey: string | null;
  level: number;
  totalCards: number;
  historicalUnique: number;
  draws: number;
  chronicles: number;
  urCount: number;
  ssrCount: number;
  srCount: number;
  litRegions: number;
  nationsCount: number;
  timeSpanYears: number;
  topCardScore: number;
  topCardTier: number;
  topCardKey: string | null;
  topCardName: string | null;
  luckRateBp: number;
  luckTitle: string;
  compositeScore: number;
  updatedAt: string;
  tasks?: LeaderboardTaskProgress;
}

function appendTaskQueryParams(sp: URLSearchParams): void {
  const day = dayKey();
  sp.set('day', day);
  sp.set('birthdayIds', [...todaysBirthdayIds()].join(','));
  sp.set('dailyGoals', questsForDay(day).map((q) => q.goal).join(','));
}

export interface MyRankResult {
  rank: number | null;
  eligible: boolean;
  entry: LeaderboardRow | null;
}

function mapSupabaseRow(raw: Record<string, any>): LeaderboardRow {
  return {
    userId: String(raw.user_id),
    username: String(raw.username ?? ''),
    displayName: String(raw.display_name ?? raw.username ?? '玩家'),
    avatarCardKey: (raw.avatar_card_key as string | null) ?? null,
    level: Number(raw.level ?? 1),
    totalCards: Number(raw.total_cards ?? 0),
    historicalUnique: Number(raw.historical_unique ?? 0),
    draws: Number(raw.draws ?? 0),
    chronicles: Number(raw.chronicles ?? 0),
    urCount: Number(raw.ur_count ?? 0),
    ssrCount: Number(raw.ssr_count ?? 0),
    srCount: Number(raw.sr_count ?? 0),
    litRegions: Number(raw.lit_regions ?? 0),
    nationsCount: Number(raw.nations_count ?? 0),
    timeSpanYears: Number(raw.time_span_years ?? 0),
    topCardScore: Number(raw.top_card_score ?? 0),
    topCardTier: Number(raw.top_card_tier ?? 0),
    topCardKey: (raw.top_card_key as string | null) ?? null,
    topCardName: (raw.top_card_name as string | null) ?? null,
    luckRateBp: Number(raw.luck_rate_bp ?? 0),
    luckTitle: String(raw.luck_title ?? '初入史册'),
    compositeScore: Number(raw.composite_score ?? 0),
    updatedAt: String(raw.updated_at ?? ''),
  };
}

const BOARD_METRIC_COL: Record<LeaderboardBoardId, string> = {
  composite: 'composite_score',
  cards: 'total_cards',
  famous: 'historical_unique',
  topCard: 'top_card_score',
  luck: 'luck_rate_bp',
};

export async function fetchLeaderboard(
  board: LeaderboardBoardId,
  limit = 50,
  offset = 0,
): Promise<{ rows: LeaderboardRow[]; total: number; error: string | null }> {
  const cfg = getCachedRuntimeConfig();
  if (cfg.backend === 'none') return { rows: [], total: 0, error: '当前未连接数据库' };

  if (cfg.backend === 'sqlite') {
    try {
      const sp = new URLSearchParams({
        board,
        limit: String(limit),
        offset: String(offset),
      });
      appendTaskQueryParams(sp);
      const res = await fetch(`/api/leaderboard?${sp.toString()}`, { cache: 'no-store' });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { rows: [], total: 0, error: payload.error || '加载排行榜失败' };
      }
      return {
        rows: Array.isArray(payload.rows) ? (payload.rows as LeaderboardRow[]) : [],
        total: Number(payload.total ?? 0),
        error: null,
      };
    } catch (err) {
      return { rows: [], total: 0, error: `网络错误：${(err as Error).message || '加载失败'}` };
    }
  }

  const sb = getSupabaseClient();
  if (!sb) return { rows: [], total: 0, error: '当前未连接数据库' };

  let query = sb.from('leaderboard_rankings').select('*', { count: 'exact' });

  if (board === 'composite') {
    query = query
      .order('composite_score', { ascending: false })
      .order('level', { ascending: false })
      .order('total_cards', { ascending: false });
  } else if (board === 'cards') {
    query = query
      .order('total_cards', { ascending: false })
      .order('level', { ascending: false })
      .order('composite_score', { ascending: false });
  } else if (board === 'famous') {
    query = query
      .order('historical_unique', { ascending: false })
      .order('ur_count', { ascending: false })
      .order('composite_score', { ascending: false });
  } else if (board === 'topCard') {
    query = query
      .gt('top_card_score', 0)
      .order('top_card_score', { ascending: false })
      .order('top_card_tier', { ascending: false })
      .order('composite_score', { ascending: false });
  } else {
    query = query
      .gte('total_cards', LUCK_MIN_CARDS)
      .order('luck_rate_bp', { ascending: false })
      .order('ur_count', { ascending: false })
      .order('total_cards', { ascending: false });
  }

  const { data, count, error } = await query.range(offset, offset + limit - 1);
  if (error) {
    return { rows: [], total: 0, error: `加载排行榜失败：${error.message}` };
  }
  return {
    rows: (data ?? []).map((r) => mapSupabaseRow(r as Record<string, any>)),
    total: count ?? (data?.length ?? 0),
    error: null,
  };
}

export async function fetchMyRank(
  board: LeaderboardBoardId,
  userId: string,
): Promise<MyRankResult> {
  const cfg = getCachedRuntimeConfig();
  if (cfg.backend === 'none') return { rank: null, eligible: false, entry: null };

  if (cfg.backend === 'sqlite') {
    const token = await getAccessToken();
    if (!token) return { rank: null, eligible: false, entry: null };
    try {
      const sp = new URLSearchParams({ board });
      appendTaskQueryParams(sp);
      const res = await fetch(`/api/leaderboard/me?${sp.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (!res.ok) return { rank: null, eligible: false, entry: null };
      const payload = await res.json();
      return {
        rank: typeof payload.rank === 'number' ? payload.rank : null,
        eligible: Boolean(payload.eligible),
        entry: (payload.entry as LeaderboardRow | null) ?? null,
      };
    } catch {
      return { rank: null, eligible: false, entry: null };
    }
  }

  const sb = getSupabaseClient();
  if (!sb) return { rank: null, eligible: false, entry: null };

  const { data: own, error } = await sb
    .from('leaderboard_rankings')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (error || !own) {
    return { rank: null, eligible: false, entry: null };
  }

  const row = mapSupabaseRow(own as Record<string, any>);
  if (board === 'luck' && row.totalCards < LUCK_MIN_CARDS) {
    return { rank: null, eligible: false, entry: row };
  }
  if (board === 'topCard' && row.topCardScore <= 0) {
    return { rank: null, eligible: false, entry: row };
  }

  const col = BOARD_METRIC_COL[board];
  const myVal = Number((own as Record<string, any>)[col] ?? 0);

  let countQuery = sb
    .from('leaderboard_rankings')
    .select('user_id', { count: 'exact', head: true })
    .gt(col, myVal);

  if (board === 'luck') {
    countQuery = countQuery.gte('total_cards', LUCK_MIN_CARDS);
  } else if (board === 'topCard') {
    countQuery = countQuery.gt('top_card_score', 0);
  }

  const { count } = await countQuery;
  return {
    rank: (count ?? 0) + 1,
    eligible: true,
    entry: row,
  };
}
