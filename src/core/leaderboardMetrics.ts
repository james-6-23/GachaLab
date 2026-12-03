import type { SaveData } from '@/types/game';
import { DAILY_QUEST_COUNT, questsForDay } from '@/core/dailyQuests';
import { computePersonalArchiveStats } from '@/core/gameplay';
import {
  LUCK_MIN_CARDS,
  computeCompositeScore,
  formatLuckBp,
  type CompositeScoreInput,
  type LeaderboardBoardId,
} from '@/core/leaderboardFormula';
import { dayKey } from '@/core/progression';
import { todaysBirthdayFigures } from '@/core/todayInHistory';

export { LUCK_MIN_CARDS, computeCompositeScore, formatLuckBp };
export type { CompositeScoreInput, LeaderboardBoardId };

export interface LeaderboardTaskProgress {
  /** Calendar day evaluated (YYYY-MM-DD). */
  day: string;
  /** Number of today's birthday figures owned by the player. */
  birthdayDone: number;
  /** Total birthday figures on `day` (0 if none recorded for that date). */
  birthdayTotal: number;
  /** True when birthdayTotal > 0 and birthdayDone >= birthdayTotal. */
  birthdayComplete: boolean;
  /** Number of daily quests completed on `day` (0..3). */
  dailyDone: number;
  /** Total daily quests per day (3). */
  dailyTotal: number;
  /** True when the daily bonus pack has been claimed on `day`. */
  dailyBonus: boolean;
  /** True when dailyBonus is claimed or dailyDone >= dailyTotal. */
  dailyComplete: boolean;
}

export function computeDailyTaskProgress(data: SaveData, date: Date = new Date()): LeaderboardTaskProgress {
  const day = dayKey(date);
  const figures = todaysBirthdayFigures(date);
  const ownedIds = new Set<number>();
  for (const key of data.keys) {
    const id = Number(key.split(':')[0]);
    if (Number.isFinite(id)) ownedIds.add(id);
  }
  const birthdayTotal = figures.length;
  const birthdayDone = figures.filter((f) => ownedIds.has(f.id)).length;
  const birthdayComplete = birthdayTotal > 0 && birthdayDone >= birthdayTotal;

  const quests = questsForDay(day);
  const dailyTotal = DAILY_QUEST_COUNT;
  let dailyDone = 0;
  let dailyBonus = false;
  if (data.daily && data.daily.day === day) {
    dailyBonus = Boolean(data.daily.bonus);
    const completed = quests.filter((q, i) => (data.daily!.progress[i] ?? 0) >= q.goal).length;
    dailyDone = dailyBonus ? dailyTotal : Math.min(dailyTotal, completed);
  }
  const dailyComplete = dailyBonus || dailyDone >= dailyTotal;

  return {
    day,
    birthdayDone,
    birthdayTotal,
    birthdayComplete,
    dailyDone,
    dailyTotal,
    dailyBonus,
    dailyComplete,
  };
}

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
