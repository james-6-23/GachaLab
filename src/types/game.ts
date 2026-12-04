import type { ActiveBlessing } from '@/core/blessings';

export type LocaleCode = 'en' | 'zh' | 'zh-Hant';

export type RarityKey = 'N' | 'R' | 'SR' | 'SSR' | 'UR';

export interface RarityDef {
  key: RarityKey;
  threshold: number;
  label: string;
  rank: string;
  short: string;
}

export interface AttributeDef {
  name: string;
  multiplier: bigint;
  offset: bigint;
  _g?: number;
}

export interface AttributeValue {
  name: string;
  score: number;
  rank: number;
  scoreRank?: number;
  tier: number;
}

export interface AbilityDef {
  seed: number;
  name: string;
  description: string;
  examples?: string;
  since?: number;
  until?: number;
  minAge?: number;
  multiplier: bigint;
  offset: bigint;
  _g?: number;
}

export interface AbilityTag {
  i: number;
  rank: number;
  tier: number;
  early?: boolean;
}

export interface WishEntry {
  text: string;
  kind: string;
  goal: string;
  id: number;
  common?: boolean;
}

export interface HistoricalInfo {
  title: string;
  category: string;
  categoryIndex: number;
  occupation: string;
  country: string;
  qid: string;
  tags?: AbilityTag[];
  birthDetail?: number;
  birthDay?: number;
  looks?: number | null;
  happiness?: number | null;
  living?: boolean;
}

export interface Identity {
  id: number;
  name: string;
  female: boolean;
  birth: number;
  month: number;
  birthMonth: number;
  birthPeriod?: number;
  region: string;
  place: string;
  profile: string;
  life: number | null;
  maxAge: number;
  role?: string;
  historical?: HistoricalInfo | null;
}

export interface Person extends Identity {
  nation: string;
  era: string;
  year: number;
  age: number;
  remaining: number | null;
  wish?: string;
  wishKind?: string;
  wishId: number;
  attributes: AttributeValue[];
  tags: AbilityTag[];
  x: number;
  score: number;
  tier: number;
  art: string;
}

export type ShelfCategory = 'normal' | 'blue' | 'purple' | 'gold';

export interface PackFilter {
  profiles?: string[] | null;
  places?: string[] | null;
  countries?: string[] | null;
  from?: number | null;
  to?: number | null;
  age?: [number, number];
  female?: boolean;
  test?: (p: Person) => boolean;
}

export interface FamousPackConfig {
  regularTiers: number[];
  urChance: number;
}

export interface PackKind {
  name: string;
  groups: number[] | null;
  weights?: number[];
  lon?: number | null;
  sky?: string;
  filter?: PackFilter;
  shelf?: ShelfCategory;
  region?: string | null;
  famous?: FamousPackConfig;
  ad?: string;
}

export interface DramaState {
  left: number[];
  targets: number[];
  queue: string[];
}

export interface PendingCardRef {
  key: string;
  wishId: number;
  queue: string[];
  tier: number;
}

export interface PendingPack {
  cards: string[];
  queue: string[];
  name?: string;
  wishId: number;
  pack: string;
  rest?: PendingCardRef[];
}

export interface MarketState {
  slot: string;
  offers: string[];
  claimed: number[];
  goldClaimLevel: number;
  baseAt: number;
}

export interface MarketChoiceState {
  slot: string;
  options: string[];
  picked: number | null;
}

export interface LevelState {
  lv: number;
  charge: number;
  tints: number[];
}

export interface PityState {
  off: boolean;
  boost: number;
}

export interface PityCycleState {
  sinceSR: number;
  sinceSSR: number;
}

export interface TrophySave {
  seen: Record<string, number>;
  n: Record<string, number>;
  legacy?: Record<string, number>;
  kinds: string[];
  day: string;
}

export interface SaveData {
  gallery: import('../core/exhibitions').Gallery;
  keys: string[];
  favorites: string[];
  wishHistory: number[];
  cardWishes: Record<string, number>;
  pending: PendingPack | null;
  draws: number;
  sound: boolean;
  guideSeen: boolean;
  drama: DramaState;
  packs: Record<string, number>;
  currentPack: string;
  market: MarketState | null;
  gifted: string[];
  pastLives: Record<string, string>;
  nameOverrides: Record<string, string>;
  freeUsed: string[];
  giftDay: { day: string; count: number } | null;
  trophy: TrophySave;
  level: LevelState;
  parked: Record<string, PendingPack>;
  baseLimited: boolean;
  chests: number;
  pity: PityState;
  pitySR: PityState;
  urPity: number;
  pityCycle: PityCycleState;
  claimedRewards: string[];
  chronicles: number;
  wishFocus: string | null;
  wishResonated: number;
  marketChoice: MarketChoiceState | null;
  daily: DailyQuestSave | null;
  /** Duplicate rubbings per historical figure id (拓片升星). */
  rubbings: Record<string, number>;
  /** Active non-stacking Chronicle blessing rolled from the Blessing Sprite. */
  blessing: ActiveBlessing | null;
}

export interface DailyQuestSave {
  /** Local calendar day, `YYYY-MM-DD`. */
  day: string;
  progress: number[];
  claimed: boolean[];
  bonus: boolean;
}

export interface TrophyStats {
  tiers: number[];
  attr: number[];
  famous: number;
  old: number;
  now: number;
  elders: number;
  century: number;
  babies: number;
  gifted: number;
  genius: number;
  peak: number;
  hex: number;
  total: number;
  places: number;
  placeMax: number;
  eraMin: number;
  roles: number;
  talents: number;
}

export interface TrophyTrack {
  id: string;
  name: string;
  retired?: boolean;
  goal: (n: number) => string;
  steps: Array<[number, number]>;
  value: (s: TrophyStats) => number;
}

export interface TrophyState {
  track: TrophyTrack;
  value: number;
  reached: number;
  done: boolean;
  level: number;
  target: number;
  ratio: number;
}

export type ScreenName = 'home' | 'result' | 'binder' | 'market' | 'trophy' | 'workshop' | 'leaderboard';
