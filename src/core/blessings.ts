/**
 * 史料祝福精灵 (Chronicle Blessing Sprite)
 * Pure, dependency-free domain rules for rolling, persisting, merging, and applying
 * non-stacking gacha & pack-opening blessings purchased with Chronicles (史料).
 */

export type BlessingTier = 1 | 2 | 3 | 4; // 1=R, 2=SR, 3=SSR, 4=UR

export type BlessingId =
  | 'chronicle_harvest'
  | 'exp_surge'
  | 'pity_stride'
  | 'wish_blossom'
  | 'lucky_chest'
  | 'starlight_boost'
  | 'extra_card'
  | 'famous_magnet'
  | 'silver_floor'
  | 'pack_gift'
  | 'pack_echo'
  | 'rubbing_twin'
  | 'guaranteed_sr'
  | 'golden_surge'
  | 'radiant_epiphany'
  | 'mythic_overflow';

export interface BlessingDef {
  id: BlessingId;
  tier: BlessingTier;
  tierKey: 'R' | 'SR' | 'SSR' | 'UR';
  /** Relative draw weight inside the shrine pool (sums to 100). */
  weight: number;
  /** Number of opened packs this blessing lasts before expiring. */
  packs: number;
  name: string;
  /** Compact tag shown on the sprite pill or pool card. */
  shortEffect: string;
  /** Full effect description shown in the shrine altar. */
  description: string;
  /** Recommended pack pairing hint. */
  bestWith: string;
}

export interface ActiveBlessing {
  id: BlessingId;
  /** Remaining packs covered by this blessing (>= 1 while active). */
  remaining: number;
  /** Original pack duration of this blessing. */
  total: number;
  /** Timestamp (ms) when rolled; used to resolve cloud sync merges cleanly. */
  rolledAt: number;
}

/** Fixed Chronicles cost per reroll / prayer. */
export const BLESSING_COST = 15;

export const BLESSING_TIER_ODDS: ReadonlyArray<{ tier: BlessingTier; key: 'R' | 'SR' | 'SSR' | 'UR'; pct: number }> = [
  { tier: 1, key: 'R', pct: 40 },
  { tier: 2, key: 'SR', pct: 34 },
  { tier: 3, key: 'SSR', pct: 19 },
  { tier: 4, key: 'UR', pct: 7 },
];

export const BLESSING_DEFS: readonly BlessingDef[] = [
  // R tier (40% total: 8 + 8 + 8 + 8 + 8)
  {
    id: 'chronicle_harvest',
    tier: 1,
    tierKey: 'R',
    weight: 8,
    packs: 5,
    name: '史料丰收',
    shortEffect: '史料 +50%',
    description: '开包获得的全部史料（含重复拓片、心愿共鸣与今日寿星加成）提升 50%',
    bestWith: '适合基础包连抽与多卡包',
  },
  {
    id: 'exp_surge',
    tier: 1,
    tierKey: 'R',
    weight: 8,
    packs: 5,
    name: '经验疾驰',
    shortEffect: '升级经验 ×2',
    description: '每次开包获得的等级充能经验翻倍，加速积攒升级宝箱',
    bestWith: '适合批量清理卡包库存冲级',
  },
  {
    id: 'pity_stride',
    tier: 1,
    tierKey: 'R',
    weight: 8,
    packs: 5,
    name: '保底引路',
    shortEffect: '保底进度 ×2',
    description: '每抽到 1 张非高阶卡，SR+ 与 SSR+ 保底计数额外 +1',
    bestWith: '适合基础包与区域包垫保底',
  },
  {
    id: 'wish_blossom',
    tier: 1,
    tierKey: 'R',
    weight: 8,
    packs: 5,
    name: '心愿绽放',
    shortEffect: '共鸣 +8 史料 · 每卡 +1',
    description: '每张卡基础史料额外 +1，命中「心愿共鸣」时奖励由 +2 跃升至 +8 史料',
    bestWith: '适合在工坊开启心愿共鸣后连抽',
  },
  {
    id: 'lucky_chest',
    tier: 1,
    tierKey: 'R',
    weight: 8,
    packs: 5,
    name: '宝箱奇遇',
    shortEffect: '25% 额外送宝箱',
    description: '每次开包有 25% 概率额外掉落 1 个升级宝箱，直接攒入宝箱队列',
    bestWith: '适合高频拆包顺手爆升级宝箱',
  },

  // SR tier (34% total: 7 + 7 + 7 + 7 + 6)
  {
    id: 'starlight_boost',
    tier: 2,
    tierKey: 'SR',
    weight: 7,
    packs: 5,
    name: '星光聚能',
    shortEffect: 'SR/SSR 出率 ×2',
    description: '常规、国家、时代与主题卡包的 SR 与 SSR 权重翻倍',
    bestWith: '适合基础包、国家包与时代包',
  },
  {
    id: 'extra_card',
    tier: 2,
    tierKey: 'SR',
    weight: 7,
    packs: 4,
    name: '群星荟萃',
    shortEffect: '每包多开 +1 张',
    description: '每次开包额外多开出 1 张卡片（单张包变 2 张，十连包变 11 张，名人包同样生效）',
    bestWith: '极适合黄金名人包、名人包与黄金包',
  },
  {
    id: 'famous_magnet',
    tier: 2,
    tierKey: 'SR',
    weight: 7,
    packs: 4,
    name: '名人磁铁',
    shortEffect: '名人 ×8 · 寿星 ×2',
    description: '非名人包遇见历史名人的概率 ×8；名人包中今日寿星概率 ×2',
    bestWith: '适合国家/时代包与冲刺今日寿星',
  },
  {
    id: 'silver_floor',
    tier: 2,
    tierKey: 'SR',
    weight: 7,
    packs: 4,
    name: '苍穹去凡',
    shortEffect: '屏蔽 N 卡 · 全员 R+',
    description: '接下来开包不再出现普通 N 卡，普通卡包瞬间升级为全员 R 起步的稀有池',
    bestWith: '极适合基础包、时代包与主题多卡包',
  },
  {
    id: 'pack_gift',
    tier: 2,
    tierKey: 'SR',
    weight: 6,
    packs: 4,
    name: '鸿运赠包',
    shortEffect: '30% 再送随机稀有包',
    description: '每次开包有 30% 概率由精灵额外赠予 1 包随机稀有/时代/名人卡包',
    bestWith: '适合拆任意库存以包养包',
  },

  // SSR tier (19% total: 5 + 5 + 5 + 4)
  {
    id: 'pack_echo',
    tier: 3,
    tierKey: 'SSR',
    weight: 5,
    packs: 5,
    name: '时砂回溯',
    shortEffect: '35% 返还卡包',
    description: '开包时有 35% 概率触发时砂回溯，本次不消耗卡包库存',
    bestWith: '极适合黄金名人包与十连稀有包',
  },
  {
    id: 'rubbing_twin',
    tier: 3,
    tierKey: 'SSR',
    weight: 5,
    packs: 4,
    name: '拓片共鸣',
    shortEffect: '历史拓片 +1',
    description: '抽到已收录的历史名人时，额外再获得 +1 张拓片（双倍升星进度）',
    bestWith: '极适合名人包冲 ★3 镶金与 ★5 流光',
  },
  {
    id: 'guaranteed_sr',
    tier: 3,
    tierKey: 'SSR',
    weight: 5,
    packs: 3,
    name: '星辉保底',
    shortEffect: '每包保底 SR+ · 高阶×2.5',
    description: '每包至少保底 1 张 SR 或以上人物，且 SSR 与 UR 出率权重 ×2.5',
    bestWith: '适合基础包、稀有包与定向国家包',
  },
  {
    id: 'golden_surge',
    tier: 3,
    tierKey: 'SSR',
    weight: 4,
    packs: 3,
    name: '黄金涌流',
    shortEffect: 'SSR/UR ×4 · 史料 +30%',
    description: '非名人包的 SSR 与 UR 出率权重 ×4（名人包 UR ×2），同时开包史料 +30%',
    bestWith: '适合十连稀有包、超稀有包与高阶库存',
  },

  // UR tier (7% total: 4 + 3)
  {
    id: 'radiant_epiphany',
    tier: 4,
    tierKey: 'UR',
    weight: 4,
    packs: 3,
    name: '璀璨天启',
    shortEffect: 'UR×5 · +1张 · 25%返包',
    description: 'SSR 出率 ×3、UR 出率 ×5（名人包 UR 概率 ×3），每包额外 +1 张卡并有 25% 概率返还卡包',
    bestWith: '攒好顶级卡包后的终极爆发祝福',
  },
  {
    id: 'mythic_overflow',
    tier: 4,
    tierKey: 'UR',
    weight: 3,
    packs: 3,
    name: '群星盛宴',
    shortEffect: '+2张卡 · 拓片+1 · 30%返包',
    description: '每包狂飙额外 +2 张卡（单张包变 3 张、十连变 12 张），历史拓片 +1，且 30% 返还卡包',
    bestWith: '黄金名人包与名人包连抽的梦幻神级祝福',
  },
] as const;

export const BLESSING_BY_ID: Readonly<Record<BlessingId, BlessingDef>> = Object.fromEntries(
  BLESSING_DEFS.map((d) => [d.id, d]),
) as Record<BlessingId, BlessingDef>;

export const BLESSING_GIFT_PACK_POOL = [
  'rare:1',
  'superRare:1',
  'cnRare:3',
  'grRare:3',
  'egRare:3',
  'ancient:3',
  'medieval:3',
  'famous:1',
] as const;

export function getBlessingDef(id: string | null | undefined): BlessingDef | null {
  if (!id) return null;
  return (BLESSING_BY_ID as Record<string, BlessingDef | undefined>)[id] ?? null;
}

/**
 * Rolls a random new blessing from the pool, excluding `excludeId` so each reroll
 * always yields a fresh effect (never stacking with the previous blessing).
 */
export function rollBlessing(
  excludeId: string | null = null,
  rng: () => number = Math.random,
  now: number = Date.now(),
): ActiveBlessing {
  const candidates = BLESSING_DEFS.filter((d) => d.id !== excludeId);
  const pool = candidates.length ? candidates : BLESSING_DEFS;
  const totalWeight = pool.reduce((sum, d) => sum + d.weight, 0);
  let pickAt = rng() * totalWeight;
  let chosen = pool[pool.length - 1];
  for (const def of pool) {
    pickAt -= def.weight;
    if (pickAt <= 0) {
      chosen = def;
      break;
    }
  }
  return {
    id: chosen.id,
    remaining: chosen.packs,
    total: chosen.packs,
    rolledAt: Math.max(0, Math.floor(now)),
  };
}

/** Validates and normalizes a persisted blessing from local/cloud save data. */
export function readBlessing(raw: unknown): ActiveBlessing | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const def = getBlessingDef(typeof obj.id === 'string' ? obj.id : null);
  if (!def) return null;
  const remaining = Number(obj.remaining);
  if (!Number.isInteger(remaining) || remaining <= 0) return null;
  const clampedRem = Math.min(def.packs, remaining);
  const total =
    Number.isInteger(obj.total) && (obj.total as number) >= clampedRem
      ? Math.min(def.packs, obj.total as number)
      : def.packs;
  const rolledAt =
    Number.isFinite(obj.rolledAt) && (obj.rolledAt as number) >= 0 ? Math.floor(obj.rolledAt as number) : 0;
  return { id: def.id, remaining: clampedRem, total, rolledAt };
}

/** Merges local & cloud blessings by preferring the more recently rolled state. */
export function mergeBlessing(
  a: ActiveBlessing | null | undefined,
  b: ActiveBlessing | null | undefined,
): ActiveBlessing | null {
  const va = readBlessing(a);
  const vb = readBlessing(b);
  if (!va) return vb;
  if (!vb) return va;
  if (va.rolledAt !== vb.rolledAt) return va.rolledAt > vb.rolledAt ? va : vb;
  return va.remaining >= vb.remaining ? va : vb;
}

/** Special name-customized single-card packs do not consume or trigger gacha blessings. */
export function blessingAppliesToPack(packKey: string): boolean {
  const kind = String(packKey).split(':')[0];
  return kind !== 'past' && kind !== 'namesake';
}

function isActive(blessing: ActiveBlessing | null | undefined): blessing is ActiveBlessing {
  return Boolean(blessing && blessing.remaining > 0 && getBlessingDef(blessing.id));
}

/** Adjusts standard/rare/filtered pack rarity weights according to the active blessing. */
export function applyBlessingWeights(
  weights: number[],
  blessing: ActiveBlessing | null | undefined,
  slotIndex = 0,
): number[] {
  if (!isActive(blessing)) return weights;
  const out = weights.slice();
  if (blessing.id === 'starlight_boost') {
    if (out[2] > 0) out[2] *= 2;
    if (out[3] > 0) out[3] *= 2;
    return out;
  }
  if (blessing.id === 'silver_floor') {
    const hasAboveN = (out[1] ?? 0) > 0 || (out[2] ?? 0) > 0 || (out[3] ?? 0) > 0 || (out[4] ?? 0) > 0;
    if (hasAboveN) out[0] = 0;
    return out;
  }
  if (blessing.id === 'guaranteed_sr') {
    const hasHigh = (out[2] ?? 0) > 0 || (out[3] ?? 0) > 0 || (out[4] ?? 0) > 0;
    if (slotIndex === 0 && hasHigh) {
      out[0] = 0;
      out[1] = 0;
    }
    if (out[3] > 0) out[3] *= 2.5;
    if (out[4] > 0) out[4] *= 2.5;
    return out;
  }
  if (blessing.id === 'golden_surge') {
    if (out[3] > 0) out[3] *= 4;
    if (out[4] > 0) out[4] *= 4;
    return out;
  }
  if (blessing.id === 'radiant_epiphany') {
    if (out[3] > 0) out[3] *= 3;
    if (out[4] > 0) out[4] *= 5;
    return out;
  }
  return weights;
}

/** Famous pack UR chance multiplier under active blessing. */
export function blessingFamousUrChance(baseUrChance: number, blessing: ActiveBlessing | null | undefined): number {
  if (!isActive(blessing)) return baseUrChance;
  if (blessing.id === 'radiant_epiphany') return Math.min(0.25, baseUrChance * 3);
  if (blessing.id === 'guaranteed_sr' || blessing.id === 'golden_surge') return Math.min(0.18, baseUrChance * 2);
  return baseUrChance;
}

/** Extra cards added per opened pack (0, 1, or 2). */
export function blessingExtraCards(blessing: ActiveBlessing | null | undefined): number {
  if (!isActive(blessing)) return 0;
  if (blessing.id === 'mythic_overflow') return 2;
  if (blessing.id === 'extra_card' || blessing.id === 'radiant_epiphany') return 1;
  return 0;
}

/** Multiplier for encountering historical figures in non-famous packs. */
export function blessingFamousMultiplier(blessing: ActiveBlessing | null | undefined): number {
  if (!isActive(blessing)) return 1;
  return blessing.id === 'famous_magnet' ? 8 : 1;
}

/** Today's birthday figure rate-up inside famous packs. */
export function blessingBirthdayRateUp(baseRate: number, blessing: ActiveBlessing | null | undefined): number {
  if (!isActive(blessing)) return baseRate;
  return blessing.id === 'famous_magnet' ? Math.min(0.5, baseRate * 2) : baseRate;
}

/** Probability [0..1] that opening a pack refunds (does not consume) the pack stock. */
export function blessingRefundChance(blessing: ActiveBlessing | null | undefined): number {
  if (!isActive(blessing)) return 0;
  if (blessing.id === 'pack_echo') return 0.35;
  if (blessing.id === 'mythic_overflow') return 0.3;
  if (blessing.id === 'radiant_epiphany') return 0.25;
  return 0;
}

/** Probability [0..1] of awarding +1 bonus level chest on pack open (`lucky_chest`). */
export function blessingBonusChestChance(blessing: ActiveBlessing | null | undefined): number {
  if (!isActive(blessing)) return 0;
  return blessing.id === 'lucky_chest' ? 0.25 : 0;
}

/** Probability [0..1] of gifting +1 random bonus pack on pack open (`pack_gift`). */
export function blessingBonusPackChance(blessing: ActiveBlessing | null | undefined): number {
  if (!isActive(blessing)) return 0;
  return blessing.id === 'pack_gift' ? 0.3 : 0;
}

/** Rolls a random bonus pack key gifted by `pack_gift`. */
export function rollBlessingBonusPack(rng: () => number = Math.random): string {
  return BLESSING_GIFT_PACK_POOL[Math.floor(rng() * BLESSING_GIFT_PACK_POOL.length)];
}

/** Extra Chronicles per card and on Wish Resonance hit (`wish_blossom`). */
export function blessingWishResonanceBonus(blessing: ActiveBlessing | null | undefined): {
  perCard: number;
  wishHit: number;
} {
  if (!isActive(blessing) || blessing.id !== 'wish_blossom') return { perCard: 0, wishHit: 2 };
  return { perCard: 1, wishHit: 8 };
}

/** Chronicles earned after applying the active blessing (`chronicle_harvest` +50%, `golden_surge` +30%). */
export function blessingChronicleAmount(baseEarned: number, blessing: ActiveBlessing | null | undefined): number {
  if (!isActive(blessing) || baseEarned <= 0) return baseEarned;
  if (blessing.id === 'chronicle_harvest') return Math.ceil(baseEarned * 1.5);
  if (blessing.id === 'golden_surge') return Math.ceil(baseEarned * 1.3);
  return baseEarned;
}

/** Level-charge XP multiplier (2x for `exp_surge`). */
export function blessingExpMultiplier(blessing: ActiveBlessing | null | undefined): number {
  if (!isActive(blessing)) return 1;
  return blessing.id === 'exp_surge' ? 2 : 1;
}

/** Extra rubbing granted on duplicate historical figure pull (1 for `rubbing_twin` / `mythic_overflow`). */
export function blessingExtraRubbing(blessing: ActiveBlessing | null | undefined): number {
  if (!isActive(blessing)) return 0;
  return blessing.id === 'rubbing_twin' || blessing.id === 'mythic_overflow' ? 1 : 0;
}

/** Extra pity increment per non-high-rarity card (1 for `pity_stride`). */
export function blessingPityStepBonus(blessing: ActiveBlessing | null | undefined): number {
  if (!isActive(blessing)) return 0;
  return blessing.id === 'pity_stride' ? 1 : 0;
}

/** Consumes 1 pack charge from the active blessing; returns null once depleted. */
export function consumeBlessingCharge(blessing: ActiveBlessing | null | undefined): ActiveBlessing | null {
  if (!isActive(blessing)) return null;
  const next = blessing.remaining - 1;
  return next > 0 ? { ...blessing, remaining: next } : null;
}

/** Returns true if replacing the current blessing warrants a quick inline confirmation tap. */
export function needsOverwriteConfirm(blessing: ActiveBlessing | null | undefined): boolean {
  if (!isActive(blessing)) return false;
  const def = getBlessingDef(blessing.id);
  return Boolean(def && def.tier >= 3);
}
