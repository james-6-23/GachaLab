import type { MarketChoiceState, Person } from '@/types/game';
import { getCardMeta, type CardMeta } from '@/core/collections';
import { pick } from '@/core/rng';
import { REGIONS } from '@/data/world';
import { packKind, shelfOf } from '@/data/packs';

/* ---------- 1. Chronicles Currency & Targeted Workshop ---------- */

const CHRONICLE_BY_TIER = [1, 2, 4, 8, 16] as const;

/**
 * Chronicles distilled when collecting a card.
 * Duplicate historical figures yield an extra +6 "historical rubbing" bonus.
 */
export function chroniclesForCard(tier: number, duplicateHistorical = false): number {
  const base = CHRONICLE_BY_TIER[Math.max(0, Math.min(4, tier))] ?? 1;
  return base + (duplicateHistorical ? 6 : 0);
}

export interface WorkshopOffer {
  packKey: string;
  cost: number;
  category: 'era' | 'culture';
  tag: string;
}

export const CHRONICLE_WORKSHOP: readonly WorkshopOffer[] = [
  // Era-targeted packs
  { packKey: 'ancient:3', cost: 16, category: 'era', tag: '远古时代' },
  { packKey: 'antiquity:3', cost: 16, category: 'era', tag: '古典时代' },
  { packKey: 'medieval:3', cost: 16, category: 'era', tag: '中世纪' },
  { packKey: 'earlymodern:3', cost: 16, category: 'era', tag: '近代风云' },
  { packKey: 'modern:3', cost: 16, category: 'era', tag: '现代群像' },
  // Civilization & celebrity-targeted packs
  { packKey: 'cnRare:3', cost: 24, category: 'culture', tag: '华夏定向' },
  { packKey: 'egRare:3', cost: 24, category: 'culture', tag: '古埃及法老' },
  { packKey: 'grRare:3', cost: 24, category: 'culture', tag: '古希腊群星' },
  { packKey: 'jpRare:3', cost: 24, category: 'culture', tag: '东瀛定向' },
  { packKey: 'inRare:3', cost: 24, category: 'culture', tag: '南亚定向' },
  { packKey: 'genius:5', cost: 22, category: 'culture', tag: '高智商定向' },
  { packKey: 'famous:1', cost: 40, category: 'culture', tag: '必出名人' },
  { packKey: 'mega:10', cost: 48, category: 'culture', tag: '十连稀有' },
  { packKey: 'goldFamous:1', cost: 75, category: 'culture', tag: 'SSR/UR 名人' },
];

/* ---------- 2. Market Pick-1-of-3 Strategic Choice ---------- */

const PICK3_COUNTRY_POOL = [
  'cnRare:3',
  'egRare:3',
  'grRare:3',
  'jpRare:3',
  'frRare:3',
  'itRare:3',
  'gbRare:3',
  'usRare:3',
  'inRare:3',
  'deRare:3',
] as const;

const PICK3_THEME_POOL = [
  'ancient:3',
  'antiquity:3',
  'medieval:3',
  'earlymodern:3',
  'modern:3',
  'genius:5',
  'warrior:5',
  'elder:5',
  'beauty:5',
] as const;

const PICK3_HIGH_POOL = [
  'famous:1',
  'asiaFamous:1',
  'europeFamous:1',
  'americasFamous:1',
  'superRare:1',
  'mega:10',
] as const;

export const PICK3_SLOT_TAGS = ['稀有国家', '时代主题', '高阶名人'] as const;

export function rollPick3Options(rng: () => number = Math.random): [string, string, string] {
  return [
    pick([...PICK3_COUNTRY_POOL], rng),
    pick([...PICK3_THEME_POOL], rng),
    pick([...PICK3_HIGH_POOL], rng),
  ];
}

export function ensurePick3ForSlot(
  current: MarketChoiceState | null | undefined,
  slot: string,
  rng: () => number = Math.random,
): MarketChoiceState {
  if (current && current.slot === slot && current.options.length === 3) return current;
  return {
    slot,
    options: rollPick3Options(rng),
    picked: null,
  };
}

export function packTierOfKey(key: string): number {
  const shelf = shelfOf(key);
  if (shelf === 'gold') return 3;
  if (shelf === 'purple') return 2;
  if (shelf === 'blue') return 1;
  return 0;
}

export function packDisplayName(key: string): string {
  return packKind(key).name;
}

/* ---------- 3. Wish Resonance Gameplay ---------- */

export interface WishThemeDef {
  id: string;
  name: string;
  subtitle: string;
  kinds: readonly string[];
}

export const WISH_THEMES: readonly WishThemeDef[] = [
  {
    id: 'heal',
    name: '安康长寿',
    subtitle: '病痛消散 · 体魄强健 · 岁岁平安',
    kinds: ['heal', 'care', 'longLife', 'strength'],
  },
  {
    id: 'family',
    name: '家国团聚',
    subtitle: '亲友相伴 · 故土归途 · 岁月静好',
    kinds: ['familyLives', 'stayTogether', 'returnHome', 'quiet'],
  },
  {
    id: 'harvest',
    name: '烟火温饱',
    subtitle: '衣食无忧 · 丰收安居 · 童年欢愉',
    kinds: ['food', 'shelter', 'money', 'growUp', 'play'],
  },
  {
    id: 'explore',
    name: '远方求知',
    subtitle: '求索真理 · 远行看海 · 精进技艺',
    kinds: ['learn', 'seeFuture', 'skill'],
  },
  {
    id: 'legacy',
    name: '青史留名',
    subtitle: '历史名人 · 功业传世 · 薪火相承',
    kinds: ['recognition', 'famous'],
  },
];

const WISH_THEME_BY_ID = new Map(WISH_THEMES.map((t) => [t.id, t]));

export function getWishTheme(focusId: string | null | undefined): WishThemeDef | null {
  if (!focusId) return null;
  return WISH_THEME_BY_ID.get(focusId) ?? null;
}

export function matchesWishTheme(
  card: Pick<Person, 'wishKind' | 'historical'> | Pick<CardMeta, 'wishKind' | 'historical'>,
  focusId: string | null | undefined,
): boolean {
  const theme = getWishTheme(focusId);
  if (!theme) return false;
  if (theme.id === 'legacy' && card.historical) return true;
  return !!card.wishKind && theme.kinds.includes(card.wishKind);
}

/* ---------- 4. World Civilization Map Heatmap ---------- */

export interface WorldRegionStat {
  region: string;
  count: number;
  famousCount: number;
  highestTier: number;
  heat: number; // 0..1 normalized
  topNations: Array<{ nation: string; count: number }>;
  bestCardKey: string | null;
  sampleKeys: string[];
}

export interface WorldMapData {
  regions: WorldRegionStat[];
  byRegion: Record<string, WorldRegionStat>;
  litRegions: number;
  totalRegions: number;
  totalCards: number;
  maxRegionCount: number;
}

export function computeWorldMap(keys: string[]): WorldMapData {
  const buckets = new Map<
    string,
    {
      cards: CardMeta[];
      famousCount: number;
      highestTier: number;
      nations: Map<string, number>;
    }
  >();
  for (const r of REGIONS) {
    buckets.set(r, { cards: [], famousCount: 0, highestTier: -1, nations: new Map() });
  }

  let totalCards = 0;
  for (const key of keys) {
    const m = getCardMeta(key);
    if (!m) continue;
    totalCards++;
    const b = buckets.get(m.region);
    if (!b) continue;
    b.cards.push(m);
    if (m.historical) b.famousCount++;
    if (m.tier > b.highestTier) b.highestTier = m.tier;
    if (m.nation) b.nations.set(m.nation, (b.nations.get(m.nation) ?? 0) + 1);
  }

  let maxRegionCount = 0;
  for (const b of buckets.values()) {
    if (b.cards.length > maxRegionCount) maxRegionCount = b.cards.length;
  }

  const regions: WorldRegionStat[] = REGIONS.map((region) => {
    const b = buckets.get(region)!;
    const sortedCards = b.cards
      .slice()
      .sort((a, c) => Number(c.historical) - Number(a.historical) || c.tier - a.tier || c.score - a.score);
    const topNations = [...b.nations.entries()]
      .sort((a, c) => c[1] - a[1])
      .slice(0, 4)
      .map(([nation, count]) => ({ nation, count }));
    return {
      region,
      count: b.cards.length,
      famousCount: b.famousCount,
      highestTier: b.highestTier,
      heat: maxRegionCount > 0 && b.cards.length > 0 ? Math.max(0.18, b.cards.length / maxRegionCount) : 0,
      topNations,
      bestCardKey: sortedCards[0]?.key ?? null,
      sampleKeys: sortedCards.slice(0, 6).map((c) => c.key),
    };
  });

  const byRegion = Object.fromEntries(regions.map((r) => [r.region, r]));
  const litRegions = regions.filter((r) => r.count > 0).length;

  return {
    regions,
    byRegion,
    litRegions,
    totalRegions: REGIONS.length,
    totalCards,
    maxRegionCount,
  };
}
