import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AUTH_EMAIL_DOMAIN,
  sanitizeEmailDomain,
  usernameToSyntheticEmail,
  validateDisplayName,
  validatePassword,
  validateUsername,
} from '@/core/username';
import {
  generateRandomAvatarSeed,
  normalizeAvatarKey,
  renderPixelAvatarSvg,
  resolveAvatarSeed,
} from '@/core/pixelAvatar';
import {
  LUCK_MIN_CARDS,
  computeCompositeScore,
  computeLeaderboardSnapshot,
  formatLuckBp,
  snapshotToDbRow,
} from '@/core/leaderboardMetrics';
import {
  isSaveEmpty,
  mergeSaveData,
  savesDifferMeaningfully,
  summarizeSave,
} from '@/core/saveSync';
import { createFreshSave } from '@/core/store';
import { identityOf, personKey, snapshot } from '@/core/person';
import { HISTORICAL_ROWS } from '@/data/historical/rows';

describe('Username, DisplayName & Synthetic Email Validation', () => {
  it('validates and normalizes usernames cleanly', () => {
    expect(validateUsername('  Archivist_01  ')).toEqual({ ok: true, username: 'archivist_01' });
    expect(validateUsername('ab').ok).toBe(false);
    expect(validateUsername('a'.repeat(25)).ok).toBe(false);
    expect(validateUsername('bad user').ok).toBe(false);
    expect(validateUsername('中文账号').ok).toBe(false);
    expect(validateUsername('valid-user_9').ok).toBe(true);
  });

  it('validates display names and passwords with clear bounds', () => {
    expect(validateDisplayName('  历史观察者  ')).toEqual({ ok: true, displayName: '历史观察者' });
    expect(validateDisplayName('', 'fallback_u')).toEqual({ ok: true, displayName: 'fallback_u' });
    expect(validateDisplayName('a'.repeat(25)).ok).toBe(false);

    expect(validatePassword('12345').ok).toBe(false);
    expect(validatePassword('123456')).toEqual({ ok: true, password: '123456' });
  });

  it('rejects GoTrue-disallowed reserved TLDs and maps usernames safely', () => {
    expect(sanitizeEmailDomain('users.gachalab.local')).toBe(DEFAULT_AUTH_EMAIL_DOMAIN);
    expect(sanitizeEmailDomain('users.gachalab.invalid')).toBe(DEFAULT_AUTH_EMAIL_DOMAIN);
    expect(sanitizeEmailDomain('users.example')).toBe(DEFAULT_AUTH_EMAIL_DOMAIN);
    expect(sanitizeEmailDomain('players.mygame.org')).toBe('players.mygame.org');
    expect(usernameToSyntheticEmail('Admin_1', 'players.mygame.org')).toBe('admin_1@players.mygame.org');
  });
});

describe('Leaderboard Metrics & 5-Dimension Snapshot', () => {
  const historicalKeys = (count: number) =>
    HISTORICAL_ROWS.slice(0, count).map((r) => personKey(snapshot(identityOf(r[0]), 420)));

  it('computes deterministic composite score and obeys luck eligibility threshold', () => {
    const small = createFreshSave();
    small.keys = historicalKeys(5);
    small.level.lv = 12;
    small.draws = 8;
    small.chronicles = 30;
    small.nameOverrides[small.keys[0]] = '自定义英雄名';

    const snapSmall = computeLeaderboardSnapshot(small);
    expect(snapSmall.level).toBe(12);
    expect(snapSmall.totalCards).toBe(5);
    expect(snapSmall.historicalUnique).toBe(5);
    expect(snapSmall.luckEligible).toBe(false);
    expect(snapSmall.topCardKey).not.toBeNull();
    expect(snapSmall.topCardScore).toBeGreaterThan(0);
    expect(snapSmall.compositeScore).toBe(
      computeCompositeScore({
        level: snapSmall.level,
        totalCards: snapSmall.totalCards,
        historicalUnique: snapSmall.historicalUnique,
        urCount: snapSmall.urCount,
        ssrCount: snapSmall.ssrCount,
        srCount: snapSmall.srCount,
        litRegions: snapSmall.litRegions,
        nationsCount: snapSmall.nationsCount,
        topCardScore: snapSmall.topCardScore,
      }),
    );

    const dbRow = snapshotToDbRow('00000000-0000-0000-0000-000000000001', snapSmall);
    expect(dbRow.composite_score).toBe(snapSmall.compositeScore);
    expect(dbRow.historical_unique).toBeLessThanOrEqual(dbRow.total_cards);
    expect(dbRow.ur_count + dbRow.ssr_count + dbRow.sr_count).toBeLessThanOrEqual(dbRow.total_cards);

    // Reach LUCK_MIN_CARDS threshold
    const big = createFreshSave();
    big.keys = historicalKeys(LUCK_MIN_CARDS + 2);
    big.draws = 25;
    const snapBig = computeLeaderboardSnapshot(big);
    expect(snapBig.luckEligible).toBe(true);
    expect(snapBig.luckRateBp).toBeGreaterThanOrEqual(0);
    expect(snapBig.luckRateBp).toBeLessThanOrEqual(10_000);
    expect(formatLuckBp(1845)).toBe('18.45%');
  });
});

describe('Cloud Save Comparison & Smart Merge', () => {
  const keys = HISTORICAL_ROWS.slice(0, 6).map((r) => personKey(snapshot(identityOf(r[0]), 360)));

  it('detects empty saves, meaningful differences, and merges non-destructively', () => {
    const fresh = createFreshSave();
    expect(isSaveEmpty(fresh)).toBe(true);

    const local = createFreshSave();
    local.keys = [keys[0], keys[1], keys[2]];
    local.favorites = [keys[0]];
    local.level = { lv: 15, charge: 4, tints: [1, 2, 2, 3] };
    local.draws = 40;
    local.chronicles = 120;
    local.packs['base:1'] = 7;
    local.claimedRewards = ['theme:five-eras'];
    local.nameOverrides[keys[0]] = '本地命名';

    const cloud = createFreshSave();
    cloud.keys = [keys[2], keys[3], keys[4], keys[5]];
    cloud.favorites = [keys[4]];
    cloud.level = { lv: 18, charge: 2, tints: [0, 3] };
    cloud.draws = 55;
    cloud.chronicles = 95;
    cloud.packs['base:1'] = 3;
    cloud.packs['famous:1'] = 2;
    cloud.claimedRewards = ['famous:pharaohs:1'];
    cloud.nameOverrides[keys[4]] = '云端命名';

    expect(isSaveEmpty(local)).toBe(false);
    expect(savesDifferMeaningfully(local, cloud)).toBe(true);
    expect(savesDifferMeaningfully(local, structuredClone(local))).toBe(false);

    const merged = mergeSaveData(local, cloud);
    expect(merged.keys.length).toBe(6);
    expect(new Set(merged.keys)).toEqual(new Set(keys));
    expect(new Set(merged.favorites)).toEqual(new Set([keys[0], keys[4]]));
    expect(merged.level.lv).toBe(18);
    expect(merged.draws).toBe(55);
    expect(merged.chronicles).toBe(120);
    expect(merged.packs['base:1']).toBe(7);
    expect(merged.packs['famous:1']).toBe(2);
    expect(merged.claimedRewards).toContain('theme:five-eras');
    expect(merged.claimedRewards).toContain('famous:pharaohs:1');
    expect(merged.nameOverrides[keys[0]]).toBe('本地命名');
    expect(merged.nameOverrides[keys[4]]).toBe('云端命名');

    const summary = summarizeSave(merged);
    expect(summary.totalCards).toBe(6);
    expect(summary.level).toBe(18);
  });
});

describe('Deterministic 16x16 Pixel Avatar Generator', () => {
  it('generates valid random px:<hex> seeds, validates keys, and renders crisp deterministic SVG', () => {
    const s1 = generateRandomAvatarSeed();
    const s2 = generateRandomAvatarSeed();
    expect(s1).toMatch(/^px:[0-9a-f]{8}$/);
    expect(s2).toMatch(/^px:[0-9a-f]{8}$/);
    expect(normalizeAvatarKey('  PX:Ab12Cd34 ')).toBe('px:ab12cd34');
    expect(normalizeAvatarKey('<script>alert(1)</script>')).toBeNull();

    // Same seed produces identical SVG; fallback derives deterministically from username
    const svgA = renderPixelAvatarSvg(s1, 'alice');
    const svgB = renderPixelAvatarSvg(s1, 'bob');
    expect(svgA).toBe(svgB);
    expect(svgA).toContain('viewBox="0 0 16 16"');
    expect(svgA).toContain('shape-rendering="crispEdges"');
    expect(svgA).toContain('<rect ');

    const fallback1 = resolveAvatarSeed(null, 'archivist');
    const fallback2 = resolveAvatarSeed(undefined, 'Archivist');
    expect(fallback1).toBe(fallback2);
    expect(fallback1).toMatch(/^px:[0-9a-f]{8}$/);
  });
});
