import { describe, expect, it } from 'vitest';
import {
  RUBBING_STAR_REWARDS,
  addRubbing,
  mergeRubbings,
  nextStarNeed,
  readRubbings,
  rubbingStars,
  starString,
} from '@/core/rubbings';
import { createFreshSave, normalizeSave } from '@/core/store';
import { mergeSaveData } from '@/core/saveSync';

describe('rubbing stars', () => {
  it('maps duplicate counts to stars and next goals', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 8, 9, 20].map(rubbingStars)).toEqual([0, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    expect([0, 1, 3, 5, 8, 9].map(nextStarNeed)).toEqual([1, 2, 4, 6, 9, null]);
    expect(starString(3)).toBe('★★★☆☆');
    expect(starString(9)).toBe('★★★★★');
  });

  it('adds rubbings and pays each star-up once', () => {
    const map: Record<string, number> = {};
    const results = Array.from({ length: 10 }, () => addRubbing(map, 42));
    expect(results.map((r) => r.after)).toEqual([1, 2, 2, 3, 3, 4, 4, 4, 5, 5]);
    expect(results.reduce((sum, r) => sum + r.reward, 0)).toBe(RUBBING_STAR_REWARDS.reduce((a, b) => a + b, 0));
    expect(results[0].reward).toBe(RUBBING_STAR_REWARDS[0]);
    expect(results[2].reward).toBe(0);
    expect(map['42']).toBe(10);
  });

  it('validates and merges stored rubbings', () => {
    expect(readRubbings({ '123': 3, abc: 2, '7': -1, '8': 1.5, '9': 500 })).toEqual({ '123': 3, '9': 99 });
    expect(readRubbings(null)).toEqual({});
    expect(mergeRubbings({ '1': 2, '2': 5 }, { '1': 4, '3': 1 })).toEqual({ '1': 4, '2': 5, '3': 1 });
  });

  it('survives save normalization and cloud merge', () => {
    const local = { ...createFreshSave(), rubbings: { '100': 2 } };
    const cloud = { ...createFreshSave(), rubbings: { '100': 5, '200': 1 } };
    expect(normalizeSave(local)?.save.rubbings).toEqual({ '100': 2 });
    expect(mergeSaveData(local, cloud).rubbings).toEqual({ '100': 5, '200': 1 });
    expect(normalizeSave({ ...createFreshSave(), rubbings: undefined })?.save.rubbings).toEqual({});
  });
});
