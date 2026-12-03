import type { Person, TrophyState } from '@/types/game';
import { number } from '@/core/rng';
import { getLang } from '@/core/i18n';
import { LEVEL_CHARGE, packCards, packKind } from '@/data/packs';
import { stepGoal, stepGrade } from '@/data/trophies';
import { computeTrophyStates, dayKey } from '@/core/progression';
import { gainExp, save, storeSave, tn } from '@/core/store';
import { cupIcon } from '@/render/icons';
import { sfx } from '@/render/audio';
import { app, byId } from '@/ui/appContext';
import { renderEmptyState, renderProgressMeter, setRegionHtml } from '@/ui/components';
import { trNode } from '@/ui/i18nDom';
import { show } from '@/ui/views';
import { chargeItem, flushTrophyExp, levelShown, setTrophyUpgradePending } from '@/ui/levelChest';
import { recordDailyEvent } from '@/ui/dailyQuests';

const TROPHY_CATEGORY_MAP: Record<string, 'progress' | 'breadth' | 'stats' | 'habits'> = {
  open: 'progress',
  cards: 'progress',
  level: 'progress',
  r: 'progress',
  sr: 'progress',
  ssr: 'progress',
  ur: 'progress',
  rainbow: 'progress',
  kinds: 'progress',
  ten: 'progress',
  gold: 'progress',
  blue: 'progress',
  total: 'progress',
  rubbing: 'progress',
  starUp: 'progress',
  gilded: 'progress',
  prism: 'progress',
  places: 'breadth',
  home: 'breadth',
  eras: 'breadth',
  old: 'breadth',
  now: 'breadth',
  roles: 'breadth',
  elders: 'breadth',
  century: 'breadth',
  babies: 'breadth',
  talents: 'stats',
  gifted: 'stats',
  genius: 'stats',
  peak: 'stats',
  hex: 'stats',
  body: 'stats',
  mind: 'stats',
  joy: 'stats',
  fame: 'stats',
  looks: 'stats',
  luck: 'stats',
  twin: 'habits',
  hot: 'habits',
  dry: 'habits',
  night: 'habits',
  evening: 'habits',
  dawn: 'habits',
  streak: 'habits',
  market: 'habits',
  refresh: 'habits',
  past: 'habits',
  namesake: 'habits',
  fav: 'habits',
  shares: 'habits',
  gifts: 'habits',
  ads: 'habits',
};

function trophyCategoryOf(id: string): 'progress' | 'breadth' | 'stats' | 'habits' {
  return TROPHY_CATEGORY_MAP[id] ?? 'habits';
}

const trophyBanner = byId('trophyBanner');
const bannerQueue: Array<{ track: TrophyState['track']; level: number }> = [];
let bannerBusy = false;

export function nextBanner(): void {
  if (bannerBusy || !bannerQueue.length || app.batchOpening || (app.screen === 'result' && app.resultSource === 'batch')) return;
  const { track, level } = bannerQueue.shift()!;
  bannerBusy = true;
  const grade = stepGrade(track, level);
  trophyBanner.innerHTML = `${cupIcon(grade)}<span class="tb-text"><b>${track.name}</b><i>${track.goal(stepGoal(track, level))}</i></span>`;
  trophyBanner.hidden = false;
  void trophyBanner.offsetWidth;
  trophyBanner.classList.add('in');
  sfx('trophyUnlock', grade);
  setTimeout(() => {
    trophyBanner.classList.remove('in');
    setTimeout(() => {
      trophyBanner.hidden = true;
      bannerBusy = false;
      nextBanner();
    }, 420);
  }, 2600);
}

export function checkTrophies(quiet = false): TrophyState[] | null {
  if (!app.trophyReady) return null;
  const states = computeTrophyStates(save, levelShown.lv);
  let changed = false;
  for (const s of states) {
    const seen = save.trophy.seen[s.track.id] ?? 0;
    if (s.reached > seen) {
      save.trophy.seen[s.track.id] = s.reached;
      changed = true;
      if (!quiet) {
        for (let step = seen; step < s.reached; step++) {
          const tier = stepGrade(s.track, step);
          const before = save.level.lv;
          gainExp(tier);
          if (save.level.lv > before) setTrophyUpgradePending(true);
          app.dockCharges.push(chargeItem(tier, 'dock', '奖杯'));
        }
        bannerQueue.push({ track: s.track, level: s.reached - 1 });
      }
    }
  }
  if (changed) {
    storeSave();
    nextBanner();
    flushTrophyExp();
  }
  if (app.screen === 'trophy') renderTrophies(states);
  return states;
}

export function trophyBump(field: string, amount = 1): void {
  if (!app.trophyReady) return;
  const step = Math.max(1, Math.floor(amount) || 1);
  save.trophy.n[field] = tn(field) + step;
  // Market claims and workshop crafts both bump 'market'; they also feed the daily pack quest.
  if (field === 'market') recordDailyEvent({ type: 'packs', count: 1 });
  storeSave();
  checkTrophies();
}

export function trophyDay(): void {
  const today = dayKey();
  const t = save.trophy;
  if (!t?.n || t.day === today) return;
  const y = new Date();
  y.setDate(y.getDate() - 1);
  t.n.streak = t.day === dayKey(y) ? tn('streak') + 1 : 1;
  t.day = today;
}

export function trophyOnPack(packKey: string, people: Person[]): void {
  const t = save.trophy;
  if (!t?.n) return;
  const name = String(packKey).split(':')[0];
  const kind = packKind(packKey);
  const n = t.n;
  const add = (k: string) => {
    n[k] = (n[k] ?? 0) + 1;
  };
  if (!t.kinds.includes(name)) t.kinds.push(name);
  if (packCards(packKey) === 10) add('ten');
  if (kind.shelf === 'gold') add('gold');
  if (kind.shelf === 'blue' || kind.shelf === 'purple') add('blue');
  if (people.filter((p) => p.tier >= 2).length >= 2) add('twin');
  if (people.every((p) => p.tier === 0)) {
    add('dry');
    n.dryMax = Math.max(n.dryMax ?? 0, n.dry);
    n.hot = 0;
  } else {
    add('hot');
    n.hotMax = Math.max(n.hotMax ?? 0, n.hot);
    n.dry = 0;
  }
  const h = new Date().getHours();
  if (h >= 20) add('evening');
  else if (h >= 5 && h < 8) add('dawn');
}

export function renderTrophies(states: TrophyState[] = computeTrophyStates(save, levelShown.lv)): void {
  const got = states.reduce((n, s) => n + s.reached, 0);
  const all = states.reduce((n, s) => n + s.track.steps.length, 0);
  byId('trophyCount').innerHTML = `<b>${got}</b> / ${all}`;
  setRegionHtml(
    document.getElementById('trophyProgress'),
    renderProgressMeter(got, all, { tone: 'gold', label: '奖杯进度' }),
  );

  const nearCount = states.filter((s) => !s.done && s.ratio >= 0.5).length;
  const doneCount = states.filter((s) => s.done).length;
  const activeCount = states.length - doneCount;

  const filtersEl = document.getElementById('trophyFilters');
  if (filtersEl) {
    const statusPills: Array<[typeof app.trophyStatus, string, number]> = [
      ['all', '全部', states.length],
      ['near', '即将达成', nearCount],
      ['active', '进行中', activeCount],
      ['done', '已完成', doneCount],
    ];
    const catPills: Array<[typeof app.trophyCategory, string]> = [
      ['all', '全类别'],
      ['progress', '开包进度'],
      ['breadth', '收集广度'],
      ['stats', '属性天赋'],
      ['habits', '运气习惯'],
    ];
    filtersEl.innerHTML = `
      <div class="trophy-filter-row" role="group" aria-label="奖杯状态筛选">
        ${statusPills
          .map(
            ([id, label, cnt]) =>
              `<button type="button" class="tf-pill" data-trophy-status="${id}" aria-pressed="${app.trophyStatus === id}"><span>${label}</span><b>${cnt}</b></button>`,
          )
          .join('')}
      </div>
      <div class="trophy-filter-row trophy-filter-row--cats" role="group" aria-label="奖杯类别筛选">
        ${catPills
          .map(
            ([id, label]) =>
              `<button type="button" class="tf-pill tf-pill--cat" data-trophy-cat="${id}" aria-pressed="${app.trophyCategory === id}">${label}</button>`,
          )
          .join('')}
      </div>
    `;
    if (getLang() !== 'zh') trNode(filtersEl);
  }

  let rows = states.slice();
  if (app.trophyStatus === 'near') rows = rows.filter((s) => !s.done && s.ratio >= 0.5);
  else if (app.trophyStatus === 'active') rows = rows.filter((s) => !s.done);
  else if (app.trophyStatus === 'done') rows = rows.filter((s) => s.done);
  if (app.trophyCategory !== 'all') {
    rows = rows.filter((s) => trophyCategoryOf(s.track.id) === app.trophyCategory);
  }
  rows.sort((a, b) => Number(a.done) - Number(b.done) || b.ratio - a.ratio || b.reached - a.reached);

  const listEl = byId('trophyList');
  if (rows.length === 0) {
    listEl.innerHTML = renderEmptyState({
      icon: 'emptyPack',
      title: '该筛选下暂无奖杯',
      subtitle: '切换其他状态或类别查看全部成就进度',
    });
    if (getLang() !== 'zh') trNode(listEl);
    return;
  }

  listEl.innerHTML = rows
    .map((s, i) => {
      const { track } = s;
      const pips = track.steps.map((_, k) => `<i class="${k < s.reached ? 'on' : ''}"></i>`).join('');
      const nextGrade = !s.done ? stepGrade(track, s.level) : -1;
      const nextExp = nextGrade >= 0 ? (LEVEL_CHARGE[nextGrade] ?? 0) : 0;
      const expTag = nextExp > 0 ? `<span class="t-exp-pill">exp+${nextExp}</span>` : '';
      return `<div class="trophy-row${s.done ? ' done' : ''}${s.reached ? '' : ' none'}" role="listitem" style="--i:${Math.min(i, 14)}">${cupIcon(stepGrade(track, s.reached - 1))}<div class="t-main"><div class="t-head"><b>${track.name}</b><span class="t-pips">${pips}</span>${expTag}</div><div class="t-goal">${track.goal(s.target)}</div>${s.done ? '' : `<div class="t-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${s.target}" aria-valuenow="${Math.min(s.value, s.target)}" aria-label="${track.name}"><i style="width:${Math.round(s.ratio * 100)}%"></i></div>`}</div>${s.done ? '' : `<span class="t-num">${number(Math.min(s.value, s.target))}/${number(s.target)}</span>`}</div>`;
    })
    .join('');
  if (getLang() !== 'zh') trNode(listEl);
}

export function showTrophies(): void {
  if (app.opening || app.batchOpening || app.chestBusy || app.screen === 'trophy') return;
  sfx('nav');
  show('trophy');
  renderTrophies(checkTrophies() ?? computeTrophyStates(save, levelShown.lv));
}

export function bindTrophyEvents(): void {
  app.hooks.checkTrophies = checkTrophies;
  app.hooks.renderTrophies = () => renderTrophies();
  app.hooks.showTrophies = showTrophies;
  app.hooks.trophyBump = trophyBump;
  app.hooks.trophyDay = trophyDay;
  app.hooks.trophyOnPack = trophyOnPack;
  app.hooks.nextBanner = nextBanner;

  trophyBanner.addEventListener('click', () => {
    if (!app.opening && (app.screen !== 'result' || !app.revealQueue.length)) showTrophies();
  });

  document.getElementById('trophyFilters')?.addEventListener('click', (event) => {
    const statusBtn = (event.target as Element).closest<HTMLButtonElement>('[data-trophy-status]');
    if (statusBtn) {
      const next = statusBtn.dataset.trophyStatus as typeof app.trophyStatus;
      if (app.trophyStatus !== next) {
        sfx('tick');
        app.trophyStatus = next;
        renderTrophies();
      }
      return;
    }
    const catBtn = (event.target as Element).closest<HTMLButtonElement>('[data-trophy-cat]');
    if (catBtn) {
      const next = catBtn.dataset.trophyCat as typeof app.trophyCategory;
      if (app.trophyCategory !== next) {
        sfx('tick');
        app.trophyCategory = next;
        renderTrophies();
      }
    }
  });

  byId('trophyButton').addEventListener('click', showTrophies);
}
