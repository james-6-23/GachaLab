import type { Person, TrophyState } from '@/types/game';
import { number } from '@/core/rng';
import { packCards, packKind } from '@/data/packs';
import { stepGoal, stepGrade } from '@/data/trophies';
import { computeTrophyStates, dayKey } from '@/core/progression';
import { gainExp, save, storeSave, tn } from '@/core/store';
import { cupIcon } from '@/render/icons';
import { sfx } from '@/render/audio';
import { app, byId } from '@/ui/appContext';
import { renderProgressMeter, setRegionHtml } from '@/ui/components';
import { show } from '@/ui/views';
import { chargeItem, flushTrophyExp, levelShown, setTrophyUpgradePending } from '@/ui/levelChest';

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

export function trophyBump(field: string): void {
  if (!app.trophyReady) return;
  save.trophy.n[field] = tn(field) + 1;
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
  const rows = states
    .slice()
    .sort((a, b) => Number(a.done) - Number(b.done) || b.ratio - a.ratio || b.reached - a.reached);
  const got = states.reduce((n, s) => n + s.reached, 0);
  const all = states.reduce((n, s) => n + s.track.steps.length, 0);
  byId('trophyCount').innerHTML = `<b>${got}</b> / ${all}`;
  setRegionHtml(
    document.getElementById('trophyProgress'),
    renderProgressMeter(got, all, { tone: 'gold', label: '奖杯进度' }),
  );
  byId('trophyList').innerHTML = rows
    .map((s, i) => {
      const { track } = s;
      const pips = track.steps.map((_, k) => `<i class="${k < s.reached ? 'on' : ''}"></i>`).join('');
      return `<div class="trophy-row${s.done ? ' done' : ''}${s.reached ? '' : ' none'}" style="--i:${Math.min(i, 14)}">${cupIcon(stepGrade(track, s.reached - 1))}<div class="t-main"><div class="t-head"><b>${track.name}</b><span class="t-pips">${pips}</span></div><div class="t-goal">${track.goal(s.target)}</div>${s.done ? '' : `<div class="t-bar"><i style="width:${Math.round(s.ratio * 100)}%"></i></div>`}</div>${s.done ? '' : `<span class="t-num">${number(Math.min(s.value, s.target))}/${number(s.target)}</span>`}</div>`;
    })
    .join('');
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

  byId('trophyButton').addEventListener('click', showTrophies);
}
