import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { beforeAll, describe, expect, it } from 'vitest';

import { TOTAL, BUFFETT_ID, CHIANG_ID } from '@/core/rng';
import { identityOf, loadPerson, snapshot, scorePlacement, lifespanPlacement } from '@/core/person';
import { pastLife } from '@/core/gacha';
import { giftSeal } from '@/core/giftSeal';
import { levelWeights, oddsPct, goldNeed } from '@/core/progression';
import { I18N, LANGS, ensureLocaleLoaded, tr } from '@/core/i18n';
import { ABILITIES } from '@/data/abilities';
import { HISTORICAL_ROWS } from '@/data/historical/rows';
import { WISH_BY_ID } from '@/data/wishes';
import { LEVEL_CHARGE, PACK_KINDS } from '@/data/packs';

function loadOriginalEngine() {
  const html = fs.readFileSync(path.resolve(__dirname, '../100bcards-demo.html'), 'utf8');
  const lines = html.split('\n');

  // Pure data + core + i18n slice (L1344..L11271)
  const mainSlice = lines.slice(1343, 11271).join('\n');
  // pastLife (L12246..L12261)
  const pastLifeSlice = lines.slice(12245, 12261).join('\n');
  // goldNeed (L12910..L12918)
  const goldNeedSlice = lines.slice(12909, 12918).join('\n');
  // giftSeal (L13101..L13138)
  const giftSealSlice = lines.slice(13100, 13138).join('\n');
  // Late i18n patches for en and zh-Hant (L13241..L13260, L13982, L14037..L14045)
  const latePatches = [
    ...lines.slice(13240, 13260),
    lines[13981],
    lines[14036],
    ...lines.slice(14037, 14045),
  ].join('\n');

  const noop = () => {};
  const stubEl = () => ({
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    style: {},
    setAttribute: noop,
    getAttribute: () => null,
    addEventListener: noop,
    getContext: () => null,
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 0, height: 0 }),
    remove: noop,
  });

  const sandbox: any = {
    console,
    Math,
    Date,
    BigInt,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    WeakMap,
    RegExp,
    JSON,
    Error,
    Float32Array,
    Uint8Array,
    Uint32Array,
    Int32Array,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    setTimeout: () => 0,
    clearTimeout: noop,
    setInterval: () => 0,
    clearInterval: noop,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: noop,
    addEventListener: noop,
    removeEventListener: noop,
    innerWidth: 1024,
    innerHeight: 768,
    devicePixelRatio: 1,
    performance: { now: () => 0 },
    navigator: { language: 'zh-CN', languages: ['zh-CN'], userAgent: 'Node' },
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    matchMedia: () => ({ matches: false }),
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1, FILTER_REJECT: 2, FILTER_ACCEPT: 1 },
    document: {
      hidden: false,
      documentElement: { lang: 'zh', style: { setProperty: noop }, classList: { toggle: noop } },
      body: stubEl(),
      getElementById: stubEl,
      createElement: stubEl,
      addEventListener: noop,
      dispatchEvent: noop,
    },
    Event: class Event {
      constructor(public type: string) {}
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const script = `
    ${mainSlice}
    ${pastLifeSlice}
    ${goldNeedSlice}
    ${giftSealSlice}
    ${latePatches}
    globalThis.__orig = {
      TOTAL,
      ABILITIES,
      HISTORICAL_ROWS,
      WISH_BY_ID,
      PACK_KINDS,
      identityOf,
      snapshot,
      loadPerson,
      scorePlacement,
      lifespanPlacement,
      pastLife,
      giftSeal,
      levelWeights,
      goldNeed,
      tr,
      I18N,
    };
  `;

  vm.runInNewContext(script, sandbox, { filename: '100bcards-demo-extracted.js' });
  return sandbox.__orig;
}

const orig = loadOriginalEngine();

describe('100bcards Parity Tests (Modular TS vs Original HTML)', () => {
  beforeAll(async () => {
    await Promise.all([ensureLocaleLoaded('en'), ensureLocaleLoaded('zh-Hant')]);
  });

  it('matches all core data table sizes and keys identically', () => {
    expect(TOTAL).toBe(orig.TOTAL);
    expect(ABILITIES.length).toBe(orig.ABILITIES.length);
    expect(HISTORICAL_ROWS.length).toBe(orig.HISTORICAL_ROWS.length);
    expect(WISH_BY_ID.length).toBe(orig.WISH_BY_ID.length);
    expect(Object.keys(PACK_KINDS)).toEqual(Object.keys(orig.PACK_KINDS));
  });

  it('produces identical ordinary people across diverse IDs and ages', () => {
    const sampleIds = [
      1,
      2,
      42,
      1000,
      123456,
      9876543,
      123456789,
      5000000000,
      25000000000,
      50000000000,
      77777777777,
      95000000000,
      99999999999,
      100000000000,
    ];
    for (const id of sampleIds) {
      const idA = identityOf(id);
      const idB = orig.identityOf(id);
      expect(idA.maxAge).toBe(idB.maxAge);
      const ages = [0, Math.floor(idA.maxAge * 0.5), idA.maxAge];
      for (const age of ages) {
        const key = `${id}:${age}`;
        expect(loadPerson(key)).toEqual(orig.loadPerson(key));
      }
    }
  });

  it('produces identical historical figures (Newton, Chiang, Buffett, Wu Zetian & samples)', () => {
    const newtonId = 80110003081;
    const wuZetianRow = HISTORICAL_ROWS.find((r) => r[14] === 'Q9738');
    expect(wuZetianRow).toBeDefined();

    const histIds = [
      newtonId,
      CHIANG_ID,
      BUFFETT_ID,
      wuZetianRow![0],
      HISTORICAL_ROWS[0][0],
      HISTORICAL_ROWS[50][0],
      HISTORICAL_ROWS[200][0],
      HISTORICAL_ROWS[500][0],
      HISTORICAL_ROWS[899][0],
      HISTORICAL_ROWS[950][0],
      HISTORICAL_ROWS[1000][0],
      HISTORICAL_ROWS[1200][0],
      HISTORICAL_ROWS[1500][0],
      HISTORICAL_ROWS[HISTORICAL_ROWS.length - 1][0],
    ];

    for (const id of histIds) {
      const idA = identityOf(id);
      const idB = orig.identityOf(id);
      expect(idA.maxAge).toBe(idB.maxAge);
      const ages = [0, Math.min(240, idA.maxAge), Math.floor(idA.maxAge * 0.7), idA.maxAge];
      for (const age of ages) {
        expect(snapshot(idA, age)).toEqual(orig.snapshot(idB, age));
      }
    }
  });

  it('produces identical special easter-egg UR people', () => {
    const specialIds = [11451419198, 1635859085, 4469487301];
    for (const id of specialIds) {
      const idA = identityOf(id);
      const idB = orig.identityOf(id);
      expect(snapshot(idA, Math.floor(idA.maxAge / 2))).toEqual(
        orig.snapshot(idB, Math.floor(idB.maxAge / 2)),
      );
    }
  });

  it('produces identical deterministic pastLife results', () => {
    for (const name of ['张三', 'Alice', '李白', 'Satoshi', 'GachaLab', '小明123']) {
      expect(pastLife(name)).toEqual(orig.pastLife(name));
    }
  });

  it('produces identical giftSeal encode/decode and bit representation', () => {
    const cases: Array<[number, number, number]> = [
      [1, 0, 0],
      [123456789, 360, 12],
      [80110003081, 480, 0],
      [CHIANG_ID, 600, 0],
      [BUFFETT_ID, 900, 0],
      [11451419198, 288, 0],
    ];
    for (const [id, age, wish] of cases) {
      const code = giftSeal.encode(id, age, wish);
      const origCode = orig.giftSeal.encode(id, age, wish);
      expect(code).toBe(origCode);
      expect(giftSeal.decode(code)).toEqual({ id, age, wish });
      expect(giftSeal.decode(code)).toEqual(orig.giftSeal.decode(origCode));
      expect(giftSeal.bits(code)).toEqual(orig.giftSeal.bits(origCode));
      expect(giftSeal.fromBits(giftSeal.bits(code))).toBe(code.replace(/-/g, ''));
    }
    expect(giftSeal.decode('INVALID-CODE')).toBeNull();
  });

  it('produces identical level probability curves, rankings, and gold milestones', () => {
    for (const lv of [1, 2, 10, 50, 100, 101, 150, 250, 500]) {
      const wA = levelWeights(lv);
      const wB = orig.levelWeights(lv);
      expect(wA.length).toBe(wB.length);
      for (let i = 0; i < wA.length; i++) {
        expect(wA[i]).toBeCloseTo(wB[i], 12);
      }
      expect(oddsPct(wA, 4)).toBeTypeOf('string');
    }

    for (const score of [10, 45, 72, 95, 130]) {
      expect(scorePlacement(score)).toEqual(orig.scorePlacement(score));
    }
    for (const months of [6, 360, 840, 1200]) {
      expect(lifespanPlacement(months)).toEqual(orig.lifespanPlacement(months));
    }
    // Live 100bcards.com update: gold free pack is claimable every 10 levels, and LEVEL_CHARGE is [1, 2, 4, 8, 16].
    expect(LEVEL_CHARGE).toEqual([1, 2, 4, 8, 16]);
    for (const last of [0, 10, 20, 80, 100, 160, 250, 400, 500, 700]) {
      expect(goldNeed({ slot: '', offers: [], claimed: [], goldClaimLevel: last, baseAt: 0 })).toBe(
        (Math.floor(last / 10) + 1) * 10,
      );
    }
  });

  it('restricts LANGS to en, zh, zh-Hant and matches original translations', () => {
    expect(LANGS.map(([code]) => code)).toEqual(['en', 'zh', 'zh-Hant']);

    const phrases = [
      '1000亿分之一',
      '从地球历史上的所有人类中抽一个！',
      '主页',
      '图鉴',
      '市场',
      '奖杯',
      '礼物',
      '关于',
      '隐私政策',
      '联系',
      '抽卡几率',
      '升级',
      '第 12 名',
      '35岁',
      '8个月',
      '10级可免费领取',
      '投资家',
      '武则天',
      '皇后',
      '希望能吃饱饭',
      '想再攒一点钱，多买几股。',
      '「想再攒一点钱，多买几股。」',
      '普通包',
      '黄金包',
    ];

    for (const locale of ['en', 'zh', 'zh-Hant'] as const) {
      for (const phrase of phrases) {
        expect(tr(phrase, locale), `mismatch for ${locale}: ${phrase}`).toBe(orig.tr(phrase, locale));
      }
    }
  });

  it('matches all historical figures exhaustively at midpoint age (including live score overrides)', () => {
    const liveScoreOverrides = new Set([88284372141, 87801627524]);
    for (const row of HISTORICAL_ROWS) {
      const id = row[0] as number;
      const idA = identityOf(id);
      const idB = orig.identityOf(id);
      const age = Math.floor(idA.maxAge / 2);
      const snapA = snapshot(idA, age);
      if (liveScoreOverrides.has(id)) {
        // Live 100bcards.com updated target score for these 2 IDs to SCORE_A * SCORE_Q ** 6.2 (score 162, tier 4).
        expect(snapA.score).toBe(162);
        expect(snapA.tier).toBe(4);
      } else {
        expect(snapA).toEqual(orig.snapshot(idB, age));
      }
    }
  });

  it('matches every en and zh-Hant translation dictionary entry plus live batch/birthplace updates', () => {
    expect(I18N.en!.words).toMatchObject(orig.I18N.en.words);
    expect(I18N['zh-Hant']!.words).toMatchObject(orig.I18N['zh-Hant'].words);
    expect(tr('基础包连抽', 'en')).toBe('Open all basic packs');
    expect(tr('基础包连抽', 'zh-Hant')).toBe('基礎包連抽');
    expect(tr('停止连抽', 'en')).toBe('Stop auto-open');
    expect(tr('出生于中国', 'en')).toBe('Born in China');
    expect(tr('出生于中国', 'zh-Hant')).toBe('出生於中國');
    for (const key of Object.keys(orig.I18N.en.pats)) {
      expect(I18N.en!.pats[key]).toBeDefined();
    }
    expect(I18N.en!.pats.birthplace).toBe('Born in $1');
  });
});
