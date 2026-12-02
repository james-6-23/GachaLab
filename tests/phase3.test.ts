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
