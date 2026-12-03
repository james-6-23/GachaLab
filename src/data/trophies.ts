import type { TrophyStats, TrophyTrack } from '@/types/game';
import { ATTRIBUTES } from '@/data/abilities';

export const TROPHY_GRADES: ReadonlyArray<readonly [string, string]> = [
  ['#f6f8fb', '#8d98ac'],
  ['#6aa8ff', '#1d4fc0'],
  ['#b98cff', '#5a2ac0'],
  ['#ffb347', '#c96a08'],
  ['#ffffff', '#7a3fe0'],
]; // white, blue, purple, orange, rainbow

export const TROPHY_ERAS = [-1000, 500, 1500, 1900] as const;

// a rung is [goal, grade]; grade 0 white, 1 blue, 2 purple, 3 orange, 4 rainbow.
export const TW = 0;
export const TB = 1;
export const TP = 2;
export const TO = 3;
export const TX = 4;

export interface TrophyEvalContext {
  draws: number;
  cardCount: number;
  level: number;
  kindsCount: number;
  favCount: number;
  pastCount: number;
  namesakeCount: number;
  /** 拓片 totals: rubbings collected and figures at ★1 / ★3 / ★5. */
  rubbings: { total: number; star1: number; star3: number; star5: number };
  n: (key: string) => number;
}

export interface TrophyTrackDef extends Omit<TrophyTrack, 'value'> {
  value: (s: TrophyStats, ctx: TrophyEvalContext) => number;
}

const attrTrack = (
  id: string,
  i: number,
  name: string,
  steps: Array<[number, number]>,
): TrophyTrackDef => ({
  id,
  name,
  goal: (n) => `拥有 ${n} 张${ATTRIBUTES[i].name}达到 R 的卡`,
  steps,
  value: (s) => s.attr[i],
});

export const TROPHY_TRACKS: TrophyTrackDef[] = [
  { id: 'open', name: '开包', goal: (n) => `开启 ${n} 包`, steps: [[50, TW], [300, TB], [1000, TP], [2500, TO], [3600, TX]], value: (_s, c) => c.draws },
  { id: 'cards', name: '收藏', goal: (n) => `拥有 ${n} 张卡`, steps: [[50, TW], [300, TB], [1000, TP], [2500, TO], [3600, TX]], value: (_s, c) => c.cardCount },
  { id: 'level', name: '等级', goal: (n) => `升到 ${n} 级`, steps: [[10, TW], [30, TB], [80, TP], [110, TO], [160, TX]], value: (_s, c) => c.level },
  { id: 'r', name: 'R', goal: (n) => `拥有 ${n} 张 R`, steps: [[10, TW], [100, TB], [300, TP], [800, TO], [1200, TX]], value: (s) => s.tiers[1] },
  { id: 'sr', name: 'SR', goal: (n) => `拥有 ${n} 张 SR`, steps: [[1, TW], [20, TB], [80, TP], [250, TO], [350, TX]], value: (s) => s.tiers[2] },
  { id: 'ssr', name: 'SSR', goal: (n) => `拥有 ${n} 张 SSR`, steps: [[1, TB], [5, TP], [15, TO], [25, TX]], value: (s) => s.tiers[3] },
  { id: 'ur', name: 'UR', goal: (n) => `拥有 ${n} 张 UR`, steps: [[1, TP], [3, TO], [6, TX]], value: (s) => s.tiers[4] },
  { id: 'rainbow', name: '全家福', goal: (n) => `集齐 ${n} 种稀有度`, steps: [[5, TP]], value: (s) => s.tiers.filter(Boolean).length },
  { id: 'places', name: '环游', goal: (n) => `收集 ${n} 个地区的人`, steps: [[20, TW], [40, TB], [55, TP], [63, TO], [66, TX]], value: (s) => s.places },
  { id: 'home', name: '同乡会', goal: (n) => `同一个地区收集 ${n} 人`, steps: [[30, TW], [100, TB], [250, TP], [450, TO], [500, TX]], value: (s) => s.placeMax },
  { id: 'eras', name: '穿越', goal: (n) => `五个时代各收集 ${n} 人`, steps: [[10, TW], [50, TB], [150, TP], [350, TO], [480, TX]], value: (s) => s.eraMin },
  { id: 'old', name: '上古', goal: (n) => `收集 ${n} 个公元前 5000 年以前出生的人`, steps: [[10, TW], [50, TB], [150, TP], [400, TO], [480, TX]], value: (s) => s.old },
  { id: 'now', name: '同时代', goal: (n) => `收集 ${n} 个 1950 年以后出生的人`, steps: [[10, TW], [40, TB], [120, TP], [300, TO], [350, TX]], value: (s) => s.now },
  { id: 'roles', name: '百业', goal: (n) => `收集 ${n} 种职业`, steps: [[40, TW], [80, TB], [110, TP], [135, TO], [145, TX]], value: (s) => s.roles },
  { id: 'elders', name: '长寿', goal: (n) => `收集 ${n} 位活过 80 岁的人`, steps: [[5, TW], [20, TB], [60, TP], [150, TO], [180, TX]], value: (s) => s.elders },
  { id: 'century', name: '百岁', goal: (n) => `收集 ${n} 位活过 100 岁的人`, steps: [[1, TP], [3, TO], [5, TX]], value: (s) => s.century },
  { id: 'babies', name: '襁褓', goal: (n) => `收集 ${n} 个不满 1 岁的人`, steps: [[30, TW], [150, TB], [500, TP], [1200, TO], [1500, TX]], value: (s) => s.babies },
  { id: 'talents', name: '博学', goal: (n) => `收集 ${n} 种不同的天赋`, steps: [[60, TW], [120, TB], [170, TP], [200, TO], [212, TX]], value: (s) => s.talents },
  { id: 'gifted', name: '多才', goal: (n) => `拥有 ${n} 张带 3 个以上天赋的卡`, steps: [[10, TW], [60, TB], [250, TP], [700, TO], [900, TX]], value: (s) => s.gifted },
  { id: 'genius', name: '天纵', goal: (n) => `拥有 ${n} 个 SSR 以上的天赋`, steps: [[1, TB], [5, TP], [12, TO], [15, TX]], value: (s) => s.genius },
  { id: 'peak', name: '极致', goal: (n) => `拥有 ${n} 张单项属性达到 SSR 的卡`, steps: [[1, TB], [10, TP], [40, TO], [60, TX]], value: (s) => s.peak },
  { id: 'hex', name: '六边形', goal: (n) => `拥有 ${n} 张六项属性都不低于 60 的卡`, steps: [[1, TB], [10, TP], [40, TO], [70, TX]], value: (s) => s.hex },
  attrTrack('body', 0, '强健', [[20, TW], [100, TB], [300, TP], [800, TO], [1200, TX]]),
  attrTrack('mind', 1, '聪慧', [[20, TW], [100, TB], [300, TP], [800, TO], [1200, TX]]),
  attrTrack('joy', 2, '喜乐', [[20, TW], [100, TB], [250, TP], [700, TO], [960, TX]]),
  attrTrack('fame', 3, '闻名', [[1, TB], [3, TP], [8, TO], [12, TX]]),
  attrTrack('looks', 4, '俊美', [[10, TW], [60, TB], [200, TP], [500, TO], [720, TX]]),
  attrTrack('luck', 5, '幸运', [[5, TW], [20, TB], [60, TP], [150, TO], [210, TX]]),
  { id: 'kinds', name: '尝鲜', goal: (n) => `开过 ${n} 种卡包`, steps: [[3, TW], [10, TB], [25, TP], [40, TO], [55, TX]], value: (_s, c) => c.kindsCount },
  { id: 'ten', name: '豪气', goal: (n) => `开启 ${n} 个 10 张的卡包`, steps: [[1, TB], [5, TP], [20, TO], [30, TX]], value: (_s, c) => c.n('ten') },
  { id: 'gold', name: '淘金', goal: (n) => `开启 ${n} 个黄金包`, steps: [[1, TW], [5, TB], [15, TP], [30, TO], [36, TX]], value: (_s, c) => c.n('gold') },
  { id: 'blue', name: '识货', goal: (n) => `开启 ${n} 个稀有类卡包`, steps: [[3, TW], [15, TB], [50, TP], [120, TO], [150, TX]], value: (_s, c) => c.n('blue') },
  { id: 'twin', name: '双喜', goal: (n) => `${n} 次在一包里开出 2 张以上 SR`, steps: [[1, TB], [5, TP], [15, TO], [24, TX]], value: (_s, c) => c.n('twin') },
  { id: 'hot', name: '欧气', goal: (n) => `连续 ${n} 包都开出 R 以上`, steps: [[3, TW], [5, TB], [7, TP], [9, TO], [10, TX]], value: (_s, c) => c.n('hotMax') },
  { id: 'dry', name: '非酋', goal: (n) => `连续 ${n} 包只开出 N`, steps: [[8, TB], [12, TP], [15, TO], [16, TX]], value: (_s, c) => c.n('dryMax') },
  { id: 'night', retired: true, name: '夜猫子', goal: (n) => `在凌晨 0–5 点开启 ${n} 包`, steps: [[1, TB], [20, TP], [60, TO], [90, TX]], value: (_s, c) => c.n('night') },
  { id: 'evening', name: '夜读', goal: (n) => `在晚间 20–24 点开启 ${n} 包`, steps: [[1, TB], [20, TP], [60, TO], [90, TX]], value: (_s, c) => c.n('evening') },
  { id: 'dawn', name: '早起', goal: (n) => `在清晨 5–8 点开启 ${n} 包`, steps: [[1, TB], [20, TP], [60, TO], [90, TX]], value: (_s, c) => c.n('dawn') },
  { id: 'streak', name: '常来', goal: (n) => `连续 ${n} 天开包`, steps: [[2, TW], [4, TB], [7, TP], [14, TO], [20, TX]], value: (_s, c) => c.n('streak') },
  { id: 'market', name: '常客', goal: (n) => `在市场领取 ${n} 包`, steps: [[10, TW], [40, TB], [100, TP], [250, TO], [300, TX]], value: (_s, c) => c.n('market') },
  { id: 'refresh', retired: true, name: '挑剔', goal: (n) => `刷新货架 ${n} 次`, steps: [[5, TW], [20, TB], [60, TP], [150, TO], [180, TX]], value: (_s, c) => c.n('refresh') },
  { id: 'past', name: '前世', goal: (n) => `回忆起 ${n} 个前世`, steps: [[1, TB], [5, TP], [15, TO], [24, TX]], value: (_s, c) => c.pastCount },
  { id: 'namesake', name: '同名', goal: (n) => `找到 ${n} 个同名的人`, steps: [[1, TB], [5, TP], [15, TO], [24, TX]], value: (_s, c) => c.namesakeCount },
  { id: 'fav', name: '心头好', goal: (n) => `收藏 ${n} 张卡`, steps: [[5, TW], [20, TB], [50, TP], [100, TO], [120, TX]], value: (_s, c) => c.favCount },
  { id: 'shares', name: '分享', goal: (n) => `分享 ${n} 次卡片`, steps: [[1, TW], [5, TB], [20, TP], [50, TO], [60, TX]], value: (_s, c) => c.n('shares') },
  { id: 'gifts', name: '礼物', goal: (n) => `领取 ${n} 份礼物`, steps: [[1, TB], [5, TP], [15, TO], [24, TX]], value: (_s, c) => c.n('gifts') },
  { id: 'ads', retired: true, name: '支持', goal: (n) => `${n} 次`, steps: [[3, TW], [10, TB], [30, TP], [80, TO], [120, TX]], value: (_s, c) => c.n('ads') },
  { id: 'rubbing', name: '拓印', goal: (n) => `累计获得 ${n} 张拓片`, steps: [[5, TW], [30, TB], [100, TP], [300, TO], [600, TX]], value: (_s, c) => c.rubbings.total },
  { id: 'starUp', name: '升星', goal: (n) => `${n} 位历史名人达到 ★1`, steps: [[1, TW], [10, TB], [40, TP], [100, TO], [250, TX]], value: (_s, c) => c.rubbings.star1 },
  { id: 'gilded', name: '镶金', goal: (n) => `${n} 位历史名人达到 ★3`, steps: [[1, TB], [5, TP], [20, TO], [60, TX]], value: (_s, c) => c.rubbings.star3 },
  { id: 'prism', name: '流光', goal: (n) => `${n} 位历史名人达到 ★5`, steps: [[1, TP], [3, TO], [10, TX]], value: (_s, c) => c.rubbings.star5 },
  { id: 'total', name: '奖杯', goal: (n) => `获得 ${n} 个奖杯`, steps: [[20, TW], [50, TB], [90, TP], [140, TO], [190, TX]], value: (s) => s.total },
];

export const stepGoal = (track: TrophyTrackDef, k: number): number => track.steps[k][0];
export const stepGrade = (track: TrophyTrackDef, k: number): number => (k < 0 ? -1 : track.steps[k][1]);
