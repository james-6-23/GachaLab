import { describe, expect, it } from 'vitest';
import {
  birthdayFiguresOn,
  calendarDay,
  isBirthdayToday,
  todaysBirthdayFigures,
  todaysBirthdayIds,
} from '@/core/todayInHistory';
import { drawFamousPack } from '@/core/gacha';
import { identityOf, snapshot } from '@/core/person';
import { HISTORICAL_ROWS } from '@/data/historical/rows';
import { PACK_KINDS } from '@/data/packs';

describe('today in history', () => {
  it('finds figures born on a calendar day from the historical rows', () => {
    const row = HISTORICAL_ROWS.find((r) => r[5] > 0 && r[6] > 0)!;
    const figures = birthdayFiguresOn(row[5], row[6]);
    expect(figures.map((f) => f.id)).toContain(row[0]);
    for (const f of figures) {
      const src = HISTORICAL_ROWS.find((r) => r[0] === f.id)!;
      expect([src[5], src[6]]).toEqual([row[5], row[6]]);
    }
    const years = figures.map((f) => f.birthYear);
    expect(years).toEqual([...years].sort((a, b) => a - b));
  });

  it('covers most days of the year and ignores unknown days', () => {
    let covered = 0;
    for (let m = 1; m <= 12; m++) for (let d = 1; d <= 31; d++) if (birthdayFiguresOn(m, d).length) covered++;
    expect(covered).toBeGreaterThan(300);
    expect(birthdayFiguresOn(1, 0)).toEqual([]);
  });

  it('matches a historical person only on their birthday', () => {
    const row = HISTORICAL_ROWS.find((r) => r[5] > 0 && r[6] > 0)!;
    const person = snapshot(identityOf(row[0]), 240);
    const birthday = new Date(2026, row[5] - 1, row[6]);
    const otherDay = new Date(2026, row[5] - 1, row[6] === 1 ? 2 : 1);
    expect(calendarDay(birthday)).toEqual({ month: row[5], day: row[6] });
    expect(isBirthdayToday(person, birthday)).toBe(true);
    expect(isBirthdayToday(person, otherDay)).toBe(false);
    expect(isBirthdayToday({ id: row[0], historical: null }, birthday)).toBe(false);
    expect(todaysBirthdayIds(birthday).has(row[0])).toBe(true);
    expect(todaysBirthdayFigures(birthday).some((f) => f.id === row[0])).toBe(true);
  });

  it('rate-up makes famous packs draw birthday figures when the roll hits', () => {
    const kind = PACK_KINDS.famous;
    // Find a day whose figures sit in the famous regular pool.
    const probe = drawFamousPack(kind, () => 0.5, new Set());
    const boost = new Set([probe.id]);
    // rng: 1st roll picks regular pool, 2nd roll hits the rate-up, 3rd picks the candidate.
    const seq = [0.9, 0, 0, 0];
    let i = 0;
    const p = drawFamousPack(kind, () => seq[Math.min(i++, seq.length - 1)], boost);
    expect(p.id).toBe(probe.id);
  });
});
