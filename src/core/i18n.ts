import type { LocaleCode } from '@/types/game';
import type { LocalePack } from '@/data/i18n/en';
import { historicalProfileWishes } from '@/data/historical/editorial';
import { NAME_LATIN } from '@/data/names';

export const LANGS: ReadonlyArray<readonly [LocaleCode, string]> = [
  ['en', 'English'],
  ['zh', '简体中文'],
  ['zh-Hant', '繁體中文'],
];

export const I18N: Partial<Record<LocaleCode, LocalePack>> = {};

let zhHantConverter: (s: string) => string = (s) => s;
const localeLoads = new Map<LocaleCode, Promise<void>>();

/**
 * Lazily loads the requested locale dictionary chunk on demand.
 * Simplified Chinese ('zh') is native and requires zero extra download.
 */
export async function ensureLocaleLoaded(code: LocaleCode): Promise<void> {
  if (code === 'zh' || I18N[code]?.ready) return;
  let pending = localeLoads.get(code);
  if (!pending) {
    pending = (async () => {
      if (code === 'en') {
        const mod = await import('@/data/i18n/en');
        I18N.en = mod.buildEnPack();
      } else if (code === 'zh-Hant') {
        const mod = await import('@/data/i18n/zhHant');
        zhHantConverter = mod.toHant;
        I18N['zh-Hant'] = mod.buildZhHantPack();
      }
    })();
    localeLoads.set(code, pending);
  }
  await pending;
}

export function toHant(s: string): string {
  return zhHantConverter(s);
}

export // patterns: id, regex over the Chinese text. $1.. in a language's template are filled with the (translated) captures.
const I18N_PATS=[
  ['lv',/^([\d,]+) 级$/],['lvSplash',/^([\d,]+)级$/],['pts',/^([\d,]+) 分$/],['cards',/^([\d,]+)张$/],['times',/^([\d,]+) ?次$/],['countX',/^×([\d,]+)$/],
  ['birthplace',/^出生于(.+)$/],
  ['bornDBC',/^公元前([\d,]+)年([\d,]+)月([\d,]+)日出生$/],['bornD',/^公元([\d,]+)年([\d,]+)月([\d,]+)日出生$/],['yearAD',/^公元([\d,]+)年$/],['yearsM',/^年([\d,]+)个月$/],['quote',/^「(.+)」$/],['rankOf',/^第 ([\d,]+) 名 \/ ([\d,]+) 人$/],['rankN',/^第 ([\d,]+) 名$/],['peopleN',/^([\d,]+) 人$/],['beyond',/^超越了 ([\d.]+)% 的人类。$/],['tooEarly',/^(.+)要到 (-?\d+) 年前后才出现。$/],
  ['bornBC',/^公元前([\d,]+)年出生$/],['bornMBC',/^公元前([\d,]+)年([\d,]+)月出生$/],['bornM',/^公元([\d,]+)年([\d,]+)月出生$/],['topOf',/^全人类排名前([\d,]+)分之一$/],['born',/^(?:公元)?([\d,]+)年出生$/],['yearBC',/^公元前([\d,]+)年$/],['year',/^([\d,]+)年$/],
  ['ageY',/^([\d,]+)岁$/],['ageYM',/^([\d,]+)岁([\d,]+)个月$/],['ageM',/^([\d,]+)个月$/],['yearsMonths',/^岁([\d,]+)个月$/],
  ['collected',/^已收录 ([\d,]+) 张卡 · ([\d,]+) 张已收藏$/],['rankAria',/^(\w+) ([\d,]+)，查看卡片排名$/],
  ['attrAria',/^(.+)，([\d,]+) 分(?:，(\w+)级)?，超越了 ([\d.]+)% 的人类，查看排名$/],
  ['giftQuota',/^今日已领取 (\d+) \/ (\d+) 份礼物$/],
  ['shelfReset',/^货架重置$/],['goldLv',/^([\d,]+)级可免费领取$/],
  ['g_open',/^开启 ([\d,]+) 包$/],['g_cards',/^拥有 ([\d,]+) 张卡$/],['g_level',/^升到 ([\d,]+) 级$/],['g_tier',/^拥有 ([\d,]+) 张 (R|SR|SSR|UR)$/],['g_rainbow',/^集齐 ([\d,]+) 种稀有度$/],
  ['g_places',/^收集 ([\d,]+) 个地区的人$/],['g_home',/^同一个地区收集 ([\d,]+) 人$/],['g_eras',/^五个时代各收集 ([\d,]+) 人$/],['g_old',/^收集 ([\d,]+) 个公元前 5000 年以前出生的人$/],
  ['g_now',/^收集 ([\d,]+) 个 1950 年以后出生的人$/],['g_roles',/^收集 ([\d,]+) 种职业$/],['g_elders',/^收集 ([\d,]+) 位活过 80 岁的人$/],['g_century',/^收集 ([\d,]+) 位活过 100 岁的人$/],
  ['g_babies',/^收集 ([\d,]+) 个不满 1 岁的人$/],['g_talents',/^收集 ([\d,]+) 种不同的天赋$/],['g_gifted',/^拥有 ([\d,]+) 张带 3 个以上天赋的卡$/],['g_genius',/^拥有 ([\d,]+) 个 SSR 以上的天赋$/],
  ['g_peak',/^拥有 ([\d,]+) 张单项属性达到 SSR 的卡$/],['g_hex',/^拥有 ([\d,]+) 张六项属性都不低于 60 的卡$/],['g_attr',/^拥有 ([\d,]+) 张(.+)达到 R 的卡$/],
  ['g_kinds',/^开过 ([\d,]+) 种卡包$/],['g_ten',/^开启 ([\d,]+) 个 10 张的卡包$/],['g_gold',/^开启 ([\d,]+) 个黄金包$/],['g_blue',/^开启 ([\d,]+) 个稀有类卡包$/],
  ['g_twin',/^([\d,]+) 次在一包里开出 2 张以上 SR$/],['g_hot',/^连续 ([\d,]+) 包都开出 R 以上$/],['g_dry',/^连续 ([\d,]+) 包只开出 N$/],['g_night',/^在凌晨 0–5 点开启 ([\d,]+) 包$/],['g_evening',/^在晚间 20–24 点开启 ([\d,]+) 包$/],
  ['g_dawn',/^在清晨 5–8 点开启 ([\d,]+) 包$/],['g_streak',/^连续 ([\d,]+) 天开包$/],['g_market',/^在市场领取 ([\d,]+) 包$/],['g_refresh',/^刷新货架 ([\d,]+) 次$/],
  ['g_past',/^回忆起 ([\d,]+) 个前世$/],['g_namesake',/^找到 ([\d,]+) 个同名的人$/],['g_fav',/^收藏 ([\d,]+) 张卡$/],['g_shares',/^分享 ([\d,]+) 次卡片$/],['g_gifts',/^领取 ([\d,]+) 份礼物$/],
  ['g_total',/^获得 ([\d,]+) 个奖杯$/],
  ['expGain',/^(.+) exp\+([\d,]+)$/],['pastOf',/^(.+)的前世是：$/],
  ['marketAria',/^市场（([\d,]+) 项可领取）$/],
  ['scoreAria',/^综合评分 ([\d,]+) 分，查看卡片排名$/],
  ['firstTier',/^首张 (N|R|SR|SSR|UR)$/],
  ['batchLead',/^即将连续开启「(.+)」，当前库存 ×([\d,]+)。$/],
  ['batchAllBtn',/^全部连开 ×([\d,]+)$/],
  ['batchAllStockLead',/^即将按稀有度从低到高连开全部库存：([\d,]+) 种卡包，共 ×([\d,]+)。$/],
  ['batchConfirmBtn',/^确认连开 ×([\d,]+)$/],
  ['batchTitle',/^(.+) · 连抽汇总$/],
  ['plusChests',/^\+([\d,]+) 宝箱$/],
  ['pityNear',/^差 ([\d,]+) 抽必出$/],
  ['pityRuleSR',/^再开 ([\d,]+) 张内必出 SR 或以上（第 ([\d,]+) 张起逐步提高概率）$/],
  ['pityRuleSSR',/^再开 ([\d,]+) 张内必出 SSR 或以上（第 ([\d,]+) 张起逐步提高概率）$/],
  ['contempNote',/^(.+)，以下图鉴人物可能与 Ta 活在同一时代$/],
  ['overlapYears',/^同世约 ([\d,]+) 年$/],
  ['tlMore',/^加载更多（剩余 ([\d,]+) 人）$/],
  ['matchCards',/^匹配 ([\d,]+) 张$/],
  ['milestoneNeed',/^满 ([\d,]+) 人可领：(.+)$/],
  ['claimStageReward',/^领取阶段奖励（([\d,]+)人）：(.+)$/],
  ['chroniclePlus',/^史料 \+([\d,]+)$/],
  ['chronicleCount',/^史料 ([\d,]+)$/],
  ['chronicleCost',/^([\d,]+) 史料兑换$/],
  ['wishResCount',/^已共鸣 ([\d,]+) 次$/],
  ['monthN',/^([\d,]+)月$/],
  ['marketCooldown',/^重置 (.+)$/],
  ['profileTitle',/^(.+) 的史官档案$/],
  ['accountTitle',/^(.+) · 账号与云端存档$/],
  ['lvCollected',/^Lv\.([\d,]+) · ([\d,]+) 张收录$/],
  ['giftFromFull',/^来自 (.+) 的史官赠礼$/],
  ['giftFrom',/^来自 (.+) 的赠礼$/],
  ['giftSentTo',/^送给 (.+)$/],
  ['giftRecvFrom',/^来自 (.+)$/],
  ['sendCardBtn',/^送出 (.+)$/],
  ['syncedAt',/^已同步 · (.+)$/],
  ['inboxAriaN',/^收件箱（([\d,]+) 份待领取赠卡）$/],
  ['chestAriaN',/^宝箱（可领取 ([\d,]+) 个）$/],
  ['relMin',/^([\d,]+) 分钟前$/],
  ['relHour',/^([\d,]+) 小时前$/],
  ['relDay',/^([\d,]+) 天前$/],
  ['pageOf',/^第 ([\d,]+) \/ ([\d,]+) 页$/],
  ['loadMoreN',/^加载更多（已显示 ([\d,]+) \/ ([\d,]+)）$/],
  ['needCardsRank',/^还差 ([\d,]+) 张卡片即可入榜$/],
  ['luckMinSub',/^满 ([\d,]+) 张卡即可入榜，按 SR\+ 实测出率排名$/],
  ['luckMinEmpty',/^尚无满 ([\d,]+) 张卡的玩家入榜，快来抢占榜首！$/],
  ['workshopAvail',/^可兑换 ([\d,]+) 种$/],
  ['workshopConfirm',/^确认消耗 ([\d,]+) 史料$/],
  ['dqCards',/^收录 ([\d,]+) 张卡$/],
  ['dqSr',/^开出 ([\d,]+) 张 SR 或以上$/],
  ['dqFamous',/^收录 ([\d,]+) 位历史名人$/],
  ['dqBirthday',/^收录 ([\d,]+) 位今日寿星$/],
  ['dqEra',/^收录 ([\d,]+) 位(.+)人物$/],
  ['dqWish',/^心愿共鸣命中 ([\d,]+) 次$/],
  ['dqPacks',/^在市场或工坊获取卡包 ([\d,]+) 次$/],
  ['dqLead',/^完成委托可获得史料，全部领取后再送一个(.+)$/],
  ['dqAria',/^每日委托（([\d,]+) 项可领取）$/],
  ['rubStarUp',/^拓片升至 ★([\d,]+)$/],
  ['rubNext',/^再得 ([\d,]+) 张升至 ★([\d,]+)$/],
  ['rubAria',/^拓片 ★([\d,]+)，查看升星进度$/],
  ['rubChipAria',/^拓片 ★([\d,]+)$/],
  ['rubStep',/^累计 ([\d,]+) 张拓片$/],
  ['rubOwned',/^已集拓片 ([\d,]+) 张 · (.+)$/],
  ['rubScorePct',/^评分 \+([\d,]+)%$/],
  ['rubScoreBonus',/^拓片加成 ★([\d,]+)：评分 \+([\d,]+)（仅展示，不影响全人类排名与排行榜）$/],
  ['g_rubbing',/^累计获得 ([\d,]+) 张拓片$/],
  ['g_rubStars',/^([\d,]+) 位历史名人达到 ★([\d,]+)$/],
  ['bdayLead',/^([\d,]+)月([\d,]+)日 · ([\d,]+) 位历史名人诞辰$/],
  ['bdayBonus',/^收录今日寿星可额外获得 \+([\d,]+) 史料$/],
  ['workshopBatch',/^兑换 ×([\d,]+) · ([\d,]+) 史料$/],
  ['wishFocusPill',/^共鸣：(.+)$/],
  ['wishResHeading',/^心愿共鸣 · (.+)$/],
  ['regionMapAria',/^(.+)：已收录 ([\d,]+) 人$/],
  ['regionsLitPct',/^大区已点亮 \(([\d.]+)%\)$/],
  ['spanYears',/^跨度 ([\d,]+) 年$/],
  ['archiveSpanBanner',/^藏品横跨人类历史 ([\d,]+) 年 · 覆盖 ([\d,]+) 个国家与地区$/],
  ['topScoreN',/^综合评分 TOP ([\d,]+)$/],
  ['scoreWithPlace',/^评分 ([\d,]+) · (.+)$/],
  ['pendingClaimN',/^([\d,]+) 待领$/],
  ['inboxHeadPill',/^待领 ([\d,]+) · 剩余可领 ([\d,]+)\/([\d,]+)$/],
  ['packTimesN',/^(.+包) ×([\d,]+)$/],
  ['chestTimesN',/^宝箱 ×([\d,]+)$/],
  ['progressLine',/^当前进度：([\d,]+) 级 · ([\d,]+) 张卡 · 史料 ([\d,]+)$/],
  ['myRankN',/^我的排名 · 第 ([\d,]+) 名$/],
  ['podiumEmpty',/^第 ([\d,]+) 名虚位以待$/],
  ['scorePtsCompact',/^([\d,]+)分$/],
  ['cardsCountSp',/^([\d,]+) 张$/],
  ['famousCountSp',/^([\d,]+) 位$/],
  ['nationsCountSp',/^([\d,]+) 国家$/],
  ['cardsShortSp',/^([\d,]+) 卡$/],
  ['famousShortSp',/^([\d,]+) 名人$/],
  ['totalCardsCompact',/^共 ([\d,]+) 卡$/],
  ['lifeSpanRange',/^公元(前?)([\d,]+)年 – 公元(前?)([\d,]+)年$/],
  ['lifeSpanNow',/^公元(前?)([\d,]+)年 – 至今$/],
  ['giftShowMore',/^显示其余 ([\d,]+) 张（当前前 ([\d,]+) \/ ([\d,]+) 张）$/],
  ['viewPlayerAria',/^点击查看 (.+) 的档案与图鉴$/],
  ['giftToPlayerAria',/^赠送图鉴给 (.+)$/],
  ['giftAddedToast',/^已将「(.+)」补入你的图鉴 ✓$/],
  ['giftSentToast',/^已成功将「(.+)」送入对方收件箱 ✓$/],
  ['giftSentToToast',/^已成功送出「(.+)」给 (.+) ✓$/],
  ['chapterPackHint',/^可留意市场中的「(.+)」$/],
  ['progressOf',/^(.+)进度$/],
  ['rtConnected',/^(.+)已连接(.*)$/],
  ['rtConnecting',/^(.+)连接中…$/],
  ['luckLeadHigh',/^SR\+ 实测出率 ([\d.]+)%，大幅领先当前理论概率$/],
  ['luckLeadGood',/^高稀有度出货稳健偏高（实测 ([\d.]+)% vs 理论 ([\d.]+)%）$/],
  ['luckLeadSteady',/^实测曲线紧贴历史概率（SR\+ 实测 ([\d.]+)%）$/],
  ['errWithDetail',/^(保存昵称失败|保存资料失败|修改密码失败|加载排行榜失败|同步失败|同步检查失败|搜索玩家失败|操作失败|更新头像失败|注册失败|网络异常|网络错误|读取云端存档失败|读取收件箱失败|读取档案失败|赠送失败)：(.+)$/],
  ['packN',/^(.+包) ([\d,]+)张$/],['rarePack',/^稀有(.+)包$/],['pack',/^(.+)包$/], // the generic ones last
];

let currentLang: LocaleCode = 'zh';
export const LANG_KEY = 'archive-lang';

export function getLang(): LocaleCode {
  return currentLang;
}

export function setLangCode(code: LocaleCode): void {
  currentLang = code;
}

export function langReady(code: string | null | undefined): code is LocaleCode {
  if (!code) return false;
  return LANGS.some(([available]) => available === code);
}

export function detectLang(): LocaleCode {
  const supported = (code: string | null | undefined): code is LocaleCode =>
    LANGS.some(([available]) => available === code) && langReady(code);
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(LANG_KEY) : null;
    if (supported(saved)) return saved;
  } catch {}
  const preferred =
    typeof navigator !== 'undefined'
      ? navigator.languages?.length
        ? navigator.languages
        : [navigator.language]
      : [];
  for (const locale of preferred) {
    if (!locale) continue;
    const [base, variant] = locale.toLowerCase().split(/[-_]/);
    const code = base === 'zh' && ['hant', 'tw', 'hk', 'mo'].includes(variant) ? 'zh-Hant' : base;
    if (supported(code)) return code;
  }
  return 'en';
}

export const HAN = /[一-鿿]/;

export function trIn(lang: LocaleCode, s: string): string | null {
  const pack = I18N[lang];
  if (!pack) return null;
  const hit = pack.words[s];
  if (hit !== undefined) return hit;
  if (s.startsWith('「') && s.endsWith('」')) {
    const wish = s.slice(1, -1);
    const translation = (lang === 'en' ? historicalProfileWishes.get(wish) : null) ?? pack.words[wish];
    const quoteTpl = pack.pats.quote;
    return translation && translation !== wish && typeof quoteTpl === 'string'
      ? quoteTpl.replace('$1', () => translation)
      : null;
  }
  for (const [id, re] of I18N_PATS as Array<[string, RegExp]>) {
    const m = s.match(re);
    if (!m) continue;
    const tpl = pack.pats[id];
    if (tpl === undefined) continue;
    const num = (x: string) =>
      /^\d{1,3}(,\d{3})+$/.test(x)
        ? Number(x.replace(/,/g, '')).toLocaleString(lang === 'zh-Hant' ? 'zh' : lang)
        : x;
    return typeof tpl === 'function'
      ? tpl(
          ...m
            .slice(1)
            .map(x => (x === undefined ? x : HAN.test(x) ? tr(x, lang) : /^[\d,]+$/.test(x) ? x.replace(/,/g, '') : x)),
        )
      : tpl.replace(/\$(\d)/g, (_, i) => {
          const x = m[Number(i)] ?? '';
          return HAN.test(x) ? tr(x, lang) : num(x);
        });
  }
  if (s.includes(' · ')) {
    const parts = s.split(' · ').map(p => tr(p, lang));
    return parts.join(' · ');
  }
  return null;
}

export function tr(s: string, lang: LocaleCode = currentLang): string {
  if (lang === 'zh' || !s || !HAN.test(s)) return s;
  if (lang === 'zh-Hant') return I18N[lang]?.words[s] ?? toHant(s);
  const t = s.trim();
  if (!t) return s;
  const latin = NAME_LATIN.get(t);
  if (latin) {
    return t === s ? latin : s.replace(t, latin);
  }
  let out = trIn(lang, t);
  if (out === null) return s;
  const post = I18N[lang]?.post;
  if (post) out = post(out);
  return t === s ? out : s.replace(t, out);
}
