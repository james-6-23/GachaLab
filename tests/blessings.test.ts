import { beforeAll, describe, expect, it } from 'vitest';
import {
  BLESSING_COST,
  BLESSING_DEFS,
  BLESSING_GIFT_PACK_POOL,
  BLESSING_TIER_ODDS,
  applyBlessingWeights,
  blessingAppliesToPack,
  blessingBirthdayRateUp,
  blessingBonusChestChance,
  blessingBonusPackChance,
  blessingChronicleAmount,
  blessingExpMultiplier,
  blessingExtraCards,
  blessingExtraRubbing,
  blessingFamousMultiplier,
  blessingFamousUrChance,
  blessingPityStepBonus,
  blessingRefundChance,
  blessingWishResonanceBonus,
  consumeBlessingCharge,
  getBlessingDef,
  mergeBlessing,
  needsOverwriteConfirm,
  readBlessing,
  rollBlessing,
  rollBlessingBonusPack,
  type ActiveBlessing,
} from '@/core/blessings';
import { ensureLocaleLoaded, tr } from '@/core/i18n';
import { mergeSaveData, savesDifferMeaningfully } from '@/core/saveSync';
import { createFreshSave, normalizeSave } from '@/core/store';

function makeActive(id: ActiveBlessing['id'], remaining?: number, rolledAt = 1000): ActiveBlessing {
  const def = getBlessingDef(id)!;
  return {
    id,
    remaining: remaining ?? def.packs,
    total: def.packs,
    rolledAt,
  };
}

describe('Chronicle Blessing Sprite (史料祝福精灵)', () => {
  beforeAll(async () => {
    await Promise.all([ensureLocaleLoaded('en'), ensureLocaleLoaded('zh-Hant')]);
  });

  it('defines 16 blessings whose tier weights sum exactly to 100%', () => {
    expect(BLESSING_COST).toBe(15);
    expect(BLESSING_DEFS.length).toBe(16);
    const totalWeight = BLESSING_DEFS.reduce((sum, d) => sum + d.weight, 0);
    expect(totalWeight).toBe(100);

    for (const tierInfo of BLESSING_TIER_ODDS) {
      const tierSum = BLESSING_DEFS.filter((d) => d.tier === tierInfo.tier).reduce((s, d) => s + d.weight, 0);
      expect(tierSum).toBe(tierInfo.pct);
    }
  });

  it('rolls non-repeating, non-stacking replacement blessings cleanly', () => {
    const first = rollBlessing(null, () => 0.01, 1000);
    expect(first.id).toBe('chronicle_harvest');
    expect(first.remaining).toBe(5);
    expect(first.total).toBe(5);

    // Passing excludeId prevents back-to-back identical blessing
    const second = rollBlessing(first.id, () => 0.01, 2000);
    expect(second.id).not.toBe(first.id);
    expect(second.rolledAt).toBe(2000);

    // Consuming all charges clears the blessing to null
    let cur: ActiveBlessing | null = makeActive('radiant_epiphany', 3);
    cur = consumeBlessingCharge(cur);
    expect(cur?.remaining).toBe(2);
    cur = consumeBlessingCharge(cur);
    expect(cur?.remaining).toBe(1);
    cur = consumeBlessingCharge(cur);
    expect(cur).toBeNull();
  });

  it('applies every gacha and pack blessing rule accurately', () => {
    const base = [1000, 500, 100, 10, 1];

    // Starlight boost: SR & SSR x2
    expect(applyBlessingWeights(base, makeActive('starlight_boost'), 0)).toEqual([1000, 500, 200, 20, 1]);

    // Guaranteed SR: slot 0 zeroes N/R and multiplies SSR/UR x2.5; slot >= 1 keeps N/R with SSR/UR x2.5
    expect(applyBlessingWeights(base, makeActive('guaranteed_sr'), 0)).toEqual([0, 0, 100, 25, 2.5]);
    expect(applyBlessingWeights(base, makeActive('guaranteed_sr'), 1)).toEqual([1000, 500, 100, 25, 2.5]);

    // Silver Floor: eliminates N cards while preserving R..UR
    expect(applyBlessingWeights(base, makeActive('silver_floor'), 0)).toEqual([0, 500, 100, 10, 1]);

    // Golden Surge: SSR/UR x4, famous UR x2, chronicles +30%
    expect(applyBlessingWeights(base, makeActive('golden_surge'), 0)).toEqual([1000, 500, 100, 40, 4]);
    expect(blessingFamousUrChance(0.05, makeActive('golden_surge'))).toBeCloseTo(0.1, 5);
    expect(blessingChronicleAmount(10, makeActive('golden_surge'))).toBe(13);

    // Radiant Epiphany: SSR x3, UR x5, +1 card, 25% refund, famous UR x3
    expect(applyBlessingWeights(base, makeActive('radiant_epiphany'), 0)).toEqual([1000, 500, 100, 30, 5]);
    expect(blessingExtraCards(makeActive('radiant_epiphany'))).toBe(1);
    expect(blessingRefundChance(makeActive('radiant_epiphany'))).toBe(0.25);
    expect(blessingFamousUrChance(0.05, makeActive('radiant_epiphany'))).toBeCloseTo(0.15, 5);

    // Mythic Overflow: +2 extra cards, +1 rubbing, 30% refund
    expect(blessingExtraCards(makeActive('mythic_overflow'))).toBe(2);
    expect(blessingExtraRubbing(makeActive('mythic_overflow'))).toBe(1);
    expect(blessingRefundChance(makeActive('mythic_overflow'))).toBe(0.3);

    // Individual specialized blessings
    expect(blessingExtraCards(makeActive('extra_card'))).toBe(1);
    expect(blessingExtraCards(makeActive('exp_surge'))).toBe(0);
    expect(blessingFamousMultiplier(makeActive('famous_magnet'))).toBe(8);
    expect(blessingBirthdayRateUp(0.15, makeActive('famous_magnet'))).toBeCloseTo(0.3, 5);
    expect(blessingRefundChance(makeActive('pack_echo'))).toBe(0.35);
    expect(blessingChronicleAmount(11, makeActive('chronicle_harvest'))).toBe(17);
    expect(blessingExpMultiplier(makeActive('exp_surge'))).toBe(2);
    expect(blessingExtraRubbing(makeActive('rubbing_twin'))).toBe(1);
    expect(blessingPityStepBonus(makeActive('pity_stride'))).toBe(1);
    expect(blessingWishResonanceBonus(makeActive('wish_blossom'))).toEqual({ perCard: 1, wishHit: 8 });
    expect(blessingWishResonanceBonus(null)).toEqual({ perCard: 0, wishHit: 2 });
    expect(blessingBonusChestChance(makeActive('lucky_chest'))).toBe(0.25);
    expect(blessingBonusChestChance(null)).toBe(0);
    expect(blessingBonusPackChance(makeActive('pack_gift'))).toBe(0.3);
    expect(BLESSING_GIFT_PACK_POOL).toContain(rollBlessingBonusPack(() => 0.5));

    // High-tier overwrite guard applies only to SSR (3) and UR (4)
    expect(needsOverwriteConfirm(makeActive('chronicle_harvest'))).toBe(false);
    expect(needsOverwriteConfirm(makeActive('extra_card'))).toBe(false);
    expect(needsOverwriteConfirm(makeActive('pack_echo'))).toBe(true);
    expect(needsOverwriteConfirm(makeActive('golden_surge'))).toBe(true);
    expect(needsOverwriteConfirm(makeActive('radiant_epiphany'))).toBe(true);
    expect(needsOverwriteConfirm(makeActive('mythic_overflow'))).toBe(true);

    // Special name-customized packs do not consume or apply blessings
    expect(blessingAppliesToPack('base:1')).toBe(true);
    expect(blessingAppliesToPack('goldFamous:1')).toBe(true);
    expect(blessingAppliesToPack('past:1')).toBe(false);
    expect(blessingAppliesToPack('namesake:1')).toBe(false);
  });

  it('persists, validates, and merges save.blessing cleanly across cloud sync', () => {
    expect(readBlessing({ id: 'unknown', remaining: 3 })).toBeNull();
    expect(readBlessing({ id: 'pack_echo', remaining: 0 })).toBeNull();
    expect(readBlessing({ id: 'pack_echo', remaining: 99, total: 99, rolledAt: 500 })).toEqual({
      id: 'pack_echo',
      remaining: 5,
      total: 5,
      rolledAt: 500,
    });

    const older = makeActive('exp_surge', 4, 1000);
    const newer = makeActive('radiant_epiphany', 3, 2000);
    expect(mergeBlessing(older, newer)).toEqual(newer);
    expect(mergeBlessing(newer, older)).toEqual(newer);

    const local = { ...createFreshSave(), blessing: newer };
    const cloud = { ...createFreshSave(), blessing: older };
    expect(normalizeSave(local)?.save.blessing).toEqual(newer);
    expect(savesDifferMeaningfully(local, cloud)).toBe(true);
    expect(mergeSaveData(local, cloud).blessing).toEqual(newer);
  });

  it('translates blessing names and shrine labels in English and Traditional Chinese', () => {
    expect(tr('祝福精灵', 'en')).toBe('Blessing Sprite');
    expect(tr('星光祝福祭坛', 'en')).toBe('Starlight Blessing Shrine');
    expect(tr('璀璨天启', 'en')).toBe('Prismatic Epiphany');
    expect(tr('群星盛宴', 'en')).toBe('Starlight Feast');
    expect(tr('苍穹去凡', 'en')).toBe('Skyward Filter');
    expect(tr('黄金涌流', 'en')).toBe('Golden Surge');
    expect(tr('时砂回溯', 'en')).toBe('Sands of Echo');
    expect(tr('群星荟萃', 'en')).toBe('Extra Draw');
    expect(tr('祝福精灵', 'zh-Hant')).toBe('祝福精靈');
    expect(tr('璀璨天启', 'zh-Hant')).toBe('璀璨天啟');
    expect(tr('群星盛宴', 'zh-Hant')).toBe('群星盛宴');
    expect(tr('苍穹去凡', 'zh-Hant')).toBe('蒼穹去凡');
    expect(tr('黄金涌流', 'zh-Hant')).toBe('黃金湧流');
  });
});
