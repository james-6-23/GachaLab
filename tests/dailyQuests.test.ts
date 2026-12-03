import { describe, expect, it } from 'vitest';
import {
  applyDailyEvent,
  canClaimBonus,
  claimBonus,
  claimQuest,
  claimableCount,
  ensureDailyState,
  freshDailyState,
  mergeDailyState,
  questsForDay,
  readDailyState,
  type DailyQuest,
} from '@/core/dailyQuests';
import { identityOf, snapshot } from '@/core/person';
import { HISTORICAL_ROWS } from '@/data/historical/rows';
import { createFreshSave, normalizeSave } from '@/core/store';
import { mergeSaveData } from '@/core/saveSync';
import type { Person } from '@/types/game';

const ordinary = (tier: number, birth = -2000): Person => ({ ...snapshot(identityOf(1), 300), tier, birth, historical: null });

describe('daily quests', () => {
  it('builds three deterministic quests per day, one from each slot', () => {
    const a = questsForDay('2026-12-03');
    expect(a).toHaveLength(3);
    expect(questsForDay('2026-12-03')).toEqual(a);
    expect(['open', 'cards']).toContain(a[0].kind);
    expect(['srPlus', 'era', 'famous', 'birthday']).toContain(a[1].kind);
    expect(['wish', 'packs']).toContain(a[2].kind);
    const days = Array.from({ length: 60 }, (_, i) => `2026-0${1 + (i % 9)}-${String(1 + (i % 28)).padStart(2, '0')}`);
    const kinds = new Set(days.flatMap((d) => questsForDay(d).map((q) => q.kind)));
    expect(kinds.size).toBeGreaterThanOrEqual(6);
  });

  it('only offers the birthday quest on days with birthday figures', () => {
    for (let d = 1; d <= 28; d++) {
      for (let m = 1; m <= 12; m++) {
        const day = `2026-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const has = HISTORICAL_ROWS.some((r) => r[5] === m && r[6] === d);
        if (!has) expect(questsForDay(day).some((q) => q.kind === 'birthday')).toBe(false);
      }
    }
  });

  it('tracks progress per quest kind and caps at the goal', () => {
    const quests: DailyQuest[] = [
      { kind: 'open', goal: 2, reward: 8, label: '' },
      { kind: 'srPlus', goal: 1, reward: 12, label: '' },
      { kind: 'packs', goal: 4, reward: 8, label: '' },
    ];
    const s = freshDailyState('2026-12-03');
    expect(applyDailyEvent(s, quests, { type: 'pack', people: [ordinary(0)], wishFocus: null })).toEqual([]);
    expect(applyDailyEvent(s, quests, { type: 'pack', people: [ordinary(0), ordinary(2)], wishFocus: null })).toEqual([0, 1]);
    expect(s.progress).toEqual([2, 1, 0]);
    applyDailyEvent(s, quests, { type: 'pack', people: [ordinary(3)], wishFocus: null });
    expect(s.progress).toEqual([2, 1, 0]);
    expect(applyDailyEvent(s, quests, { type: 'packs', count: 9 })).toEqual([2]);
    expect(s.progress[2]).toBe(4);
  });

  it('counts eras, historical figures and birthdays', () => {
    const row = HISTORICAL_ROWS.find((r) => r[5] > 0 && r[6] > 0)!;
    const famous = snapshot(identityOf(row[0]), 240);
    const date = new Date(2026, row[5] - 1, row[6]);
    const quests: DailyQuest[] = [
      { kind: 'era', era: 'ancient', goal: 3, reward: 12, label: '' },
      { kind: 'famous', goal: 1, reward: 15, label: '' },
      { kind: 'birthday', goal: 1, reward: 18, label: '' },
    ];
    const s = freshDailyState('2026-01-01');
    applyDailyEvent(s, quests, { type: 'pack', people: [ordinary(0, -3000), ordinary(0, 1950), famous], wishFocus: null, date });
    expect(s.progress).toEqual([famous.birth < -1000 ? 2 : 1, 1, 1]);
  });

  it('claims each quest once and the bonus after all three', () => {
    const quests = questsForDay('2026-12-03');
    const s = freshDailyState('2026-12-03');
    expect(claimQuest(s, quests, 0)).toBe(0);
    s.progress = quests.map((q) => q.goal);
    expect(claimableCount(s, quests)).toBe(3);
    expect(canClaimBonus(s)).toBe(false);
    quests.forEach((q, i) => expect(claimQuest(s, quests, i)).toBe(q.reward));
    expect(claimQuest(s, quests, 0)).toBe(0);
    expect(claimableCount(s, quests)).toBe(1);
    expect(claimBonus(s)).toBe(true);
    expect(claimBonus(s)).toBe(false);
    expect(claimableCount(s, quests)).toBe(0);
  });

  it('rolls over, validates and merges saved state', () => {
    const s = freshDailyState('2026-12-02');
    expect(ensureDailyState(s, '2026-12-02')).toBe(s);
    expect(ensureDailyState(s, '2026-12-03').day).toBe('2026-12-03');
    expect(readDailyState({ day: 'bad' })).toBeNull();
    expect(readDailyState({ day: '2026-12-03', progress: [2, -1, 'x'], claimed: [true], bonus: 1 })).toEqual({
      day: '2026-12-03',
      progress: [2, 0, 0],
      claimed: [true, false, false],
      bonus: false,
    });
    const a = { day: '2026-12-03', progress: [3, 0, 1], claimed: [true, false, false], bonus: false };
    const b = { day: '2026-12-03', progress: [1, 2, 1], claimed: [false, false, true], bonus: false };
    expect(mergeDailyState(a, b)).toEqual({ day: '2026-12-03', progress: [3, 2, 1], claimed: [true, false, true], bonus: false });
    expect(mergeDailyState(a, { ...b, day: '2026-12-04' })?.day).toBe('2026-12-04');
    expect(mergeDailyState(null, a)).toBe(a);
  });

  it('survives save normalization and cloud merge', () => {
    const local = { ...createFreshSave(), daily: { day: '2026-12-03', progress: [5, 0, 0], claimed: [false, false, false], bonus: false } };
    expect(normalizeSave(local)?.save.daily).toEqual(local.daily);
    const cloud = { ...createFreshSave(), daily: { day: '2026-12-03', progress: [1, 1, 0], claimed: [false, false, true], bonus: false } };
    expect(mergeSaveData(local, cloud).daily).toEqual({ day: '2026-12-03', progress: [5, 1, 0], claimed: [false, false, true], bonus: false });
    expect(normalizeSave({ ...createFreshSave(), daily: undefined })?.save.daily).toBeNull();
  });
});
