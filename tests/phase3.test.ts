import { describe, expect, it } from 'vitest';
import {
  clearCardMetaCache,
  computeCelebrityAtlas,
  countClaimableCollectionRewards,
  getCardMeta,
  getChapterMilestones,
  getThemeReward,
  matchesCardSearch,
} from '@/core/collections';
import { identityOf, personKey, snapshot } from '@/core/person';
import {
  createFreshSave,
  encodeSaveCode,
  exportSavePayload,
  parseSaveImport,
} from '@/core/store';
import { HISTORICAL_ROWS } from '@/data/historical/rows';
import { validPackKey } from '@/core/progression';

describe('Phase 3 Suite: Bundle A (Search, Unified Cache, Rewards, Backup/Restore)', () => {
  const findHistorical = (enName: string) => {
    const row = HISTORICAL_ROWS.find((r) => r[16] === enName);
    expect(row, `Expected historical row for ${enName}`).toBeDefined();
    return identityOf(row![0]);
  };

  it('provides unified CardMeta with sortValues and bilingual search matching', () => {
    clearCardMetaCache();
    const tut = snapshot(findHistorical('Tutankhamun'), 180);
    const einstein = snapshot(findHistorical('Albert Einstein'), 480);
    const tutMeta = getCardMeta(personKey(tut))!;
    const einMeta = getCardMeta(personKey(einstein))!;

    expect(tutMeta.sortValues.length).toBe(7); // 6 attrs + lifespan
    expect(matchesCardSearch(tutMeta, '图坦卡蒙')).toBe(true);
    expect(matchesCardSearch(tutMeta, 'tutankhamun')).toBe(true);
    expect(matchesCardSearch(tutMeta, '埃及')).toBe(true);
    expect(matchesCardSearch(einMeta, '爱因斯坦')).toBe(true);
    expect(matchesCardSearch(einMeta, 'einstein')).toBe(true);
    expect(matchesCardSearch(einMeta, '古埃及')).toBe(false);
    // Multi-token AND search + custom nameOverride support
    expect(matchesCardSearch(tutMeta, '自定义名字 埃及', '自定义名字')).toBe(true);
  });

  it('computes valid Theme Album & Celebrity Atlas milestone rewards and claimable counts', () => {
    const pharaohs = HISTORICAL_ROWS.filter((r) => String(r[3] || '').includes('法老')).slice(0, 4);
    const keys = pharaohs.map((r) => personKey(snapshot(identityOf(r[0]), 180)));
    const atlas = computeCelebrityAtlas(keys);
    const ch = atlas.chapters.find((c) => c.id === 'pharaohs')!;
    const milestones = getChapterMilestones(ch);

    expect(milestones.length).toBeGreaterThanOrEqual(2);
    for (const m of milestones) {
      expect(validPackKey(m.packKey)).toBe(true);
      expect(m.chronicles).toBeGreaterThan(0);
    }

    const themeReward = getThemeReward('five-eras');
    expect(validPackKey(themeReward.packKey)).toBe(true);

    const before = countClaimableCollectionRewards(keys, []);
    expect(before.famous).toBeGreaterThanOrEqual(1);
    const after = countClaimableCollectionRewards(keys, [milestones[0].id]);
    expect(after.famous).toBe(before.famous - 1);
  });

  it('round-trips SaveData through JSON export and compact UTF-8 100B2 backup codes safely', () => {
    const sample = createFreshSave();
    const socratesKey = personKey(snapshot(findHistorical('Socrates'), 480));
    sample.keys = [socratesKey];
    sample.favorites = [socratesKey];
    sample.level = { lv: 42, charge: 5, tints: [0, 1, 2, 3, 4] };
    sample.draws = 123;
    sample.chronicles = 88;
    sample.claimedRewards = ['theme:five-eras'];
    sample.wishFocus = 'knowledge';
    sample.nameOverrides[socratesKey] = '苏格拉底测试';

    const json = exportSavePayload(sample);
    const fromJson = parseSaveImport(json)!;
    expect(fromJson).not.toBeNull();
    expect(fromJson.level.lv).toBe(42);
    expect(fromJson.keys).toEqual([socratesKey]);
    expect(fromJson.chronicles).toBe(88);
    expect(fromJson.claimedRewards).toEqual(['theme:five-eras']);
    expect(fromJson.wishFocus).toBe('knowledge');
    expect(fromJson.nameOverrides[socratesKey]).toBe('苏格拉底测试');

    const code = encodeSaveCode(sample);
    expect(code.startsWith('100B2:')).toBe(true);
    const fromCode = parseSaveImport(code)!;
    expect(fromCode).not.toBeNull();
    expect(fromCode.level.lv).toBe(42);
    expect(fromCode.nameOverrides[socratesKey]).toBe('苏格拉底测试');

    // Rejects garbage inputs safely
    expect(parseSaveImport('')).toBeNull();
    expect(parseSaveImport('not-valid-json')).toBeNull();
    expect(parseSaveImport('{"hello":"world"}')).toBeNull();
    expect(parseSaveImport('100B2:!!!invalid!!!')).toBeNull();
  });
});

import {
  CHRONICLE_WORKSHOP,
  WISH_THEMES,
  chroniclesForCard,
  computeWorldMap,
  ensurePick3ForSlot,
  matchesWishTheme,
  rollPick3Options,
} from '@/core/gameplay';

describe('Phase 3 Suite: Bundle B (Pick-3, Chronicles Workshop, Wish Resonance, World Map)', () => {
  const findHistorical = (enName: string) => {
    const row = HISTORICAL_ROWS.find((r) => r[16] === enName);
    expect(row).toBeDefined();
    return identityOf(row![0]);
  };

  it('rolls 3 valid distinct Pick-3 packs per slot and resets cleanly on new slot', () => {
    const opts = rollPick3Options();
    expect(opts.length).toBe(3);
    expect(new Set(opts).size).toBe(3);
    for (const k of opts) expect(validPackKey(k)).toBe(true);

    const s1 = ensurePick3ForSlot(null, '15m#100');
    s1.picked = 1;
    // Same slot retains choice
    expect(ensurePick3ForSlot(s1, '15m#100').picked).toBe(1);
    // New slot rolls a fresh unpicked choice
    const s2 = ensurePick3ForSlot(s1, '15m#101');
    expect(s2.slot).toBe('15m#101');
    expect(s2.picked).toBeNull();
  });

  it('validates all Chronicle Workshop packs and duplicate historical chronicle distillation', () => {
    expect(CHRONICLE_WORKSHOP.length).toBeGreaterThanOrEqual(10);
    for (const item of CHRONICLE_WORKSHOP) {
      expect(validPackKey(item.packKey)).toBe(true);
      expect(item.cost).toBeGreaterThan(0);
    }
    expect(chroniclesForCard(0, false)).toBe(1);
    expect(chroniclesForCard(4, false)).toBe(16);
    expect(chroniclesForCard(3, true)).toBe(chroniclesForCard(3, false) + 6);
  });

  it('matches Wish Resonance themes accurately and computes World Map heatmap across 10 regions', () => {
    expect(WISH_THEMES.length).toBe(5);
    const einstein = snapshot(findHistorical('Albert Einstein'), 480);
    const tut = snapshot(findHistorical('Tutankhamun'), 180);
    const confucius = snapshot(findHistorical('Confucius'), 480);

    expect(matchesWishTheme(einstein, 'legacy')).toBe(true);
    expect(matchesWishTheme({ wishKind: 'heal', historical: false }, 'heal')).toBe(true);
    expect(matchesWishTheme({ wishKind: 'food', historical: false }, 'heal')).toBe(false);
    expect(matchesWishTheme({ wishKind: 'learn', historical: false }, 'explore')).toBe(true);

    const map = computeWorldMap([personKey(einstein), personKey(tut), personKey(confucius)]);
    expect(map.totalRegions).toBe(10);
    expect(map.litRegions).toBe(3);
    expect(map.byRegion['欧洲'].count).toBe(1);
    expect(map.byRegion['北非'].count).toBe(1);
    expect(map.byRegion['东亚'].count).toBe(1);
    expect(map.byRegion['东亚'].famousCount).toBe(1);
  });
});

import { computePersonalArchiveStats } from '@/core/gameplay';
import { I18N, ensureLocaleLoaded, tr } from '@/core/i18n';
import {
  BGM_BARS,
  BGM_FREQ,
  BGM_SCORE,
  BGM_STEPS_PER_BAR,
  BGM_STEP_SEC,
  BGM_TOTAL_STEPS,
  bgmBarAtStep,
  bgmStepSwingOffset,
} from '@/core/bgmScore';

describe('Phase 3 Suite: Bundle C (Personal Archive Stats & Lazy i18n)', () => {
  const findHistorical = (enName: string) => {
    const row = HISTORICAL_ROWS.find((r) => r[16] === enName);
    expect(row).toBeDefined();
    return identityOf(row![0]);
  };

  it('computes Personal Archive statistics, time span, top scores, and luck comparison accurately', () => {
    const sample = createFreshSave();
    const tut = snapshot(findHistorical('Tutankhamun'), 180);
    const socrates = snapshot(findHistorical('Socrates'), 480);
    const einstein = snapshot(findHistorical('Albert Einstein'), 480);
    sample.keys = [personKey(tut), personKey(socrates), personKey(einstein)];
    sample.favorites = [personKey(einstein)];
    sample.level.lv = 20;
    sample.draws = 15;
    sample.chronicles = 50;

    const stats = computePersonalArchiveStats(sample);
    expect(stats.totalCards).toBe(3);
    expect(stats.historicalUnique).toBe(3);
    expect(stats.litRegions).toBe(2); // 北非 + 欧洲
    expect(stats.earliest?.id).toBe(tut.id);
    expect(stats.latest?.id).toBe(einstein.id);
    expect(stats.timeSpanYears).toBeGreaterThan(3000);
    expect(stats.topScoreCards.length).toBe(3);
    expect(stats.rarityRows.length).toBe(5);
    const pctSum = stats.rarityRows.reduce((acc, r) => acc + r.actualPct, 0);
    expect(pctSum).toBeCloseTo(100, 5);
  });

  it('loads locale dictionaries lazily on demand and translates new Phase 3 strings', async () => {
    await ensureLocaleLoaded('en');
    await ensureLocaleLoaded('zh-Hant');
    expect(I18N.en?.ready).toBe(true);
    expect(I18N['zh-Hant']?.ready).toBe(true);
    expect(tr('文明地图', 'en')).toBe('World Map');
    expect(tr('精选三选一', 'en')).toBe('Curated Pick-1-of-3');
    expect(tr('我的历史档案', 'en')).toBe('My Historical Archive');
    expect(tr('匹配 24 张', 'en')).toBe('24 matching');
    expect(tr('25 史料兑换', 'en')).toBe('Craft (25)');
    expect(tr('世界文明地图', 'zh-Hant')).toBe('世界文明地圖');
    expect(tr('背景音乐', 'en')).toBe('Background music');
    expect(tr('关闭音乐', 'en')).toBe('Mute music');
  });

  it('defines a valid, seamless 16-bar D-major BGM score with positive frequencies and gentle swing', () => {
    expect(BGM_SCORE.length).toBe(BGM_BARS);
    expect(BGM_TOTAL_STEPS).toBe(BGM_BARS * BGM_STEPS_PER_BAR);
    expect(BGM_STEP_SEC).toBeGreaterThan(0.1);
    expect(BGM_STEP_SEC).toBeLessThan(0.2);

    for (const bar of BGM_SCORE) {
      expect(BGM_FREQ[bar.firstHalf.bass]).toBeGreaterThan(60);
      expect(BGM_FREQ[bar.secondHalf.bass]).toBeGreaterThan(60);
      expect(bar.firstHalf.chord.length).toBeGreaterThanOrEqual(3);
      expect(bar.firstHalf.arp.length).toBe(4);
      expect(bar.lead.length).toBeGreaterThan(0);
      for (const ev of bar.lead) {
        expect(ev.step).toBeGreaterThanOrEqual(0);
        expect(ev.step).toBeLessThan(BGM_STEPS_PER_BAR);
        expect(ev.dur).toBeGreaterThan(0);
        expect(BGM_FREQ[ev.note]).toBeGreaterThan(200);
      }
    }

    // Seamless wrapping and gentle upbeat swing
    expect(bgmBarAtStep(BGM_TOTAL_STEPS).barIdx).toBe(0);
    expect(bgmBarAtStep(BGM_TOTAL_STEPS).stepInBar).toBe(0);
    expect(bgmStepSwingOffset(0)).toBe(0);
    expect(bgmStepSwingOffset(2)).toBeGreaterThan(0);
    expect(bgmStepSwingOffset(2)).toBeLessThan(BGM_STEP_SEC * 0.2);
  });
});
