/** Daily quest save state: dependency-free so the save store can import it without cycles. */

import type { DailyQuestSave } from '@/types/game';

export const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const DAILY_QUEST_COUNT = 3;
export type DailyQuestState = DailyQuestSave;

export function freshDailyState(day: string): DailyQuestState {
  return {
    day,
    progress: Array(DAILY_QUEST_COUNT).fill(0),
    claimed: Array(DAILY_QUEST_COUNT).fill(false),
    bonus: false,
  };
}

/** Today's state, rolling over to a fresh one when the stored day is stale. */
export function ensureDailyState(state: DailyQuestState | null | undefined, day: string): DailyQuestState {
  return state && state.day === day ? state : freshDailyState(day);
}

/** Validates a stored daily state; anything malformed becomes null (a fresh day). */
export function readDailyState(raw: unknown): DailyQuestState | null {
  const r = raw as Partial<DailyQuestState> | null;
  if (!r || typeof r !== 'object' || typeof r.day !== 'string' || !DAY_RE.test(r.day)) return null;
  const nums = Array.isArray(r.progress) ? r.progress : [];
  const flags = Array.isArray(r.claimed) ? r.claimed : [];
  return {
    day: r.day,
    progress: Array.from({ length: DAILY_QUEST_COUNT }, (_, i) =>
      Number.isSafeInteger(nums[i]) && nums[i] > 0 ? Math.min(1000, nums[i]) : 0,
    ),
    claimed: Array.from({ length: DAILY_QUEST_COUNT }, (_, i) => flags[i] === true),
    bonus: r.bonus === true,
  };
}

/** Cloud merge: the later day wins; on the same day keep the furthest progress and every claim. */
export function mergeDailyState(
  a: DailyQuestState | null | undefined,
  b: DailyQuestState | null | undefined,
): DailyQuestState | null {
  if (!a || !b) return a ?? b ?? null;
  if (a.day !== b.day) return a.day > b.day ? a : b;
  return {
    day: a.day,
    progress: a.progress.map((v, i) => Math.max(v, b.progress[i] ?? 0)),
    claimed: a.claimed.map((v, i) => v || !!b.claimed[i]),
    bonus: a.bonus || b.bonus,
  };
}
