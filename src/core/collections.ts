import type { Person } from '@/types/game';
import { I18N, tr } from '@/core/i18n';
import { PRESENT_MONTH } from '@/core/rng';
import { loadPerson, personKey } from '@/core/person';
import { RARITIES, ATTRIBUTES } from '@/data/abilities';
import { HISTORICAL_ROWS, historicalById, retiredHistoricalIds } from '@/data/historical/rows';
import { NAME_LATIN } from '@/data/names';
import { packKind } from '@/data/packs';

export interface CelebrityEntry {
  id: number;
  name: string;
  originalName: string;
  categoryIndex: number;
  title: string;
  birthYear: number;
  deathYear: number | null;
  place: string;
  region: string;
  country: string;
  collectedKey: string | null;
}

export interface CelebrityChapter {
  id: string;
  name: string;
  subtitle: string;
  packHint: string;
  entries: CelebrityEntry[];
  collected: number;
  total: number;
}

interface ChapterDef {
  id: string;
  name: string;
  subtitle: string;
  packHint: string;
  match: (row: any[], birthYear: number) => boolean;
}

const CHINA_CODES = new Set(['CN', 'TW', 'HK', 'MO']);

const CHAPTER_DEFS: ChapterDef[] = [
  {
    id: 'pharaohs',
    name: '古埃及法老',
    subtitle: '尼罗河畔的太阳神之子',
    packHint: '埃及包 / 非洲包 / 名人包',
    match: (row) => String(row[3] || '').includes('法老'),
  },
  {
    id: 'greek',
    name: '古希腊群星',
    subtitle: '爱琴海边的哲人、诗人与英雄',
    packHint: '希腊包 / 古代包 / 欧洲名人包',
    match: (row, birthYear) => row[11] === 'GR' && birthYear < 500,
  },
  {
    id: 'china-ancient',
    name: '华夏历代群英',
    subtitle: '从春秋诸子到明清风流人物',
    packHint: '中国包 / 亚洲名人包',
    match: (row, birthYear) => CHINA_CODES.has(row[11]) && birthYear < 1912,
  },
  {
    id: 'scientists',
    name: '科学先驱',
    subtitle: '推动人类认知边界的头脑',
    packHint: '天才包 / 名人包',
    match: (row) => row[2] === 0,
  },
  {
    id: 'philosophers',
    name: '思想与哲学',
    subtitle: '追问存在与意义的智者',
    packHint: '古代包 / 名人包',
    match: (row) => row[2] === 1,
  },
  {
    id: 'rulers',
    name: '帝王与领袖',
    subtitle: '改写疆域与历史的执政者',
    packHint: '国家包 / 黄金名人包',
    match: (row) => row[2] === 2,
  },
  {
    id: 'generals',
    name: '世界名将',
    subtitle: '沙场运筹的军事统帅',
    packHint: '战士包 / 名人包',
    match: (row) => row[2] === 3,
  },
  {
    id: 'statesmen',
    name: '名臣与重臣',
    subtitle: '维系王朝与变法图强的辅弼',
    packHint: '国家包 / 名人包',
    match: (row) => row[2] === 4,
  },
  {
    id: 'religion',
    name: '精神与宗教导师',
    subtitle: '塑造信仰与文化传统的先知',
    packHint: '远古包 / 古代包 / 名人包',
    match: (row) => row[2] === 5,
  },
  {
    id: 'culture',
    name: '文史艺体群芳',
    subtitle: '作家、画家、音乐家与时代传奇',
    packHint: '美人包 / 现代包 / 名人包',
    match: (row) => row[2] === 6,
  },
];

// Lightweight memoized summary per card key so Atlas, Theme Albums, Timeline, and Contemporaries are instant.
export interface CardMeta {
  key: string;
  id: number;
  name: string;
  originalName: string;
  birth: number;
  birthMonth: number;
  endMonth: number;
  month: number; // 0..11
  year: number;
  age: number;
  life: number | null;
  tier: number;
  score: number;
  region: string;
  place: string;
  nation: string;
  era: string;
  role: string;
  wish: string;
  wishKind: string;
  historical: boolean;
  attrScores: number[];
  /** Unified sort values for Binder ([...6 attributes, lifespan]) — avoids duplicate loadPerson parsing. */
  sortValues: number[];
  /** Pre-lowercased searchable text blob covering name, English name, place, era, role, and wish. */
  searchText: string;
}

const cardMetaCache = new Map<string, CardMeta>();

export function clearCardMetaCache(): void {
  cardMetaCache.clear();
}

export function getCardMeta(key: string): CardMeta | null {
  let meta = cardMetaCache.get(key);
  if (meta) return meta;
  try {
    const p = loadPerson(key);
    const attrScores = p.attributes.map((a) => a.score);
    const histRow = p.historical ? historicalById.get(p.id) : null;
    const originalName = histRow?.[16] ? String(histRow[16]) : p.name;
    const nation = p.nation || p.place;
    const role = p.role || '';
    const era = p.era || '';
    const wish = p.wish || '';
    const wishKind = p.wishKind || '';
    const latinName = NAME_LATIN.get(p.name) ?? '';
    const enTerms = I18N.en?.ready
      ? [
          tr(nation, 'en'),
          tr(p.place, 'en'),
          tr(p.region, 'en'),
          tr(era, 'en'),
          tr(role, 'en'),
          tr(wish, 'en'),
        ]
      : [];
    const searchText = [
      p.name,
      originalName,
      latinName,
      nation,
      p.place,
      p.region,
      era,
      role,
      wish,
      p.historical?.title ?? '',
      ...enTerms,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    meta = {
      key,
      id: p.id,
      name: p.name,
      originalName,
      birth: p.birth,
      birthMonth: p.birthMonth,
      endMonth: p.life !== null ? p.birthMonth + p.life : PRESENT_MONTH,
      month: ((p.month % 12) + 12) % 12,
      year: p.year,
      age: p.age,
      life: p.life,
      tier: p.tier,
      score: p.score,
      region: p.region,
      place: p.place,
      nation,
      era,
      role,
      wish,
      wishKind,
      historical: !!p.historical,
      attrScores,
      sortValues: [...attrScores, p.life ?? -1],
      searchText,
    };
    cardMetaCache.set(key, meta);
    return meta;
  } catch {
    return null;
  }
}

export function matchesCardSearch(meta: CardMeta, query: string, nameOverride?: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const tokens = q.split(/\s+/).filter(Boolean);
  const hay = nameOverride ? `${meta.searchText} ${nameOverride.toLowerCase()}` : meta.searchText;
  return tokens.every((tok) => hay.includes(tok));
}

interface StaticCelebrityRow {
  id: number;
  name: string;
  originalName: string;
  categoryIndex: number;
  title: string;
  birthYear: number;
  deathYear: number | null;
  place: string;
  region: string;
  country: string;
  raw: any[];
}

let cachedActiveRows: StaticCelebrityRow[] | null = null;

function getActiveHistoricalRows(): StaticCelebrityRow[] {
  if (cachedActiveRows) return cachedActiveRows;
  cachedActiveRows = HISTORICAL_ROWS.filter((row) => !retiredHistoricalIds.has(row[0])).map((row) => ({
    id: row[0],
    name: row[1],
    originalName: row[16] || row[1],
    categoryIndex: row[2],
    title: row[3],
    birthYear: Math.floor(row[4] / 12),
    deathYear: row[7] !== null ? Math.floor(row[7] / 12) : null,
    place: row[9],
    region: row[10],
    country: row[11],
    raw: row,
  }));
  return cachedActiveRows;
}

export function computeCelebrityAtlas(keys: string[]): {
  chapters: CelebrityChapter[];
  collectedUnique: number;
  totalUnique: number;
} {
  // Map historical ID -> best collected key (highest score)
  const ownedById = new Map<number, { key: string; score: number }>();
  for (const key of keys) {
    const m = getCardMeta(key);
    if (!m || !m.historical) continue;
    const prev = ownedById.get(m.id);
    if (!prev || m.score > prev.score) ownedById.set(m.id, { key, score: m.score });
  }

  const activeRows = getActiveHistoricalRows();
  const chapters: CelebrityChapter[] = CHAPTER_DEFS.map((def) => {
    const entries: CelebrityEntry[] = [];
    let collected = 0;
    for (const r of activeRows) {
      if (!def.match(r.raw, r.birthYear)) continue;
      const hit = ownedById.get(r.id)?.key ?? null;
      if (hit) collected++;
      entries.push({
        id: r.id,
        name: r.name,
        originalName: r.originalName,
        categoryIndex: r.categoryIndex,
        title: r.title,
        birthYear: r.birthYear,
        deathYear: r.deathYear,
        place: r.place,
        region: r.region,
        country: r.country,
        collectedKey: hit,
      });
    }
    return {
      id: def.id,
      name: def.name,
      subtitle: def.subtitle,
      packHint: def.packHint,
      entries,
      collected,
      total: entries.length,
    };
  });

  const activeIdSet = new Set(activeRows.map((r) => r.id));
  let collectedUnique = 0;
  for (const id of ownedById.keys()) {
    if (activeIdSet.has(id)) collectedUnique++;
  }

  return { chapters, collectedUnique, totalUnique: activeRows.length };
}

/* ---------- Theme Collection Albums (Completable Sub-Goals) ---------- */

export interface ThemeSlot {
  label: string;
  filled: boolean;
  cardKey: string | null;
  cardName?: string;
  tier?: number;
}

export interface ThemeAlbum {
  id: string;
  name: string;
  description: string;
  done: boolean;
  current: number;
  target: number;
  slots: ThemeSlot[];
}

export const ERA_DEFS = [
  { id: 'ancient', label: '远古', range: '< 公元前1000', match: (y: number) => y < -1000 },
  { id: 'antiquity', label: '古代', range: '前1000–499', match: (y: number) => y >= -1000 && y < 500 },
  { id: 'medieval', label: '中世纪', range: '500–1499', match: (y: number) => y >= 500 && y < 1500 },
  { id: 'earlymodern', label: '近代', range: '1500–1899', match: (y: number) => y >= 1500 && y < 1900 },
  { id: 'modern', label: '现代', range: '1900 至今', match: (y: number) => y >= 1900 },
] as const;

export type EraId = (typeof ERA_DEFS)[number]['id'] | 'all';

function bestMatch(metas: CardMeta[], pred: (m: CardMeta) => boolean): CardMeta | null {
  let best: CardMeta | null = null;
  for (const m of metas) {
    if (!pred(m)) continue;
    if (!best || m.tier > best.tier || (m.tier === best.tier && m.score > best.score)) {
      best = m;
    }
  }
  return best;
}

function slotFrom(label: string, hit: CardMeta | null): ThemeSlot {
  return hit
    ? { label, filled: true, cardKey: hit.key, cardName: hit.name, tier: hit.tier }
    : { label, filled: false, cardKey: null };
}

export function computeThemeAlbums(keys: string[]): ThemeAlbum[] {
  const metas: CardMeta[] = [];
  for (const key of keys) {
    const m = getCardMeta(key);
    if (m) metas.push(m);
  }

  const albums: ThemeAlbum[] = [];

  // 1. Five Eras
  {
    const slots = ERA_DEFS.map((era) => slotFrom(era.label, bestMatch(metas, (m) => era.match(m.birth))));
    const current = slots.filter((s) => s.filled).length;
    albums.push({
      id: 'five-eras',
      name: '穿越五代',
      description: '从远古到现代，在五个历史时代各收录 1 人',
      current,
      target: slots.length,
      done: current >= slots.length,
      slots,
    });
  }

  // 2. Seven World Regions
  {
    const regions: Array<{ label: string; match: (r: string) => boolean }> = [
      { label: '东亚', match: (r) => r === '东亚' },
      { label: '南亚与东南亚', match: (r) => r === '南亚' || r === '东南亚' },
      { label: '西亚', match: (r) => r === '西亚' },
      { label: '欧洲', match: (r) => r === '欧洲' },
      { label: '非洲', match: (r) => r === '北非' || r === '东非' || r === '西非' },
      { label: '美洲', match: (r) => r === '美洲' },
      { label: '大洋洲', match: (r) => r === '大洋洲' },
    ];
    const slots = regions.map((reg) => slotFrom(reg.label, bestMatch(metas, (m) => reg.match(m.region))));
    const current = slots.filter((s) => s.filled).length;
    albums.push({
      id: 'seven-worlds',
      name: '七洲行者',
      description: '在世界七大地理文化圈各结识 1 位旅人',
      current,
      target: slots.length,
      done: current >= slots.length,
      slots,
    });
  }

  // 3. Five Rarities
  {
    const slots = RARITIES.map((r, tier) => slotFrom(r.key, bestMatch(metas, (m) => m.tier === tier)));
    const current = slots.filter((s) => s.filled).length;
    albums.push({
      id: 'five-rarities',
      name: '五色光华',
      description: '集齐 N、R、SR、SSR、UR 全部五种稀有度',
      current,
      target: slots.length,
      done: current >= slots.length,
      slots,
    });
  }

  // 4. Four Seasons of Life (drawn age)
  {
    const stages: Array<{ label: string; match: (age: number) => boolean }> = [
      { label: '童稚 (<12岁)', match: (a) => a < 144 },
      { label: '青春 (12–34岁)', match: (a) => a >= 144 && a < 420 },
      { label: '盛年 (35–59岁)', match: (a) => a >= 420 && a < 720 },
      { label: '暮年 (60岁+)', match: (a) => a >= 720 },
    ];
    const slots = stages.map((st) => slotFrom(st.label, bestMatch(metas, (m) => st.match(m.age))));
    const current = slots.filter((s) => s.filled).length;
    albums.push({
      id: 'life-stages',
      name: '人生四季',
      description: '在童稚、青春、盛年、暮年四个人生阶段各有相遇',
      current,
      target: slots.length,
      done: current >= slots.length,
      slots,
    });
  }

  // 5. Six Attribute Peaks (score >= 80)
  {
    const slots = ATTRIBUTES.map((attr, idx) =>
      slotFrom(attr.name, bestMatch(metas, (m) => (m.attrScores[idx] ?? 0) >= 80)),
    );
    const current = slots.filter((s) => s.filled).length;
    albums.push({
      id: 'six-peaks',
      name: '六艺翘楚',
      description: '六项属性各拥有至少 1 张达到 80 分以上的卡',
      current,
      target: slots.length,
      done: current >= slots.length,
      slots,
    });
  }

  // 6. Longevity Club
  {
    const tiers: Array<{ label: string; min: number }> = [
      { label: '古稀 (70+)', min: 70 * 12 },
      { label: '耄耋 (80+)', min: 80 * 12 },
      { label: '鲐背 (90+)', min: 90 * 12 },
      { label: '期颐 (100+)', min: 100 * 12 },
    ];
    const slots = tiers.map((t) =>
      slotFrom(t.label, bestMatch(metas, (m) => m.life !== null && m.life >= t.min)),
    );
    const current = slots.filter((s) => s.filled).length;
    albums.push({
      id: 'longevity-club',
      name: '长寿堂',
      description: '见证活过 70、80、90、100 岁的生命跨度',
      current,
      target: slots.length,
      done: current >= slots.length,
      slots,
    });
  }

  // 7. Twelve Birth Months
  {
    const slots = Array.from({ length: 12 }, (_, mIdx) =>
      slotFrom(`${mIdx + 1}月`, bestMatch(metas, (m) => m.month === mIdx)),
    );
    const current = slots.filter((s) => s.filled).length;
    albums.push({
      id: 'twelve-months',
      name: '十二生月',
      description: '集齐一年十二个月份出生的有缘人',
      current,
      target: 12,
      done: current >= 12,
      slots,
    });
  }

  // 8. Ten Trades (distinct roles)
  {
    const roleMap = new Map<string, CardMeta>();
    for (const m of metas) {
      if (!m.role) continue;
      const prev = roleMap.get(m.role);
      if (!prev || m.score > prev.score) roleMap.set(m.role, m);
    }
    const sortedRoles = [...roleMap.entries()]
      .sort((a, b) => b[1].tier - a[1].tier || b[1].score - a[1].score)
      .slice(0, 10);
    const slots: ThemeSlot[] = sortedRoles.map(([role, m]) => slotFrom(role, m));
    while (slots.length < 10) {
      slots.push({ label: '待发现职业', filled: false, cardKey: null });
    }
    const current = Math.min(10, roleMap.size);
    albums.push({
      id: 'ten-trades',
      name: '人间百业',
      description: '收集 10 种不同的职业身份',
      current,
      target: 10,
      done: current >= 10,
      slots,
    });
  }

  return albums;
}

/* ---------- Historical Timeline ---------- */

export interface TimelineResult {
  items: CardMeta[];
  eraCounts: Record<EraId, number>;
}

export function computeTimeline(keys: string[], era: EraId = 'all'): TimelineResult {
  const eraCounts: Record<EraId, number> = {
    all: 0,
    ancient: 0,
    antiquity: 0,
    medieval: 0,
    earlymodern: 0,
    modern: 0,
  };
  const items: CardMeta[] = [];
  for (const key of keys) {
    const m = getCardMeta(key);
    if (!m) continue;
    eraCounts.all++;
    const eraDef = ERA_DEFS.find((e) => e.match(m.birth));
    if (eraDef) eraCounts[eraDef.id]++;
    if (era === 'all' || eraDef?.id === era) {
      items.push(m);
    }
  }
  items.sort((a, b) => a.birthMonth - b.birthMonth || b.tier - a.tier || b.score - a.score);
  return { items, eraCounts };
}

/* ---------- Contemporaries Encounter ("同时代相遇") ---------- */

export interface ContemporaryMatch {
  key: string;
  meta: CardMeta;
  sampleYear: number;
  targetAgeYears: number;
  otherAgeYears: number;
  overlapYears: number;
  sameRegion: boolean;
}

export function findContemporaries(target: Person, ownedKeys: string[], limit = 3): ContemporaryMatch[] {
  const tStart = target.birthMonth;
  const tEnd = target.life !== null ? target.birthMonth + target.life : PRESENT_MONTH;
  const targetDrawnMonth = target.birthMonth + target.age;
  const targetKey = personKey(target);

  const byId = new Map<number, { match: ContemporaryMatch; rank: number }>();

  for (const key of ownedKeys) {
    if (key === targetKey) continue;
    const m = getCardMeta(key);
    if (!m || m.id === target.id) continue;

    const overlapStart = Math.max(tStart, m.birthMonth);
    const overlapEnd = Math.min(tEnd, m.endMonth);
    const overlapMonths = overlapEnd - overlapStart;
    if (overlapMonths < 12) continue;

    // Pick a concrete year inside the overlap (prefer the drawn moment if within overlap)
    const sampleMonth =
      targetDrawnMonth >= overlapStart && targetDrawnMonth <= overlapEnd
        ? targetDrawnMonth
        : Math.floor((overlapStart + overlapEnd) / 2);
    const sampleYear = Math.floor(sampleMonth / 12);
    const targetAgeYears = Math.max(0, Math.floor((sampleMonth - tStart) / 12));
    const otherAgeYears = Math.max(0, Math.floor((sampleMonth - m.birthMonth) / 12));
    const overlapYears = Math.max(1, Math.floor(overlapMonths / 12));
    const sameRegion = m.region === target.region || m.place === target.place;

    const rank =
      (m.historical ? 60 : 0) +
      (sameRegion ? 28 : 0) +
      m.tier * 10 +
      Math.min(20, overlapYears * 0.4) +
      m.score * 0.05;

    const prev = byId.get(m.id);
    if (!prev || rank > prev.rank) {
      byId.set(m.id, {
        rank,
        match: {
          key,
          meta: m,
          sampleYear,
          targetAgeYears,
          otherAgeYears,
          overlapYears,
          sameRegion,
        },
      });
    }
  }

  return [...byId.values()]
    .sort((a, b) => b.rank - a.rank)
    .slice(0, limit)
    .map((entry) => entry.match);
}

/* ---------- Collection Milestone Rewards (Theme Albums & Celebrity Atlas) ---------- */

export interface CollectionReward {
  id: string;
  target: number;
  packKey: string;
  packCount: number;
  chests: number;
  chronicles: number;
  label: string;
}

const THEME_REWARD_PACKS: Record<string, { packKey: string; packCount: number; chests: number; chronicles: number }> = {
  'five-eras': { packKey: 'ancient:3', packCount: 1, chests: 1, chronicles: 12 },
  'seven-worlds': { packKey: 'rare:3', packCount: 1, chests: 1, chronicles: 12 },
  'five-rarities': { packKey: 'superRare:1', packCount: 1, chests: 2, chronicles: 20 },
  'life-stages': { packKey: 'elder:5', packCount: 1, chests: 1, chronicles: 10 },
  'six-peaks': { packKey: 'genius:5', packCount: 1, chests: 1, chronicles: 15 },
  longevity: { packKey: 'elder:5', packCount: 1, chests: 1, chronicles: 14 },
  'birth-months': { packKey: 'mega:10', packCount: 1, chests: 1, chronicles: 16 },
  'famous-club': { packKey: 'famous:1', packCount: 1, chests: 2, chronicles: 20 },
};

const CHAPTER_REWARD_PACK: Record<string, string> = {
  pharaohs: 'egRare:3',
  greek: 'grRare:3',
  'china-ancient': 'cnRare:3',
  scientists: 'genius:5',
  philosophers: 'antiquity:3',
  rulers: 'famous:1',
  generals: 'warrior:5',
  statesmen: 'asiaFamous:1',
  religion: 'ancient:3',
  culture: 'beauty:5',
};

function formatRewardLabel(packKey: string, packCount: number, chests: number, chronicles: number): string {
  const parts: string[] = [`${packKind(packKey).name} ×${packCount}`];
  if (chests > 0) parts.push(`宝箱 ×${chests}`);
  if (chronicles > 0) parts.push(`史料 +${chronicles}`);
  return parts.join(' · ');
}

export function getThemeReward(albumId: string): CollectionReward {
  const cfg = THEME_REWARD_PACKS[albumId] ?? { packKey: 'rare:3', packCount: 1, chests: 1, chronicles: 12 };
  return {
    id: `theme:${albumId}`,
    target: 1,
    ...cfg,
    label: formatRewardLabel(cfg.packKey, cfg.packCount, cfg.chests, cfg.chronicles),
  };
}

export function getChapterMilestones(chapter: Pick<CelebrityChapter, 'id' | 'total'>): CollectionReward[] {
  const packKey = CHAPTER_REWARD_PACK[chapter.id] ?? 'famous:1';
  const total = Math.max(1, chapter.total);
  if (total <= 12) {
    const mid = Math.max(2, Math.floor(total / 2));
    return [
      {
        id: `atlas:${chapter.id}:${mid}`,
        target: mid,
        packKey,
        packCount: 1,
        chests: 0,
        chronicles: 10,
        label: formatRewardLabel(packKey, 1, 0, 10),
      },
      {
        id: `atlas:${chapter.id}:full`,
        target: total,
        packKey: 'goldFamous:1',
        packCount: 1,
        chests: 2,
        chronicles: 25,
        label: formatRewardLabel('goldFamous:1', 1, 2, 25),
      },
    ];
  }
  const t1 = Math.min(total, 5);
  const t2 = Math.min(total, Math.max(15, Math.round(total * 0.25)));
  const list: CollectionReward[] = [
    {
      id: `atlas:${chapter.id}:${t1}`,
      target: t1,
      packKey,
      packCount: 1,
      chests: 1,
      chronicles: 12,
      label: formatRewardLabel(packKey, 1, 1, 12),
    },
  ];
  if (t2 > t1 && t2 < total) {
    list.push({
      id: `atlas:${chapter.id}:${t2}`,
      target: t2,
      packKey: 'famous:1',
      packCount: 1,
      chests: 1,
      chronicles: 18,
      label: formatRewardLabel('famous:1', 1, 1, 18),
    });
  }
  list.push({
    id: `atlas:${chapter.id}:full`,
    target: total,
    packKey: 'goldFamous:1',
    packCount: 1,
    chests: 3,
    chronicles: 40,
    label: formatRewardLabel('goldFamous:1', 1, 3, 40),
  });
  return list;
}

export function countClaimableCollectionRewards(
  keys: string[],
  claimedIds: string[] = [],
): { themes: number; famous: number; total: number } {
  const claimed = new Set(claimedIds);
  const albums = computeThemeAlbums(keys);
  let themes = 0;
  for (const a of albums) {
    if (a.done && !claimed.has(`theme:${a.id}`)) themes++;
  }
  const { chapters } = computeCelebrityAtlas(keys);
  let famous = 0;
  for (const ch of chapters) {
    for (const m of getChapterMilestones(ch)) {
      if (ch.collected >= m.target && !claimed.has(m.id)) famous++;
    }
  }
  return { themes, famous, total: themes + famous };
}
