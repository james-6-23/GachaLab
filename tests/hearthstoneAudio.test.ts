import { beforeAll, describe, expect, it } from 'vitest';
import {
  normalizeHearthstoneManifest,
  resolveHearthstoneAnnouncerCandidates,
  resolveHearthstoneSampleCandidates,
} from '@/core/audioMath';
import {
  BGM_FREQ,
  TAVERN_BARS,
  TAVERN_BGM_SCORE,
  TAVERN_STEPS_PER_BAR,
  TAVERN_STEP_SEC,
  TAVERN_TOTAL_STEPS,
  tavernBgmBarAtStep,
} from '@/core/bgmScore';
import { ensureLocaleLoaded, tr } from '@/core/i18n';
import { SOUND_THEMES, isSoundTheme, prefs } from '@/core/prefs';

describe('Hearthstone Tavern Audio Pack (SFX overrides, Tavern BGM & i18n)', () => {
  beforeAll(async () => {
    await Promise.all([ensureLocaleLoaded('en'), ensureLocaleLoaded('zh-Hant')]);
  });

  it('defaults soundTheme to hearthstone and validates theme identifiers', () => {
    expect(SOUND_THEMES).toEqual(['hearthstone', 'chronicle']);
    expect(prefs.soundTheme).toBe('hearthstone');
    expect(isSoundTheme('hearthstone')).toBe(true);
    expect(isSoundTheme('chronicle')).toBe(true);
    expect(isSoundTheme('invalid')).toBe(false);
    expect(isSoundTheme(null)).toBe(false);
  });

  it('sanitizes custom Hearthstone sample manifests and rejects unsafe paths', () => {
    const clean = normalizeHearthstoneManifest({
      files: {
        legendary: 'legendary.mp3',
        bgm: 'tavern_loop.ogg',
        traversal: '../secret.mp3',
        absolute: '/etc/passwd',
        external: 'https://evil.example/sound.mp3',
        empty: '   ',
      },
      gains: {
        legendary: 1.4,
        bgm: 0.01, // clamped to 0.05
        loud: 99, // clamped to 2.0
        bad: Number.NaN,
      },
    });

    expect(clean.files).toEqual({
      legendary: 'legendary.mp3',
      bgm: 'tavern_loop.ogg',
    });
    expect(clean.gains).toEqual({
      legendary: 1.4,
      bgm: 0.05,
      loud: 2.0,
    });
  });

  it('resolves ordered SFX override candidates and Innkeeper announcer overlay slots', () => {
    // Spread flip encodes (rarityTier + slot * 10)
    expect(resolveHearthstoneSampleCandidates('spreadFlip', 23)).toEqual([
      'spreadFlip_3',
      'legendary',
      'spreadFlip',
    ]);
    expect(resolveHearthstoneSampleCandidates('reveal', 4)).toEqual([
      'reveal_4',
      'golden_legendary',
      'legendary',
      'reveal',
    ]);
    expect(resolveHearthstoneSampleCandidates('burst', 2)).toEqual([
      'burst_2',
      'pack_open',
      'pack_burst',
      'burst',
    ]);
    expect(resolveHearthstoneSampleCandidates('tick', 0)).toEqual(['tick', 'ui_click']);

    // Announcer voiceover slots trigger for Rare (1) through Golden Legendary (4), not Common (0)
    expect(resolveHearthstoneAnnouncerCandidates('spreadFlip', 30)).toEqual([]);
    expect(resolveHearthstoneAnnouncerCandidates('spreadFlip', 31)).toEqual(['rare_vo', 'announcer_1']);
    expect(resolveHearthstoneAnnouncerCandidates('reveal', 3)).toEqual(['legendary_vo', 'announcer_3']);
    expect(resolveHearthstoneAnnouncerCandidates('urDrop', 0)).toEqual([
      'golden_legendary_vo',
      'announcer_4',
      'legendary_vo',
      'announcer_3',
    ]);
  });

  it('defines a valid, seamless 16-bar 6/8 Hearthside Tavern BGM score in D Mixolydian/Major', () => {
    expect(TAVERN_BGM_SCORE.length).toBe(TAVERN_BARS);
    expect(TAVERN_TOTAL_STEPS).toBe(TAVERN_BARS * TAVERN_STEPS_PER_BAR);
    expect(TAVERN_STEP_SEC).toBeGreaterThan(0.12);
    expect(TAVERN_STEP_SEC).toBeLessThan(0.24);

    for (const bar of TAVERN_BGM_SCORE) {
      expect(BGM_FREQ[bar.firstHalf.bass]).toBeGreaterThan(60);
      expect(BGM_FREQ[bar.firstHalf.fifth]).toBeGreaterThan(60);
      expect(BGM_FREQ[bar.secondHalf.bass]).toBeGreaterThan(60);
      expect(bar.firstHalf.chord.length).toBeGreaterThanOrEqual(3);
      expect(bar.firstHalf.lute.length).toBe(4);
      expect(bar.lead.length).toBeGreaterThan(0);
      for (const ev of bar.lead) {
        expect(ev.step).toBeGreaterThanOrEqual(0);
        expect(ev.step).toBeLessThan(TAVERN_STEPS_PER_BAR);
        expect(ev.dur).toBeGreaterThan(0);
        expect(BGM_FREQ[ev.note]).toBeGreaterThan(200);
      }
    }

    expect(tavernBgmBarAtStep(TAVERN_TOTAL_STEPS).barIdx).toBe(0);
    expect(tavernBgmBarAtStep(TAVERN_TOTAL_STEPS).stepInBar).toBe(0);
  });

  it('translates sound theme settings labels across English and Traditional Chinese', () => {
    expect(tr('音效风格', 'en')).toBe('Audio theme');
    expect(tr('炉石酒馆', 'en')).toBe('Hearthstone Tavern');
    expect(tr('星河原声', 'en')).toBe('Starlight Original');
    expect(tr('炉火酒馆 6/8 凯尔特配乐', 'en')).toBe('Hearthside Jig 6/8 tavern loop');
    expect(tr('音效风格', 'zh-Hant')).toBe('音效風格');
    expect(tr('炉石酒馆', 'zh-Hant')).toBe('爐石酒館');
  });
});
