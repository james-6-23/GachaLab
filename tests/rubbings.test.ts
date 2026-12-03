import { describe, expect, it } from 'vitest';
import {
  RUBBING_STAR_REWARDS,
  addRubbing,
  mergeRubbings,
  nextStarNeed,
  readRubbings,
  rubbingScoreBonus,
  rubbingStars,
  rubbingTotals,
  starString,
} from '@/core/rubbings';
import { computeTrophyStates } from '@/core/progression';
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

describe('rubbing score bonus & trophies', () => {
  it('shows a percentage bonus per star, rounded up, never touching ★0', () => {
    expect(rubbingScoreBonus(120, 0)).toBe(0);
    expect(rubbingScoreBonus(120, 1)).toBe(3); // 2.4 -> 3
    expect(rubbingScoreBonus(120, 3)).toBe(8); // 7.2 -> 8
    expect(rubbingScoreBonus(150, 1)).toBe(3); // exactly 3, no float creep
    expect(rubbingScoreBonus(120, 5)).toBe(12);
    expect(rubbingScoreBonus(120, 9)).toBe(12); // capped at ★5
    expect(rubbingScoreBonus(10, 1)).toBe(1); // at least +1
    expect(rubbingScoreBonus(0, 5)).toBe(0);
  });

  it('counts rubbings and figures per star level', () => {
    expect(rubbingTotals({ '1': 1, '2': 4, '3': 9, '4': 2 })).toEqual({ total: 16, star1: 4, star3: 2, star5: 1 });
    expect(rubbingTotals(undefined)).toEqual({ total: 0, star1: 0, star3: 0, star5: 0 });
  });

  it('feeds the rubbing trophy tracks from save.rubbings', () => {
    const save = { ...createFreshSave(), rubbings: { '1': 9, '2': 4, '3': 1, '4': 1, '5': 1, '6': 1, '7': 1, '8': 1, '9': 1, '10': 1, '11': 1 } };
    const byId = new Map(computeTrophyStates(save, 1).map((s) => [s.track.id, s]));
    expect(byId.get('rubbing')?.value).toBe(22);
    expect(byId.get('rubbing')?.reached).toBe(1);
    expect(byId.get('starUp')?.value).toBe(11);
    expect(byId.get('starUp')?.reached).toBe(2);
    expect(byId.get('gilded')?.value).toBe(2);
    expect(byId.get('prism')?.value).toBe(1);
    expect(byId.get('prism')?.reached).toBe(1);
  });
});
