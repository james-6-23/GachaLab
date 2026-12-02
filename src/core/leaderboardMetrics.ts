import type { SaveData } from '@/types/game';
import { computePersonalArchiveStats } from '@/core/gameplay';
import {
  LUCK_MIN_CARDS,
  computeCompositeScore,
  formatLuckBp,
  type CompositeScoreInput,
  type LeaderboardBoardId,
} from '@/core/leaderboardFormula';

export { LUCK_MIN_CARDS, computeCompositeScore, formatLuckBp };
export type { CompositeScoreInput, LeaderboardBoardId };

export interface LeaderboardSnapshot {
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
  /** SR+ actual rate in basis points (0..10000, where 1845 = 18.45%). */
  luckRateBp: number;
  luckEligible: boolean;
  luckTitle: string;
  compositeScore: number;
}

export function computeLeaderboardSnapshot(data: SaveData): LeaderboardSnapshot {
  const stats = computePersonalArchiveStats(data);
  const srCount = stats.rarityRows[2]?.actualCount ?? 0;
  const ssrCount = stats.rarityRows[3]?.actualCount ?? 0;
  const urCount = stats.rarityRows[4]?.actualCount ?? 0;

  const top = stats.topScoreCards[0] ?? null;
  const topCardKey = top?.key ?? null;
  const rawTopName = top ? (data.nameOverrides?.[top.key] || top.name) : null;
  const topCardName = rawTopName ? rawTopName.slice(0, 40) : null;
  const topCardScore = top ? Math.max(0, Math.min(500, Math.round(top.score))) : 0;
  const topCardTier = top ? Math.max(0, Math.min(4, Math.trunc(top.tier))) : 0;

  const totalCards = Math.max(0, Math.min(500_000, stats.totalCards));
  const srPlusCount = srCount + ssrCount + urCount;
  const luckRateBp =
    totalCards > 0 ? Math.max(0, Math.min(10_000, Math.round((srPlusCount / totalCards) * 10_000))) : 0;

  const level = Math.max(1, Math.min(100_000, stats.level));
  const historicalUnique = Math.max(0, Math.min(totalCards, stats.historicalUnique));
  const litRegions = Math.max(0, Math.min(20, stats.litRegions));
  const nationsCount = Math.max(0, Math.min(1_000, stats.nationsCount));

  const compositeScore = computeCompositeScore({
    level,
    totalCards,
    historicalUnique,
    urCount,
    ssrCount,
    srCount,
    litRegions,
    nationsCount,
    topCardScore,
  });

  return {
    level,
    totalCards,
    historicalUnique,
    draws: Math.max(0, Math.min(10_000_000, stats.draws)),
    chronicles: Math.max(0, Math.min(10_000_000, stats.chronicles)),
    urCount,
    ssrCount,
    srCount,
    litRegions,
    nationsCount,
    timeSpanYears: Math.max(0, Math.min(500_000, stats.timeSpanYears)),
    topCardScore,
    topCardTier,
    topCardKey,
    topCardName,
    luckRateBp,
    luckEligible: totalCards >= LUCK_MIN_CARDS,
    luckTitle: stats.luckTitle.slice(0, 32),
    compositeScore,
  };
}

/** Converts LeaderboardSnapshot to snake_case Postgres row payload for upsert. */
export function snapshotToDbRow(userId: string, snap: LeaderboardSnapshot) {
  return {
    user_id: userId,
    level: snap.level,
    total_cards: snap.totalCards,
    historical_unique: snap.historicalUnique,
    draws: snap.draws,
    chronicles: snap.chronicles,
    ur_count: snap.urCount,
    ssr_count: snap.ssrCount,
    sr_count: snap.srCount,
    lit_regions: snap.litRegions,
    nations_count: snap.nationsCount,
    time_span_years: snap.timeSpanYears,
    top_card_score: snap.topCardScore,
    top_card_tier: snap.topCardTier,
    top_card_key: snap.topCardKey,
    top_card_name: snap.topCardName,
    luck_rate_bp: snap.luckRateBp,
    luck_title: snap.luckTitle,
    composite_score: snap.compositeScore,
  };
}
