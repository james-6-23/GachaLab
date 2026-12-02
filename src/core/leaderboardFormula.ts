export type LeaderboardBoardId = 'composite' | 'cards' | 'famous' | 'topCard' | 'luck';

/** Minimum collected cards required to appear on the Luck Rate leaderboard. */
export const LUCK_MIN_CARDS = 20;

export interface CompositeScoreInput {
  level: number;
  totalCards: number;
  historicalUnique: number;
  urCount: number;
  ssrCount: number;
  srCount: number;
  litRegions: number;
  nationsCount: number;
  topCardScore: number;
}

/**
 * Deterministic composite score formula — shared across client, SQLite server,
 * and Postgres trigger `private.compute_composite_score(...)`.
 */
export function computeCompositeScore(input: CompositeScoreInput): number {
  const raw =
    Math.max(1, Math.trunc(input.level)) * 120 +
    Math.max(0, Math.trunc(input.totalCards)) * 10 +
    Math.max(0, Math.trunc(input.historicalUnique)) * 80 +
    Math.max(0, Math.trunc(input.urCount)) * 300 +
    Math.max(0, Math.trunc(input.ssrCount)) * 80 +
    Math.max(0, Math.trunc(input.srCount)) * 15 +
    Math.max(0, Math.trunc(input.litRegions)) * 60 +
    Math.max(0, Math.trunc(input.nationsCount)) * 15 +
    Math.max(0, Math.trunc(input.topCardScore)) * 2;
  return Math.max(0, Math.min(2_000_000_000, Math.trunc(raw)));
}

export function formatLuckBp(bp: number): string {
  return `${(Math.max(0, bp) / 100).toFixed(2)}%`;
}
