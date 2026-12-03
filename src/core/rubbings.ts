/**
 * 拓片升星: every duplicate of a historical figure adds a rubbing; rubbings
 * accumulate into up to five stars on that figure's cards.
 * Dependency-free so the save store can import it without cycles.
 */

/** Cumulative duplicate rubbings needed for ★1..★5. */
export const RUBBING_STAR_STEPS = [1, 2, 4, 6, 9] as const;
export const RUBBING_MAX_STARS = RUBBING_STAR_STEPS.length;
/** Chronicles granted on reaching ★1..★5 (on top of the usual duplicate bonus). */
export const RUBBING_STAR_REWARDS = [5, 8, 12, 16, 25] as const;
/** Stars from which the card gets a gilded frame. */
export const RUBBING_GILD_STARS = 3;
const RUBBING_CAP = 99;

export type RubbingMap = Record<string, number>;

export function rubbingStars(count: number): number {
  let stars = 0;
  for (const need of RUBBING_STAR_STEPS) if (count >= need) stars++;
  return stars;
}

/** Total rubbings needed for the next star, or null once maxed. */
export function nextStarNeed(count: number): number | null {
  return RUBBING_STAR_STEPS.find((need) => count < need) ?? null;
}

export function rubbingCountOf(map: RubbingMap | null | undefined, id: number): number {
  return map?.[String(id)] ?? 0;
}

export interface RubbingResult {
  count: number;
  before: number;
  after: number;
  /** Chronicles earned by star-ups in this step (0 if no star was gained). */
  reward: number;
}

/** Adds one rubbing for a historical figure in place. */
export function addRubbing(map: RubbingMap, id: number): RubbingResult {
  const key = String(id);
  const prev = map[key] ?? 0;
  const count = Math.min(RUBBING_CAP, prev + 1);
  map[key] = count;
  const before = rubbingStars(prev);
  const after = rubbingStars(count);
  let reward = 0;
  for (let s = before; s < after; s++) reward += RUBBING_STAR_REWARDS[s];
  return { count, before, after, reward };
}

/** Validates stored rubbings: numeric ids only, positive integer counts. */
export function readRubbings(raw: unknown): RubbingMap {
  if (!raw || typeof raw !== 'object') return {};
  const out: RubbingMap = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d{1,16}$/.test(key) || !Number.isSafeInteger(value) || (value as number) <= 0) continue;
    out[key] = Math.min(RUBBING_CAP, value as number);
  }
  return out;
}

export function mergeRubbings(a: RubbingMap | null | undefined, b: RubbingMap | null | undefined): RubbingMap {
  const out: RubbingMap = { ...(a ?? {}) };
  for (const [key, value] of Object.entries(b ?? {})) out[key] = Math.max(out[key] ?? 0, value);
  return out;
}

export function starString(stars: number): string {
  const n = Math.max(0, Math.min(RUBBING_MAX_STARS, stars));
  return '★'.repeat(n) + '☆'.repeat(RUBBING_MAX_STARS - n);
}
