import type { Person } from '@/types/game';
import { ERA_DEFS } from '@/core/collections';
import { matchesWishTheme } from '@/core/gameplay';
import { birthdayFiguresOn, isBirthdayToday } from '@/core/todayInHistory';
import { DAILY_QUEST_COUNT, DAY_RE, type DailyQuestState } from '@/core/dailyQuestState';

export * from '@/core/dailyQuestState';

/** Extra reward once all three daily quests are claimed. */
export const DAILY_BONUS_PACK = 'famous:1';

export type DailyQuestKind = 'open' | 'cards' | 'srPlus' | 'era' | 'famous' | 'birthday' | 'wish' | 'packs';

export interface DailyQuest {
  kind: DailyQuestKind;
  goal: number;
  /** Chronicles granted on claim. */
  reward: number;
  label: string;
  hint?: string;
  era?: (typeof ERA_DEFS)[number]['id'];
}

export type DailyQuestEvent =
  | { type: 'pack'; people: Person[]; wishFocus: string | null; date?: Date }
  | { type: 'packs'; count: number };


function seededRng(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pickOne = <T,>(list: readonly T[], rng: () => number): T => list[Math.floor(rng() * list.length)];

function eraQuest(rng: () => number): DailyQuest {
  const era = pickOne(ERA_DEFS, rng);
  // Basic packs lean ancient; the two youngest eras show up about half as often.
  const goal = era.id === 'earlymodern' || era.id === 'modern' ? 3 : 5;
  return {
    kind: 'era',
    era: era.id,
    goal,
    reward: 12,
    label: `收录 ${goal} 位${era.label}人物`,
    hint: '史料工坊可定向兑换时代包',
  };
}

/**
 * The day's three quests: one volume goal, one collection goal and one feature goal.
 * Pure function of the day string, so every device shows the same set.
 */
export function questsForDay(day: string): DailyQuest[] {
  const rng = seededRng(`daily:${day}`);
  const m = DAY_RE.exec(day);
  const hasBirthdays = !!m && birthdayFiguresOn(Number(m[2]), Number(m[3])).length > 0;

  const volume: DailyQuest[] = [
    { kind: 'open', goal: 10, reward: 8, label: '开启 10 包' },
    { kind: 'open', goal: 15, reward: 10, label: '开启 15 包' },
    { kind: 'cards', goal: 25, reward: 8, label: '收录 25 张卡' },
  ];
  const collection: Array<() => DailyQuest> = [
    () => ({ kind: 'srPlus', goal: 1, reward: 12, label: '开出 1 张 SR 或以上' }),
    () => eraQuest(rng),
    () => ({ kind: 'famous', goal: 1, reward: 15, label: '收录 1 位历史名人', hint: '名人包必出历史名人' }),
  ];
  if (hasBirthdays) {
    collection.push(() => ({
      kind: 'birthday',
      goal: 1,
      reward: 18,
      label: '收录 1 位今日寿星',
      hint: '名人类卡包中今日寿星出现率提升',
    }));
  }
  const feature: DailyQuest[] = [
    { kind: 'wish', goal: 2, reward: 10, label: '心愿共鸣命中 2 次', hint: '需先在工坊开启心愿共鸣' },
    { kind: 'packs', goal: 4, reward: 8, label: '在市场或工坊获取卡包 4 次' },
  ];
  return [pickOne(volume, rng), pickOne(collection, rng)(), pickOne(feature, rng)];
}

function increment(quest: DailyQuest, event: DailyQuestEvent): number {
  if (event.type === 'packs') return quest.kind === 'packs' ? Math.max(0, Math.floor(event.count)) : 0;
  const { people, wishFocus, date } = event;
  switch (quest.kind) {
    case 'open':
      return 1;
    case 'cards':
      return people.length;
    case 'srPlus':
      return people.filter((p) => p.tier >= 2).length;
    case 'era': {
      const def = ERA_DEFS.find((e) => e.id === quest.era);
      return def ? people.filter((p) => def.match(p.birth)).length : 0;
    }
    case 'famous':
      return people.filter((p) => !!p.historical).length;
    case 'birthday':
      return people.filter((p) => isBirthdayToday(p, date)).length;
    case 'wish':
      return wishFocus ? people.filter((p) => matchesWishTheme(p, wishFocus)).length : 0;
    case 'packs':
      return 0;
  }
}

/** Applies an event in place; returns indices of quests that just reached their goal. */
export function applyDailyEvent(state: DailyQuestState, quests: DailyQuest[], event: DailyQuestEvent): number[] {
  const done: number[] = [];
  quests.forEach((quest, i) => {
    const before = state.progress[i] ?? 0;
    if (before >= quest.goal) return;
    const add = increment(quest, event);
    if (add <= 0) return;
    state.progress[i] = Math.min(quest.goal, before + add);
    if (state.progress[i] >= quest.goal) done.push(i);
  });
  return done;
}

export const isQuestComplete = (state: DailyQuestState, quests: DailyQuest[], i: number): boolean =>
  (state.progress[i] ?? 0) >= quests[i].goal;

export const canClaimQuest = (state: DailyQuestState, quests: DailyQuest[], i: number): boolean =>
  isQuestComplete(state, quests, i) && !state.claimed[i];

export const canClaimBonus = (state: DailyQuestState): boolean =>
  !state.bonus && state.claimed.length === DAILY_QUEST_COUNT && state.claimed.every(Boolean);

export function claimableCount(state: DailyQuestState, quests: DailyQuest[]): number {
  return quests.filter((_, i) => canClaimQuest(state, quests, i)).length + (canClaimBonus(state) ? 1 : 0);
}

/** Marks a quest claimed and returns its Chronicle reward (0 if it was not claimable). */
export function claimQuest(state: DailyQuestState, quests: DailyQuest[], i: number): number {
  if (!quests[i] || !canClaimQuest(state, quests, i)) return 0;
  state.claimed[i] = true;
  return quests[i].reward;
}

export function claimBonus(state: DailyQuestState): boolean {
  if (!canClaimBonus(state)) return false;
  state.bonus = true;
  return true;
}
