import type { Person } from '@/types/game';
import { plainTitle } from '@/core/person';
import { HISTORICAL_ROWS, retiredHistoricalIds } from '@/data/historical/rows';

/** Extra Chronicles for collecting a figure on their birthday. */
export const BIRTHDAY_CHRONICLE_BONUS = 10;
/** Chance that a famous pack draws from today's birthday figures (when its pool has any). */
export const BIRTHDAY_RATE_UP = 0.15;

export interface BirthdayFigure {
  id: number;
  name: string;
  originalName: string;
  title: string;
  place: string;
  /** Astronomical year (0 = 1 BC), matching Identity.birth. */
  birthYear: number;
  deathYear: number | null;
}

// Historical rows: [id, name, category, title, birthMonth, birthCalendarMonth, birthDay, deathMonth, ..., place(9), ..., originalName(16)]
const ROW = { id: 0, name: 1, title: 3, birthMonth: 4, month: 5, day: 6, deathMonth: 7, place: 9, originalName: 16 } as const;

const cache = new Map<string, BirthdayFigure[]>();

export function calendarDay(date: Date = new Date()): { month: number; day: number } {
  return { month: date.getMonth() + 1, day: date.getDate() };
}

/** Historical figures with a recorded birthday on the given calendar day, oldest first. */
export function birthdayFiguresOn(month: number, day: number): BirthdayFigure[] {
  const key = `${month}-${day}`;
  let list = cache.get(key);
  if (!list) {
    list = HISTORICAL_ROWS.filter(
      (row) => row[ROW.month] === month && row[ROW.day] === day && !retiredHistoricalIds.has(row[ROW.id]),
    )
      .map((row) => ({
        id: row[ROW.id] as number,
        name: String(row[ROW.name]),
        originalName: String(row[ROW.originalName] ?? row[ROW.name]),
        title: plainTitle(row[ROW.title]),
        place: String(row[ROW.place] ?? ''),
        birthYear: Math.floor(row[ROW.birthMonth] / 12),
        deathYear: row[ROW.deathMonth] === null ? null : Math.floor(row[ROW.deathMonth] / 12),
      }))
      .sort((a, b) => a.birthYear - b.birthYear);
    cache.set(key, list);
  }
  return list;
}

export function todaysBirthdayFigures(date: Date = new Date()): BirthdayFigure[] {
  const { month, day } = calendarDay(date);
  return birthdayFiguresOn(month, day);
}

const idCache = new Map<string, ReadonlySet<number>>();

export function todaysBirthdayIds(date: Date = new Date()): ReadonlySet<number> {
  const { month, day } = calendarDay(date);
  const key = `${month}-${day}`;
  let ids = idCache.get(key);
  if (!ids) {
    ids = new Set(birthdayFiguresOn(month, day).map((f) => f.id));
    idCache.set(key, ids);
  }
  return ids;
}

export function isBirthdayToday(person: Pick<Person, 'id' | 'historical'>, date: Date = new Date()): boolean {
  return !!person.historical && todaysBirthdayIds(date).has(person.id);
}
