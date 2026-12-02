import { beforeAll, describe, expect, it } from 'vitest';
import {
  computeCelebrityAtlas,
  computeThemeAlbums,
  computeTimeline,
  findContemporaries,
} from '@/core/collections';
import {
  SR_PITY_HARD,
  SR_PITY_SOFT,
  SSR_PITY_HARD,
  SSR_PITY_SOFT,
  advanceRecurringPity,
  applyRecurringPityWeights,
} from '@/core/gacha';
import { ensureLocaleLoaded, tr } from '@/core/i18n';
import {
  CULTURE_SOUND_KEYS,
  MAX_STEREO_PAN,
  chestComboFrequency,
  cultureSoundIndex,
  cultureSoundKey,
  humanize,
  panFromX,
  trophyStageProfile,
} from '@/core/audioMath';
import {
  CHEST_FLIGHT_NORMAL_MS,
  CHEST_GAP_NORMAL_MS,
  chestFlightDuration,
  chestLaunchGap,
  chestLidPopDuration,
} from '@/core/prefs';
import { identityOf, personKey, snapshot } from '@/core/person';
import { computeTrophyStates } from '@/core/progression';
import { createFreshSave } from '@/core/store';
import { HISTORICAL_ROWS } from '@/data/historical/rows';
import { TROPHY_TRACKS } from '@/data/trophies';

describe('Phase 2: Collections, Recurring Pity, Contemporaries, and Healthy Trophy', () => {
  beforeAll(async () => {
    await Promise.all([ensureLocaleLoaded('en'), ensureLocaleLoaded('zh-Hant')]);
  });

  const findHistorical = (enName: string) => {
    const row = HISTORICAL_ROWS.find((r) => r[16] === enName);
    expect(row, `Expected historical row for ${enName}`).toBeDefined();
    return identityOf(row![0]);
  };

  it('builds Celebrity Atlas chapters from HISTORICAL_ROWS and tracks collected progress', () => {
    const tut = findHistorical('Tutankhamun');
    const socrates = findHistorical('Socrates');
    const newton = findHistorical('Isaac Newton');
    const keys = [
      personKey(snapshot(tut, 180)),
      personKey(snapshot(socrates, 480)),
      personKey(snapshot(newton, 360)),
    ];

    const atlas = computeCelebrityAtlas(keys);
    expect(atlas.totalUnique).toBeGreaterThan(1500);
    expect(atlas.collectedUnique).toBe(3);
    expect(atlas.chapters.length).toBe(10);

    const pharaohs = atlas.chapters.find((c) => c.id === 'pharaohs')!;
    expect(pharaohs.total).toBeGreaterThanOrEqual(5);
    expect(pharaohs.collected).toBe(1);
    expect(pharaohs.entries.find((e) => e.id === tut.id)?.collectedKey).toBe(keys[0]);

    const greek = atlas.chapters.find((c) => c.id === 'greek')!;
    expect(greek.collected).toBe(1);
  });

  it('computes 8 Theme Collection Albums and fills matching slots', () => {
    const tut = snapshot(findHistorical('Tutankhamun'), 180); // ancient, North Africa, R
    const socrates = snapshot(findHistorical('Socrates'), 480); // antiquity, Europe, UR
    const newton = snapshot(findHistorical('Isaac Newton'), 420); // earlymodern, Europe, UR
    const albums = computeThemeAlbums([personKey(tut), personKey(socrates), personKey(newton)]);

    expect(albums.length).toBe(8);
    const eras = albums.find((a) => a.id === 'five-eras')!;
    expect(eras.current).toBe(3);
    expect(eras.target).toBe(5);
    expect(eras.done).toBe(false);
  });

  it('orders Timeline chronologically and reports accurate era counts', () => {
    const einstein = snapshot(findHistorical('Albert Einstein'), 480);
    const hammurabi = snapshot(findHistorical('Hammurabi'), 360);
    const newton = snapshot(findHistorical('Isaac Newton'), 360);

    const tl = computeTimeline([personKey(einstein), personKey(hammurabi), personKey(newton)], 'all');
    expect(tl.eraCounts.all).toBe(3);
    expect(tl.items.map((m) => m.id)).toEqual([hammurabi.id, newton.id, einstein.id]);

    const ancientOnly = computeTimeline([personKey(einstein), personKey(hammurabi), personKey(newton)], 'ancient');
    expect(ancientOnly.items.length).toBe(1);
    expect(ancientOnly.items[0].id).toBe(hammurabi.id);
  });

  it('finds true contemporaries with overlapping lifespans and excludes self/non-overlapping eras', () => {
    const socrates = snapshot(findHistorical('Socrates'), 600);
    const plato = snapshot(findHistorical('Plato'), 240);
    const socratesYoung = snapshot(findHistorical('Socrates'), 240);
    const einstein = snapshot(findHistorical('Albert Einstein'), 480);

    const owned = [personKey(socrates), personKey(socratesYoung), personKey(plato), personKey(einstein)];
    const matches = findContemporaries(socrates, owned, 3);

    expect(matches.length).toBe(1);
    expect(matches[0].meta.id).toBe(plato.id);
    expect(matches[0].overlapYears).toBeGreaterThanOrEqual(20);
    expect(matches[0].sameRegion).toBe(true);
  });

  it('enforces recurring SR+ and SSR+ soft/hard pity cycles cleanly', () => {
    const base = [1000, 500, 100, 10, 1];

    // No change below soft threshold
    expect(applyRecurringPityWeights(base, { sinceSR: 0, sinceSSR: 0 })).toEqual(base);

    // Soft SR boost increases SR share
    const softSR = applyRecurringPityWeights(base, { sinceSR: SR_PITY_SOFT, sinceSSR: SR_PITY_SOFT });
    expect(softSR[2]).toBeGreaterThan(base[2]);
    expect(softSR[0]).toBeLessThan(base[0]);

    // Hard SR guarantee zeroes N & R
    const hardSR = applyRecurringPityWeights(base, { sinceSR: SR_PITY_HARD - 1, sinceSSR: 9 });
    expect(hardSR[0]).toBe(0);
    expect(hardSR[1]).toBe(0);
    expect(hardSR[2]).toBeGreaterThan(0);

    // Soft SSR boost increases SSR share
    const softSSR = applyRecurringPityWeights(base, { sinceSR: 0, sinceSSR: SSR_PITY_SOFT });
    expect(softSSR[3]).toBeGreaterThan(base[3]);

    // Hard SSR guarantee zeroes N, R, SR
    const hardSSR = applyRecurringPityWeights(base, { sinceSR: 4, sinceSSR: SSR_PITY_HARD - 1 });
    expect(hardSSR[0]).toBe(0);
    expect(hardSSR[1]).toBe(0);
    expect(hardSSR[2]).toBe(0);
    expect(hardSSR[3]).toBeGreaterThan(0);

    // Gold pack ([0,0,0,1,0]) is untouched
    const gold = [0, 0, 0, 1, 0];
    expect(applyRecurringPityWeights(gold, { sinceSR: 9, sinceSSR: 49 })).toEqual(gold);

    // Counter transitions
    const cycle = { sinceSR: 0, sinceSSR: 0 };
    advanceRecurringPity(cycle, 0); // N
    expect(cycle).toEqual({ sinceSR: 1, sinceSSR: 1 });
    advanceRecurringPity(cycle, 2); // SR resets sinceSR only
    expect(cycle).toEqual({ sinceSR: 0, sinceSSR: 2 });
    advanceRecurringPity(cycle, 3); // SSR resets both
    expect(cycle).toEqual({ sinceSR: 0, sinceSSR: 0 });
  });

  it('retires unhealthy night-owl trophy for new saves and tracks healthy evening trophy', () => {
    const nightTrack = TROPHY_TRACKS.find((t) => t.id === 'night');
    const eveningTrack = TROPHY_TRACKS.find((t) => t.id === 'evening');
    expect(nightTrack?.retired).toBe(true);
    expect(eveningTrack?.retired).toBeFalsy();

    // Fresh save should NOT expose retired night trophy, but DOES expose evening trophy
    const fresh = createFreshSave();
    const freshStates = computeTrophyStates(fresh, 1);
    expect(freshStates.some((s) => s.track.id === 'night')).toBe(false);
    expect(freshStates.some((s) => s.track.id === 'evening')).toBe(true);

    // Legacy save with existing night progress retains earned night trophy
    const legacy = createFreshSave();
    legacy.trophy.n.night = 20;
    const legacyStates = computeTrophyStates(legacy, 1);
    const kept = legacyStates.find((s) => s.track.id === 'night');
    expect(kept).toBeDefined();
    expect(kept?.reached).toBe(2);
    expect(kept?.done).toBe(true);
  });

  it('accelerates level chest flight, multi-chest cadence, and lid pop in Fast Mode', () => {
    // Standard mode preserves exact baseline timings
    expect(chestFlightDuration(0, false, true)).toBe(CHEST_FLIGHT_NORMAL_MS);
    expect(chestFlightDuration(3, false, true)).toBe(CHEST_FLIGHT_NORMAL_MS);
    expect(chestLaunchGap(0, false)).toBe(CHEST_GAP_NORMAL_MS);
    expect(chestLaunchGap(20, false)).toBe(CHEST_GAP_NORMAL_MS);
    expect(chestLidPopDuration(false)).toBe(500);

    // Fast Mode cuts regular chest flight by ~4x and respects keepHighCeremony for gold tier
    const fastRegular = chestFlightDuration(0, true, true);
    const fastGoldCeremony = chestFlightDuration(3, true, true);
    const fastGoldNoCeremony = chestFlightDuration(3, true, false);
    expect(fastRegular).toBeLessThan(CHEST_FLIGHT_NORMAL_MS / 3);
    expect(fastGoldCeremony).toBeGreaterThan(fastRegular);
    expect(fastGoldCeremony).toBeLessThan(CHEST_FLIGHT_NORMAL_MS / 2);
    expect(fastGoldNoCeremony).toBe(fastRegular);

    // Stacked chest queues launch faster as backlog grows
    const gapSmall = chestLaunchGap(2, true);
    const gapMedium = chestLaunchGap(6, true);
    const gapLarge = chestLaunchGap(10, true);
    const gapHuge = chestLaunchGap(20, true);
    expect(gapSmall).toBeLessThan(CHEST_GAP_NORMAL_MS / 3);
    expect(gapMedium).toBeLessThan(gapSmall);
    expect(gapLarge).toBeLessThan(gapMedium);
    expect(gapHuge).toBeLessThan(gapLarge);
    expect(chestLidPopDuration(true)).toBeLessThan(200);
  });

  it('computes spatial stereo pan, micro-humanization, chest combo ramp, and graded trophy profiles', () => {
    // Stereo pan maps [0..width] -> [-MAX_STEREO_PAN..+MAX_STEREO_PAN] and handles bad widths safely
    expect(panFromX(0, 1280)).toBeCloseTo(-MAX_STEREO_PAN);
    expect(panFromX(640, 1280)).toBeCloseTo(0);
    expect(panFromX(1280, 1280)).toBeCloseTo(MAX_STEREO_PAN);
    expect(panFromX(-200, 1280)).toBeCloseTo(-MAX_STEREO_PAN);
    expect(panFromX(9999, 1280)).toBeCloseTo(MAX_STEREO_PAN);
    expect(panFromX(300, 0)).toBe(0);

    // Humanize stays symmetrically bounded around the base frequency
    expect(humanize(1000, 0.04, () => 0)).toBeCloseTo(960);
    expect(humanize(1000, 0.04, () => 0.5)).toBeCloseTo(1000);
    expect(humanize(1000, 0.04, () => 1)).toBeCloseTo(1040);

    // Chest combo pitch strictly rises across the first 11 steps and caps cleanly for giant batches
    let prev = 0;
    for (let i = 0; i < 11; i++) {
      const f = chestComboFrequency(i);
      expect(f).toBeGreaterThan(prev);
      prev = f;
    }
    expect(chestComboFrequency(25)).toBeLessThanOrEqual(2350);
    expect(chestComboFrequency(25)).toBeGreaterThanOrEqual(1700);

    // Trophy unlock profiles scale up in note count and decay across grades 0..4
    const bronze = trophyStageProfile(0);
    const gold = trophyStageProfile(3);
    const ur = trophyStageProfile(4);
    expect(bronze.notes.length).toBeLessThan(gold.notes.length);
    expect(gold.notes.length).toBeLessThan(ur.notes.length);
    expect(bronze.sparkle).toBe(false);
    expect(gold.sparkle).toBe(true);
    expect(ur.padNotes?.length).toBeGreaterThan(0);
  });

  it('maps historical figures and eras to distinct cultural acoustic signatures', () => {
    const tut = snapshot(findHistorical('Tutankhamun'), 180);
    const socrates = snapshot(findHistorical('Socrates'), 480);
    const confucius = snapshot(findHistorical('Confucius'), 480);
    const einstein = snapshot(findHistorical('Albert Einstein'), 480);

    expect(cultureSoundKey(tut)).toBe('egypt_mideast');
    expect(cultureSoundKey(socrates)).toBe('europe_classic');
    expect(cultureSoundKey(confucius)).toBe('east_asia');
    expect(cultureSoundKey(einstein)).toBe('modern');
    expect(cultureSoundKey({ year: -12000, region: '东非' })).toBe('prehistoric');
    expect(cultureSoundKey({ year: -250, region: '南亚' })).toBe('south_asia');
    expect(cultureSoundKey({ year: 1400, region: '美洲' })).toBe('africa_americas');

    for (const sample of [tut, socrates, confucius, einstein]) {
      const idx = cultureSoundIndex(sample);
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(CULTURE_SOUND_KEYS.length);
    }
  });

  it('translates new Phase 1 & Phase 2 phrases to en and zh-Hant', () => {
    expect(tr('市场（7 项可领取）', 'en')).toBe('Market (7 available)');
    expect(tr('差 2 抽必出', 'en')).toBe('Guaranteed in 2');
    expect(tr('在晚间 20–24 点开启 20 包', 'en')).toBe('Open 20 packs between 8 pm and midnight');
    expect(tr('同世约 35 年', 'en')).toBe('~35 yrs overlap');
    expect(tr('名人录', 'en')).toBe('Historical Atlas');
    expect(tr('快速模式大幅缩短撕封口、翻卡、开宝箱与连开耗时', 'en')).toBe(
      'Speeds up tearing, card flips, level chests, and multi-open pacing',
    );
    expect(tr('同时代相遇', 'zh-Hant')).toBe('同時代相遇');
  });
});
