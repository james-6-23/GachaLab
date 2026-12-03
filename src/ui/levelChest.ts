import { TAU, mixHex } from '@/core/rng';
import { RARITIES } from '@/data/abilities';
import {
  GIFT_UNLOCK_LEVEL,
  LEVEL_CELLS,
  LEVEL_CHARGE,
  MARKET_UNLOCK_LEVEL,
  SHELF_TIER,
  shelfOf,
} from '@/data/packs';
import { chestPack, levelWeights, oddsPct } from '@/core/progression';
import { SR_PITY_HARD, SR_PITY_SOFT, SSR_PITY_HARD, SSR_PITY_SOFT } from '@/core/gacha';
import { gainExp, save, storeSave } from '@/core/store';
import { panFromRect, sfx } from '@/render/audio';
import { packSpin } from '@/render/packArt';
import {
  bigPose,
  miniPack,
  miniPose,
  pack3d,
  packLabelPair,
  packThumb,
  swapLayer,
  swapShadow,
  uploadPackTexture,
} from '@/render/pack3d';
import {
  DOT_COLORS,
  TIER_COLORS,
  clearParticlesByOwner,
  easeInOut,
  emit,
  flash,
  fxHooks,
  mote,
  ring,
  ripples,
  startFx,
} from '@/render/effects';
import { app, byId, mobileRender, motion } from '@/ui/appContext';
import { getLang } from '@/core/i18n';
import {
  CHEST_FLIGHT_NORMAL_MS,
  chestFlightDuration,
  chestLaunchGap,
  chestLidPopDuration,
  isFastMode,
  prefs,
} from '@/core/prefs';
import { trNode } from '@/ui/i18nDom';
import { getDialog, openDialog } from '@/ui/dialog';
import { packCountLabel, renderPile, renderTray, syncCurrentPack, updateTrayTotal } from '@/ui/tray';
import { renderTodayStrip } from '@/ui/todayInHistory';
import { renderDailyStrip } from '@/ui/dailyQuests';

const levelRow = byId('levelRow');
const levelBar = byId('levelBar');
const levelNum = byId('levelNum');
const levelDialog = byId('levelDialog');
const levelChest = byId('levelChest');
const chestBadge = byId('chestBadge');
const tray = byId('tray');

levelBar.innerHTML = '<i></i>'.repeat(LEVEL_CELLS);
save.level.tints ??= [];

export const levelShown = {
  lv: save.level.lv,
  charge: save.level.charge,
  tints: save.level.tints.slice(),
};

const EXP_NAMES = ['普通卡', '稀有卡', '超稀有卡', 'SSR卡', 'UR卡'];
const EXP_BASE = [
  ['#9aa6ba'],
  ['#2f7bff'],
  ['#8b4dff'],
  ['#ff9412'],
  ['#ff3d7f', '#ff9f0a', '#f5c400', '#18c98f', '#2f9bff', '#a855f7'],
];
const EXP_SHADES = EXP_BASE.map((list) =>
  list.flatMap((c) => [
    mixHex(c, '#ffffff', 0.5),
    mixHex(c, '#ffffff', 0.25),
    c,
    c,
    mixHex(c, '#000000', 0.18),
    mixHex(c, '#000000', 0.34),
  ]),
);
const EXP_FILL = [
  'linear-gradient(180deg,#e6ebf3,#aab4c6)',
  'linear-gradient(180deg,#8cc0ff,#2f6fe0)',
  'linear-gradient(180deg,#c9a3ff,#7a3fe0)',
  'linear-gradient(180deg,#ffd27a,#f08a12)',
  'linear-gradient(90deg,#ff3d7f,#ff9f0a,#f5c400,#18c98f,#2f9bff,#a855f7)',
];

let chargeQueue: any[] = [];
let chargeBusy = false;
let chargeEpoch = 0;
let activeChargeItems: any[] = [];
let fastTrophyItems: any[] = [];
let fastTrophyRunning = false;
let trophyUpgradePending = false;
let trophyFlushTimer: any = 0;
const cellTimers = new Map<Element, any>();

let dockReady = false;
let lastRenderedLv: number | null = null;
let levelFrom: number | null = null;
let levelSoon: any = null;
let levelDialogFrom: number | null = null;
let levelDialogTo: number | null = null;

export function setTrophyUpgradePending(pending: boolean): void {
  trophyUpgradePending = pending;
}

function clearTint(cell: Element): void {
  clearTimeout(cellTimers.get(cell));
  cellTimers.delete(cell);
  (cell as HTMLElement).style.background = '';
  cell.classList.remove('tint', 'ur');
}

const paintCell = (cell: Element, tier: number) => {
  cell.classList.toggle('ur', tier === 4);
  (cell as HTMLElement).style.background = tier === 4 ? '' : EXP_FILL[tier];
};

export function renderDock(): void {
  let changed = !dockReady;
  (
    [
      ['marketButton', MARKET_UNLOCK_LEVEL],
      ['giftButton', GIFT_UNLOCK_LEVEL],
    ] as const
  ).forEach(([id, need]) => {
    const el = byId(id);
    const open = levelShown.lv >= need;
    if (el.hidden === open) {
      changed = true;
      if (open && dockReady) el.classList.add('unlock');
      el.hidden = !open;
    }
  });
  const entriesEl = document.querySelector('.home-entries') as HTMLElement | null;
  if (entriesEl) {
    const visibleCount = Math.max(1, entriesEl.querySelectorAll('.entry:not([hidden])').length);
    const nextCols = `repeat(${visibleCount},1fr)`;
    if (changed || entriesEl.style.gridTemplateColumns !== nextCols) {
      entriesEl.style.gridTemplateColumns = nextCols;
      entriesEl.dataset.count = String(visibleCount);
      dockReady = true;
      requestAnimationFrame(() => app.hooks.fitDock());
    }
  }
}

export function syncLevelShownFromSave(): void {
  cancelChestFlights();
  chargeQueue.length = 0;
  activeChargeItems.length = 0;
  fastTrophyItems.length = 0;
  app.dockCharges.length = 0;
  levelFrom = null;
  levelShown.lv = save.level.lv;
  levelShown.charge = save.level.charge;
  levelShown.tints = (save.level.tints ?? []).slice();
  lastRenderedLv = null;
  chestSeen = null;
  renderLevel();
  renderChest();
}

export function renderPityStrip(): void {
  const strip = document.getElementById('pityStrip');
  if (!strip) return;
  const cycle = save.pityCycle ?? { sinceSR: 0, sinceSSR: 0 };
  const srNear = cycle.sinceSR >= SR_PITY_SOFT;
  const ssrNear = cycle.sinceSSR >= SSR_PITY_SOFT;
  const srLeft = Math.max(1, SR_PITY_HARD - cycle.sinceSR);
  const ssrLeft = Math.max(1, SSR_PITY_HARD - cycle.sinceSSR);
  strip.innerHTML = `
    <span class="pity-meter${srNear ? ' is-near' : ''}">
      <span class="pity-tag rarity SR">SR+</span>
      <progress class="pity-bar pity-bar--sr" value="${Math.min(SR_PITY_HARD, cycle.sinceSR)}" max="${SR_PITY_HARD}" aria-hidden="true"></progress>
      <small>${srNear ? `差 ${srLeft} 抽必出` : '蓄力中'}</small>
    </span>
    <span class="pity-sep" aria-hidden="true"></span>
    <span class="pity-meter${ssrNear ? ' is-near' : ''}">
      <span class="pity-tag rarity SSR">SSR+</span>
      <progress class="pity-bar pity-bar--ssr" value="${Math.min(SSR_PITY_HARD, cycle.sinceSSR)}" max="${SSR_PITY_HARD}" aria-hidden="true"></progress>
      <small>${ssrNear ? `差 ${ssrLeft} 抽必出` : '蓄力中'}</small>
    </span>
  `;
  if (getLang() !== 'zh') trNode(strip);
  renderTodayStrip();
  renderDailyStrip();
}

export function renderLevel(): void {
  renderDock();
  renderChest();
  renderPityStrip();
  app.hooks.updateBaseBatchButton();
  if (lastRenderedLv !== levelShown.lv) {
    lastRenderedLv = levelShown.lv;
    levelNum.textContent = levelShown.lv + ' 级';
  }
  Array.from(levelBar.children).forEach((cell, i) => {
    const on = i < levelShown.charge;
    cell.classList.toggle('on', on);
    if (!cellTimers.has(cell)) {
      cell.classList.remove('tint');
      if (on) paintCell(cell, levelShown.tints[i] ?? 0);
      else {
        (cell as HTMLElement).style.background = '';
        cell.classList.remove('ur');
      }
    }
  });
}

export const chargeItem = (tier: number, from: string, name?: string) => ({
  tier,
  from,
  label: (name ?? EXP_NAMES[tier]) + ' exp+' + LEVEL_CHARGE[tier],
});

export function addCharge(tiers: number[]): void {
  for (const tier of tiers) {
    gainExp(tier);
    chargeQueue.push(chargeItem(tier, 'pack'));
  }
}

function levelUpFx(): void {
  levelRow.classList.remove('up');
  void levelRow.offsetWidth;
  levelRow.classList.add('up');
  sfx('levelUp');
  const bar = levelBar.getBoundingClientRect();
  const num = levelNum.getBoundingClientRect();
  const cx = bar.x + bar.width / 2;
  const cy = bar.y + bar.height / 2;
  const gold = ['#ffe9a6', '#f6c84e', '#ffffff', '#8fe07a', '#35b04f'];
  for (let i = 0; i < LEVEL_CELLS; i++) {
    emit(bar.x + (bar.width * (i + 0.5)) / LEVEL_CELLS, cy, 7, {
      colors: gold,
      angle: -Math.PI / 2,
      spread: Math.PI * 1.2,
      speed: [90, 360],
      life: [0.6, 1.3],
      size: [1.6, 4],
      gravity: 380,
      drag: 1.6,
      delay: i * 0.018,
    });
  }
  ring(cx, cy, '#f6c84e', bar.width * 0.75, 0.8);
  ring(cx, cy, '#8fe07a', bar.width * 1.1, 1, 0.08);
  ring(num.x + num.width / 2, num.y + num.height / 2, '#ffe9a6', 60, 0.7, 0.05);
  const splash = byId('levelSplash');
  splash.textContent = levelShown.lv + ' 级';
  splash.classList.remove('go');
  void splash.offsetWidth;
  splash.classList.add('go');
}

function levelUnit(tier: number): void {
  if (levelShown.charge >= LEVEL_CELLS) {
    levelShown.charge = 0;
    levelShown.tints = [];
    levelShown.lv++;
    Array.from(levelBar.children).forEach(clearTint);
    renderLevel();
    levelUpFx();
  }
  const cell = levelBar.children[levelShown.charge] as HTMLElement;
  levelShown.charge++;
  levelShown.tints.push(tier);
  clearTint(cell);
  cell.classList.add('on', 'tint');
  paintCell(cell, tier);
  cell.classList.remove('pop');
  void cell.offsetWidth;
  cell.classList.add('pop');
  cellTimers.set(
    cell,
    setTimeout(() => {
      cellTimers.delete(cell);
      cell.classList.remove('tint');
    }, 1000),
  );
}

const CHARGE_T = { burst: 0.42, gather: 0.34, hold: 0.26, depart: 0.42, fly: 0.5, gap: 0.5 };
const expStack: HTMLElement[] = [];

function chargeSource(from: string) {
  const r = byId(from === 'pack' ? 'binderButton' : 'trophyButton').getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, top: r.y };
}

function expBubble(item: any, src: { x: number; top: number }): void {
  const stack = expStack;
  const el = document.createElement('div');
  const cut = item.label.lastIndexOf(' ');
  el.className = 'exp-tag t' + item.tier;
  el.innerHTML = `<i></i><span>${item.label.slice(0, cut)}</span><b>${item.label.slice(cut + 1)}</b>`;
  if (getLang() !== 'zh') trNode(el);
  document.body.appendChild(el);
  const half = Math.ceil(el.offsetWidth / 2) + 10;
  let left = src.x;
  let top = src.top - 8;
  if (innerWidth >= 960) {
    const dock = document.getElementById('sharedDock');
    const dockRight = dock && !dock.hidden ? dock.getBoundingClientRect().right : 260;
    const minLeft = dockRight + half + 20;
    left = Math.max(minLeft, Math.min(innerWidth - half - 12, src.x));
    top = Math.max(96, Math.min(innerHeight - 40, src.top + 10));
  } else {
    left = Math.max(half, Math.min(innerWidth - half, src.x));
    top = Math.max(48, src.top - 22);
  }
  el.style.left = left + 'px';
  el.style.top = top + 'px';
  stack.unshift(el);
  stack.forEach((bubble, i) => bubble.style.setProperty('--slot', String(i)));
  void el.offsetWidth;
  el.classList.add('in');
  item.el = el;
  item.stack = stack;
}

function expBubbleGone(item: any, quick = false): void {
  const el = item.el;
  if (!el) return;
  item.el = null;
  const i = item.stack.indexOf(el);
  if (i >= 0) item.stack.splice(i, 1);
  if (quick) {
    el.remove();
    return;
  }
  el.classList.add('out');
  setTimeout(() => el.remove(), 460);
}

const trophyTextItems = new Set<any>();

function showTrophyText(item: any, src: { x: number; top: number }): void {
  const label: any = { tier: item.tier, label: item.label };
  expBubble(label, src);
  label.el.classList.add('trophy-exp-tag');
  trophyTextItems.add(label);
  const trophyTextScale = isFastMode() ? 0.5 : 1;
  label.timer = setTimeout(() => {
    trophyTextItems.delete(label);
    expBubbleGone(label);
  }, (CHARGE_T.burst + CHARGE_T.gather + CHARGE_T.hold + CHARGE_T.depart) * 1000 * trophyTextScale);
}

export function clearTrophyText(): void {
  for (const label of trophyTextItems) {
    clearTimeout(label.timer);
    expBubbleGone(label, true);
  }
  trophyTextItems.clear();
  document.querySelectorAll('.trophy-exp-tag').forEach((el) => el.remove());
}

function shownFromSave(): void {
  const L = save.level;
  let lv = L.lv;
  let charge = L.charge;
  let tints = (L.tints ??= []).slice();
  const pending = [...chargeQueue, ...activeChargeItems, ...app.dockCharges, ...fastTrophyItems].filter(
    (item) => !item.credited,
  );
  for (const item of pending.reverse()) {
    for (let n = Math.max(0, (LEVEL_CHARGE[item.tier] ?? 0) - (item.filled ?? 0)); n > 0; n--) {
      if (charge === 0) {
        if (lv <= 1) break;
        lv--;
        charge = LEVEL_CELLS;
        tints = Array(LEVEL_CELLS).fill(0);
      }
      charge--;
      tints.pop();
    }
  }
  levelShown.lv = lv;
  levelShown.charge = charge;
  levelShown.tints = tints;
}

function announceTrophyUpgrade(): void {
  if (!trophyUpgradePending || app.screen !== 'home' || app.opening || app.grip) return;
  trophyUpgradePending = false;
  const before = levelShown.lv;
  for (const item of [...chargeQueue, ...activeChargeItems, ...app.dockCharges, ...fastTrophyItems]) {
    (item as any).credited = true;
    (item as any).filled = LEVEL_CHARGE[item.tier] ?? 0;
  }
  clearTimeout(levelSoon);
  levelSoon = null;
  for (const cell of Array.from(levelBar.children)) clearTint(cell);
  shownFromSave();
  renderLevel();
  if (levelShown.lv > before) {
    levelFrom = levelFrom === null ? before : Math.min(levelFrom, before);
    levelUpFx();
    levelUpDialog();
    levelFrom = levelShown.lv;
  } else if (levelFrom !== null) {
    levelUpDialog();
  }
}

export function flushTrophyExp(): void {
  if (app.screen !== 'home' || app.opening || app.batchOpening) return;
  if (!app.dockCharges.length && !trophyUpgradePending) return;
  if (app.grip) {
    if (!trophyFlushTimer) {
      trophyFlushTimer = setTimeout(() => {
        trophyFlushTimer = 0;
        flushTrophyExp();
      }, 80);
    }
    return;
  }
  clearTimeout(trophyFlushTimer);
  trophyFlushTimer = 0;
  announceTrophyUpgrade();
  if (!app.dockCharges.length) return;
  const exp: any[] = app.dockCharges.splice(0);
  if (motion.matches) {
    const before = levelShown.lv;
    shownFromSave();
    renderLevel();
    if (levelShown.lv > before) {
      levelFrom ??= before;
      levelUpFx();
      levelUpDialog();
    }
    return;
  }
  const now = performance.now();
  const src = chargeSource('dock');
  for (const item of exp) {
    const units = LEVEL_CHARGE[item.tier] ?? 0;
    const count = Math.min(mobileRender ? 28 : 54, 18 + units * 2);
    const shades = EXP_SHADES[item.tier];
    item.start = now;
    item.filled = item.credited ? units : 0;
    item.arrived = 0;
    item.parts = Array.from({ length: count }, (_, i) => ({
      sx: src.x + (Math.random() - 0.5) * src.w * 0.35,
      sy: src.y + (Math.random() - 0.5) * 8,
      leave: (CHARGE_T.depart * 0.5 * i) / count,
      bend: (Math.random() - 0.5) * 110,
      size: (1.8 + Math.random() * 2.4) * (item.tier >= 3 ? 1.2 : 1),
      color: shades[Math.floor(Math.random() * shades.length)],
      star: i % 3 === 0,
      hist: [] as number[],
      done: false,
    }));
    showTrophyText(item, src);
    fastTrophyItems.push(item);
  }
  if (fastTrophyRunning) return;
  fastTrophyRunning = true;
  fxHooks.push(() => {
    if (app.screen !== 'home') {
      for (const item of fastTrophyItems) expBubbleGone(item, true);
      fastTrophyItems = [];
      fastTrophyRunning = false;
      shownFromSave();
      renderLevel();
      return false;
    }
    const time = performance.now();
    const trophySpeed = isFastMode() ? 1.85 : 1;
    for (const item of fastTrophyItems) {
      const t = ((time - item.start) / 1000) * trophySpeed;
      const units = LEVEL_CHARGE[item.tier] ?? 0;
      const cell = levelBar.children[
        Math.min(LEVEL_CELLS - 1, levelShown.charge >= LEVEL_CELLS ? 0 : levelShown.charge)
      ].getBoundingClientRect();
      const tx = cell.x + cell.width / 2;
      const ty = cell.y + cell.height / 2;
      for (const p of item.parts) {
        if (p.done || t < p.leave) continue;
        const k = Math.min(1, (t - p.leave) / (CHARGE_T.fly * 0.5));
        const e = easeInOut(k);
        const u = 1 - e;
        const cx = (p.sx + tx) / 2 + p.bend;
        const cy = Math.min(p.sy, ty) - 60 - Math.abs(p.bend) * 0.3;
        const x = u * u * p.sx + 2 * u * e * cx + e * e * tx;
        const y = u * u * p.sy + 2 * u * e * cy + e * e * ty;
        const size = p.size * (1 - 0.5 * e);
        if (k >= 1) {
          p.done = true;
          item.arrived++;
          continue;
        }
        p.hist.push(x, y);
        if (p.hist.length > 8) p.hist.splice(0, 2);
        for (let h = 0; h < p.hist.length - 2; h += 2) {
          const f = (h / 2 + 1) / (p.hist.length / 2);
          mote(p.hist[h], p.hist[h + 1], size * f * 0.7, p.color, f * 0.35, false);
        }
        mote(x, y, size, p.color, Math.min(1, k * 8), p.star);
      }
      const due = Math.floor((item.arrived / item.parts.length) * units + 1e-6);
      while (item.filled < due) {
        item.filled++;
        levelUnit(item.tier);
        const cellIdx = (levelShown.charge + LEVEL_CELLS - 1) % LEVEL_CELLS;
        const c = levelBar.children[cellIdx]?.getBoundingClientRect();
        sfx('cell', cellIdx, null, { pan: panFromRect(c) });
      }
      item.done = item.arrived >= item.parts.length;
    }
    fastTrophyItems = fastTrophyItems.filter((item) => !item.done);
    if (fastTrophyItems.length) return true;
    fastTrophyRunning = false;
    const before = levelShown.lv;
    shownFromSave();
    renderLevel();
    if (levelShown.lv > before) {
      levelFrom ??= before;
      levelUpFx();
      levelUpDialog();
    }
    return false;
  });
  startFx();
}

export function playCharge(): void {
  if (app.batchOpening || (app.screen === 'result' && app.resultSource === 'batch')) return;
  flushTrophyExp();
  if (chargeBusy || app.opening) return;
  if (!chargeQueue.length) {
    if (levelFrom !== null && levelDialog.hidden) levelUpDialog();
    return;
  }
  levelFrom ??= levelShown.lv;
  const settle = () => {
    shownFromSave();
    renderLevel();
    app.hooks.checkTrophies();
  };
  if (motion.matches || app.screen !== 'home') {
    chargeQueue = [];
    settle();
    levelUpDialog();
    return;
  }
  chargeBusy = true;
  const epoch = ++chargeEpoch;
  if (save.level.lv > levelShown.lv) blockForLevel(true);
  const T = CHARGE_T;
  const streamAt = T.burst + T.gather + T.hold;
  const items: any[] = [];
  activeChargeItems = items;
  let clock = 0;
  const take = () => {
    const gap = chargeQueue.length >= 3 ? T.gap * 0.35 : T.gap;
    while (chargeQueue.length) {
      const item = chargeQueue.shift();
      items.push({
        ...item,
        start: Math.max(clock, items.length ? items[items.length - 1].start + gap : 0),
        parts: null,
        done: false,
        filled: item.credited ? LEVEL_CHARGE[item.tier] : 0,
        arrived: 0,
      });
    }
  };
  const finish = () => {
    if (epoch !== chargeEpoch) return;
    for (const item of items) expBubbleGone(item, true);
    activeChargeItems = [];
    chargeBusy = false;
    settle();
    if (chargeQueue.length) playCharge();
    else levelUpDialog();
  };
  take();
  let last = performance.now();
  fxHooks.push(() => {
    if (epoch !== chargeEpoch) return false;
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    clock += dt * (isFastMode() ? 2.1 : 1);
    take();
    if (app.screen !== 'home') {
      for (const item of items) expBubbleGone(item, true);
      activeChargeItems = [];
      chargeQueue = [];
      chargeBusy = false;
      settle();
      blockForLevel(false);
      return false;
    }
    const tipCell = levelBar.children[
      Math.min(LEVEL_CELLS - 1, levelShown.charge >= LEVEL_CELLS ? 0 : levelShown.charge)
    ].getBoundingClientRect();
    const tx = tipCell.x + tipCell.width / 2;
    const ty = tipCell.y + tipCell.height / 2;
    for (const item of items) {
      const t = clock - item.start;
      if (t < 0 || item.done) continue;
      if (!item.parts) {
        const src = chargeSource(item.from);
        const units = LEVEL_CHARGE[item.tier];
        const count = Math.min(54, 18 + units * 2);
        const shades = EXP_SHADES[item.tier];
        item.parts = Array.from({ length: count }, (_, i) => {
          const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
          return {
            sx: src.x + (Math.random() - 0.5) * src.w * 0.4,
            sy: src.y,
            vx: Math.cos(ang),
            vy: Math.sin(ang),
            reach: 40 + Math.random() * 60,
            spin: (Math.random() < 0.5 ? -1 : 1) * (1.2 + Math.random() * 1.4),
            phase: Math.random() * TAU,
            orbit: 0.75 + Math.random() * 0.55,
            size: (1.8 + Math.random() * 2.4) * (item.tier >= 3 ? 1.2 : 1),
            color: shades[Math.floor(Math.random() * shades.length)],
            star: i % 3 === 0,
            leave: streamAt + T.depart * (i / count) + Math.random() * 0.05,
            bend: (Math.random() - 0.5) * 120,
            hist: [] as number[],
            done: false,
            fx: undefined as number | undefined,
            fy: undefined as number | undefined,
          };
        });
        item.count = count;
        expBubble(item, src);
      }
      const tag = item.el?.getBoundingClientRect();
      if (tag) {
        item.gx = tag.x + tag.width / 2;
        item.gy = tag.y + tag.height / 2;
        item.gw = tag.width * 0.56;
      }
      if (t >= streamAt && item.el && !item.el.classList.contains('drain')) item.el.classList.add('drain');
      const gw = item.gw ?? 50;
      for (const p of item.parts) {
        if (p.done) continue;
        const k1 = Math.min(1, t / T.burst);
        const e1 = 1 - Math.pow(1 - k1, 3);
        const ax = p.sx + p.vx * p.reach * e1;
        const ay = p.sy + p.vy * p.reach * e1;
        const ao = p.phase + t * p.spin * 2.2;
        const bx = item.gx + Math.cos(ao) * gw * p.orbit;
        const by = item.gy + Math.sin(ao) * 14 * p.orbit;
        let x = ax;
        let y = ay;
        let size = p.size;
        const alpha = Math.min(1, t * 8);
        if (t > T.burst) {
          const k2 = Math.min(1, (t - T.burst) / T.gather);
          const e2 = k2 * k2 * (3 - 2 * k2);
          x = ax + (bx - ax) * e2;
          y = ay + (by - ay) * e2;
        }
        if (t > p.leave) {
          if (p.fx === undefined) {
            p.fx = x;
            p.fy = y;
          }
          const k3 = Math.min(1, (t - p.leave) / T.fly);
          const e3 = k3 < 0.5 ? 4 * k3 * k3 * k3 : 1 - Math.pow(-2 * k3 + 2, 3) / 2;
          const cx = (p.fx + tx) / 2 + p.bend;
          const cy = Math.min(p.fy, ty) - 60 - Math.abs(p.bend) * 0.3;
          const u = 1 - e3;
          x = u * u * p.fx + 2 * u * e3 * cx + e3 * e3 * tx;
          y = u * u * p.fy + 2 * u * e3 * cy + e3 * e3 * ty;
          size = p.size * (1 - 0.5 * e3);
          if (k3 >= 1) {
            p.done = true;
            item.arrived++;
            continue;
          }
        }
        p.hist.push(x, y);
        if (p.hist.length > 10) p.hist.splice(0, 2);
        for (let h = 0; h < p.hist.length - 2; h += 2) {
          const f = (h / 2 + 1) / (p.hist.length / 2);
          mote(p.hist[h], p.hist[h + 1], size * f * 0.7, p.color, alpha * f * 0.35, false);
        }
        mote(x, y, size, p.color, alpha * (0.85 + 0.15 * Math.sin(clock * 10 + p.phase)), p.star);
      }
      const units = LEVEL_CHARGE[item.tier];
      const due = Math.floor((item.arrived / item.count) * units + 1e-6);
      while (item.filled < Math.min(units, due)) {
        item.filled++;
        levelUnit(item.tier);
        const cellIdx = (levelShown.charge + LEVEL_CELLS - 1) % LEVEL_CELLS;
        const c = levelBar.children[cellIdx].getBoundingClientRect();
        sfx('cell', cellIdx, null, { pan: panFromRect(c) });
        emit(c.x + c.width / 2, c.y + c.height / 2, 6, {
          colors: EXP_SHADES[item.tier],
          spread: TAU,
          speed: [40, 140],
          life: [0.25, 0.5],
          size: [1, 2.4],
          gravity: 40,
          drag: 3,
        });
      }
      if (item.el && item.parts.every((p: any) => p.done || p.fx !== undefined)) expBubbleGone(item);
      if (item.arrived >= item.count) {
        while (item.filled < units) {
          item.filled++;
          levelUnit(item.tier);
        }
        item.done = true;
        expBubbleGone(item);
      }
    }
    if (levelShown.charge >= LEVEL_CELLS && save.level.lv > levelShown.lv && !levelSoon) {
      levelSoon = setTimeout(() => {
        levelSoon = null;
        if (app.screen !== 'home' || levelShown.charge < LEVEL_CELLS) return;
        levelShown.charge = 0;
        levelShown.tints = [];
        levelShown.lv++;
        Array.from(levelBar.children).forEach(clearTint);
        renderLevel();
        levelUpFx();
        levelFrom ??= levelShown.lv - 1;
        levelUpDialog();
        levelFrom = levelShown.lv;
      }, isFastMode() ? 100 : 250);
    }
    if (items.length && items.every((item) => item.done) && !chargeQueue.length) {
      setTimeout(finish, isFastMode() ? 320 : 1050);
      return false;
    }
  });
  startFx();
}

function blockForLevel(_on: boolean): void {
  byId('levelBlock').hidden = true;
}

export function recoverChargeFx(): void {
  clearTrophyText();
  if (!chargeBusy && !fastTrophyRunning) return;
  fastTrophyItems = [];
  fastTrophyRunning = false;
  ++chargeEpoch;
  chargeBusy = false;
  chargeQueue = [];
  activeChargeItems = [];
  clearTimeout(levelSoon);
  levelSoon = null;
  for (const el of expStack) el.remove();
  expStack.length = 0;
  document.querySelectorAll('.exp-tag').forEach((el) => el.remove());
  blockForLevel(false);
  try {
    shownFromSave();
    renderLevel();
    app.hooks.checkTrophies();
    levelUpDialog();
  } catch (e) {
    console.warn('Level visual recovery interrupted', e);
  }
}

function levelDiffMarkup(from: number, to: number): string {
  const before = levelWeights(from);
  const after = levelWeights(to);
  return `<div class="lu-rays" aria-hidden="true"></div>
    <p class="lu-title">升级</p>
    <div class="lu-levels"><span class="lu-old">${from}</span><svg viewBox="0 0 40 16" aria-hidden="true"><path d="M2 8h30M26 2l8 6-8 6" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="lu-new">${to}</span><i>级</i></div>
    <div class="lu-rows">${RARITIES.map((r, i) => {
      const a = oddsPct(before, i);
      const b = oddsPct(after, i);
      const up =
        after[i] / after.reduce((x, y) => x + y, 0) > before[i] / before.reduce((x, y) => x + y, 0);
      return `<div class="lu-row${a === b ? ' same' : up ? ' up' : ' down'}" style="--i:${i}"><span class="rarity ${r.key}">${r.key}</span><span class="lu-a">${a}</span><svg viewBox="0 0 16 10" aria-hidden="true"><path d="M1 5h11M9 1.500l4 3.500-4 3.500" fill="none" stroke="currentColor" stroke-width="1.600" stroke-linecap="round" stroke-linejoin="round"/></svg><b class="lu-b">${b}</b></div>`;
    }).join('')}</div>
    <button type="button" class="lu-ok" id="levelDialogOk">太棒了！</button>`;
}

let levelReturnFocus: HTMLElement | null = null;

function openLevelOverlay(): void {
  levelReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  byId('frame').inert = true;
  levelDialog.hidden = false;
  void levelDialog.offsetWidth;
  levelDialog.classList.add('in');
  sfx('levelParty');
}

function closeLevelOverlay(): void {
  levelDialogFrom = levelDialogTo = null;
  levelDialog.classList.remove('in');
  levelDialog.hidden = true;
  byId('frame').inert = false;
  blockForLevel(false);
  if (levelReturnFocus?.isConnected) levelReturnFocus.focus({ preventScroll: true });
  levelReturnFocus = null;
}

export function showLevelDiffDialog(from: number, to: number): void {
  if (to <= from) return;
  levelDialogFrom = from;
  levelDialogTo = to;
  byId('levelDialogBody').innerHTML = levelDiffMarkup(from, to);
  if (getLang() !== 'zh') trNode(byId('levelDialogBody'));
  openLevelOverlay();
  byId('levelDialogOk').focus({ preventScroll: true });
}

function levelUpDialog(): void {
  if (app.screen !== 'home' || app.opening || app.grip) {
    blockForLevel(false);
    return;
  }
  const open = !levelDialog.hidden && levelDialogFrom !== null;
  const from = open ? levelDialogFrom : levelFrom;
  const to = levelShown.lv;
  levelFrom = null;
  if (from === null || to <= from) {
    if (!open) blockForLevel(false);
    return;
  }
  if (open && to === levelDialogTo) return;
  levelDialogFrom = from;
  levelDialogTo = to;
  byId('levelDialogBody').innerHTML = levelDiffMarkup(from, to);
  if (getLang() !== 'zh') trNode(byId('levelDialogBody'));
  if (!open) {
    openLevelOverlay();
  }
  byId('levelDialogOk').focus({ preventScroll: true });
}

function showOdds(): void {
  if (app.opening || app.batchOpening || app.chestBusy) return;
  const weights = levelWeights(save.level.lv);
  const cycle = save.pityCycle ?? { sinceSR: 0, sinceSSR: 0 };
  const srLeft = Math.max(1, SR_PITY_HARD - cycle.sinceSR);
  const ssrLeft = Math.max(1, SSR_PITY_HARD - cycle.sinceSSR);
  sfx('nav');
  openDialog(
    '抽卡几率',
    `<p class="odds-sub">升级后提升</p>
    <div class="odds">${RARITIES.map((r, i) => `<div class="odds-row"><span class="rarity ${r.key}">${r.key}</span><b>${oddsPct(weights, i)}</b></div>`).join('')}</div>
    <div class="odds-pity">
      <h3 class="odds-pity-title">循环保底进度</h3>
      <div class="odds-pity-row">
        <span class="rarity SR">SR+</span>
        <progress class="pity-bar pity-bar--sr" value="${Math.min(SR_PITY_HARD, cycle.sinceSR)}" max="${SR_PITY_HARD}" aria-label="SR保底进度"></progress>
        <b>${cycle.sinceSR}/${SR_PITY_HARD}</b>
      </div>
      <p class="odds-pity-hint">再开 ${srLeft} 张内必出 SR 或以上（第 ${SR_PITY_SOFT} 张起逐步提高概率）</p>
      <div class="odds-pity-row">
        <span class="rarity SSR">SSR+</span>
        <progress class="pity-bar pity-bar--ssr" value="${Math.min(SSR_PITY_HARD, cycle.sinceSSR)}" max="${SSR_PITY_HARD}" aria-label="SSR保底进度"></progress>
        <b>${cycle.sinceSSR}/${SSR_PITY_HARD}</b>
      </div>
      <p class="odds-pity-hint">再开 ${ssrLeft} 张内必出 SSR 或以上（第 ${SSR_PITY_SOFT} 张起逐步提高概率）</p>
    </div>
    <p class="odds-note">注意：清理浏览器记录可能会导致游戏进度丢失！</p>`,
  );
  if (getLang() !== 'zh') trNode(byId('dialogBody'));
}

/* ---------- level chest: one per level, each holds one random pack ---------- */
let chestSeen: number | null = null;
let chestUnlaunched = 0;
let chestLidTimer: any = 0;

const chestShown = () => Math.max(0, (save.chests ?? 0) - Math.max(0, save.level.lv - levelShown.lv));

export function renderChest(): void {
  if (!levelChest) return;
  const n = chestShown() + (chestUnlaunched || 0);
  if (n === chestSeen) return;
  levelChest.classList.toggle('has', n > 0);
  chestBadge.hidden = !n;
  chestBadge.textContent = String(n);
  const chestLabel = n > 0 ? `宝箱（可领取 ${n} 个）` : '宝箱（升级可获得）';
  levelChest.setAttribute('aria-label', chestLabel);
  levelChest.title = chestLabel;
  if (chestSeen !== null && n > chestSeen) {
    levelChest.classList.remove('got');
    void levelChest.offsetWidth;
    levelChest.classList.add('got');
    setTimeout(() => levelChest.classList.remove('got'), isFastMode() ? 260 : 620);
  }
  chestSeen = n;
  if (app.screen === 'home') app.hooks.updateEmptyStockGuide();
}

const chestFx: {
  layer: any;
  flights: any[];
  raf: number;
  queue: Array<{ key: string; earliest: number }>;
  timer: any;
  finaleTimer: any;
  nextAt: number;
  combo: number;
  maxTier: number;
  lastClaimSfx: number;
  lastRevealSfx: number;
  lastLandSfx: number;
} = {
  layer: null,
  flights: [],
  raf: 0,
  queue: [],
  timer: 0,
  finaleTimer: 0,
  nextAt: 0,
  combo: 0,
  maxTier: 0,
  lastClaimSfx: 0,
  lastRevealSfx: 0,
  lastLandSfx: 0,
};

const chestTier = (key: string) => (key === 'base:1' ? 0 : (SHELF_TIER[shelfOf(key)] ?? 0));

function chestLayer() {
  if (chestFx.layer === null) {
    try {
      chestFx.layer = swapLayer(true) || false;
    } catch {
      chestFx.layer = false;
    }
  }
  return chestFx.layer || null;
}

function chestTex(L: any, f: any) {
  if (!f.tex) {
    const gl = L.gl;
    f.tex = [];
    try {
      packLabelPair(f.key).forEach((c: HTMLCanvasElement, i: number) => {
        const t = gl.createTexture();
        if (!t) throw new Error('Chest texture unavailable');
        f.tex.push(t);
        gl.activeTexture(gl.TEXTURE0 + i);
        uploadPackTexture(gl, t, c);
      });
    } catch (e) {
      chestReleaseTex(f);
      throw e;
    }
  }
  return f.tex;
}

function chestReleaseTex(f: any): void {
  const L = chestFx.layer;
  if (f.tex && L) {
    const gl = L.gl;
    for (let i = 0; i < f.tex.length; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.deleteTexture(f.tex[i]);
    }
  }
  f.tex = null;
}

export function chestResetTex(): void {
  for (const f of chestFx.flights) chestReleaseTex(f);
}

function chestWithFx<T>(f: any, fn: () => T): T {
  const previous = app.chestEffectOwner;
  app.chestEffectOwner = f;
  try {
    return fn();
  } finally {
    app.chestEffectOwner = previous;
  }
}

function chestReleaseFlight(f: any): void {
  chestReleaseTex(f);
  f.halo?.remove();
  f.img?.remove();
  f.halo = f.img = null;
  clearParticlesByOwner(f);
}

function chestHideLayer(): void {
  const L = chestFx.layer;
  if (L) {
    L.canvas.hidden = true;
    L.canvas.width = L.canvas.height = 1;
  }
}

function chestDraw(L: any, rect: any, aspect: number, pose: any, f: any): void {
  const { gl, u, canvas } = L;
  const dpr = canvas.width / innerWidth;
  const pair = chestTex(L, f);
  const key = f.key;
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, pair[0]);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, pair[1]);
  const { yaw, pitch, roll } = pose;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cx = Math.cos(pitch);
  const sx = Math.sin(pitch);
  const cz = Math.cos(roll);
  const sz = Math.sin(roll);
  gl.clear(gl.DEPTH_BUFFER_BIT);
  gl.viewport(
    Math.round(rect.x * dpr),
    Math.round(canvas.height - (rect.y + rect.h) * dpr),
    Math.max(1, Math.round(rect.w * dpr)),
    Math.max(1, Math.round(rect.h * dpr)),
  );
  gl.uniformMatrix3fv(u.uM, false, [
    cy * cz + sy * sx * sz,
    cx * sz,
    -sy * cz + cy * sx * sz,
    -cy * sz + sy * sx * cz,
    cx * cz,
    sy * sz + cy * sx * cz,
    sy * cx,
    -sx,
    cy * cx,
  ]);
  gl.uniform1f(u.uAspect, aspect);
  gl.uniform1f(u.uTear, 0);
  gl.uniform1f(u.uKappa, 0.55);
  gl.uniform1f(u.uScale, pose.scale);
  gl.uniform1f(u.uTime, pose.time);
  gl.uniform3f(u.uGlow, 0, 0, 0);
  gl.uniform1f(u.uPass, 0);
  gl.uniform1f(u.uFly, 0);
  gl.uniform1f(u.uAlpha, 1);
  gl.uniform1f(u.uSpin, packSpin(key));
  gl.drawArrays(gl.TRIANGLES, 0, 6 * 44 * 72 * 2);
}

function chestTarget(key: string): any {
  if (key !== save.currentPack) {
    const canvas = tray.querySelector(`[data-pack="${CSS.escape(key)}"] canvas`);
    if (canvas) {
      const r = canvas.getBoundingClientRect();
      const mini = ([...miniPack.items].find((m: any) => m.canvas === canvas) as any) || { phase: 0, roll: 0 };
      return {
        rect: { x: r.x, y: r.y, w: r.width, h: r.height },
        pose: (t: number) => miniPose(t, mini, 0),
        slot: canvas.closest('[data-pack]'),
      };
    }
  }
  const r = pack3d.canvas.getBoundingClientRect();
  return { rect: { x: r.x, y: r.y, w: r.width, h: r.height }, pose: (t: number) => bigPose(t), big: true };
}

const lerpBox = (a: any, b: any, e: number) => ({
  x: a.x + (b.x - a.x) * e,
  y: a.y + (b.y - a.y) * e,
  w: a.w + (b.w - a.w) * e,
  h: a.h + (b.h - a.h) * e,
});
const chestEase = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const chestOut = (x: number) => 1 - Math.pow(1 - x, 3);

function chestBurst(x: number, y: number, tier: number, big: boolean, fast = false): void {
  const colors = DOT_COLORS[tier];
  const density = fast ? (chestFx.flights.length >= 3 ? 0.45 : 0.72) : 1;
  const lifeScale = fast ? 0.58 : 1;
  if (!tier) {
    emit(x, y, Math.max(6, Math.round((big ? 18 : 14) * density)), {
      colors,
      spread: TAU,
      speed: [30, 150],
      life: [0.4 * lifeScale, 0.9 * lifeScale],
      size: [1, 2.6],
      gravity: 120,
      drag: 2,
    });
    return;
  }
  const k = big ? 1 : 0.7;
  emit(x, y, Math.max(10, Math.round((30 + tier * 28) * k * density)), {
    colors,
    spread: TAU,
    speed: [60, 220 + tier * 90],
    life: [0.6 * lifeScale, (1.1 + tier * 0.25) * lifeScale],
    size: [1.2, 3 + tier * 0.5],
    gravity: 60,
    drag: 1.8,
  });
  ripples(
    x,
    y,
    TIER_COLORS[tier],
    fast ? Math.min(2, 1 + tier) : 1 + tier,
    (70 + tier * 40) * k,
    (1 + tier * 0.15) * (fast ? 0.55 : 1),
    fast ? 0.06 : 0.12,
  );
  if (tier >= 3) {
    emit(x, y, Math.max(14, Math.round(40 * k * (fast ? 0.75 : 1))), {
      colors: ['#fff6d0', '#ffe9a6', '#ffffff'],
      spread: TAU,
      speed: [160, 420],
      life: [0.4 * lifeScale, 0.8 * lifeScale],
      size: [0.8, 2],
      gravity: 0,
      drag: 2.6,
    });
  }
}

export const chestFly: { forceP?: number } = {};

function chestLoop(now: number): void {
  try {
    chestLoopFrame(now);
  } catch (e) {
    console.warn('Chest animation interrupted', e);
    cancelChestFlights();
  }
}

function chestLoopFrame(now: number): void {
  chestFx.raf = 0;
  const L = chestFx.layer || null;
  const t = now / 1000;
  if (document.hidden || app.screen !== 'home' || (L && L.gl.isContextLost())) {
    cancelChestFlights();
    return;
  }
  if (L) {
    const { gl, canvas } = L;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  }
  for (const f of chestFx.flights.slice()) {
    const duration = f.duration ?? CHEST_FLIGHT_NORMAL_MS;
    const p = chestFly.forceP ?? Math.min(1, Math.max(0, (now - f.start) / duration));
    const to = chestTarget(f.key);
    const goal = to.pose(t);
    if (p >= 1) {
      chestFx.flights.splice(chestFx.flights.indexOf(f), 1);
      chestReleaseFlight(f);
      chestLand(f.key, to, f.tier, !!f.fast);
      continue;
    }
    let r: any;
    let aspect = 0.75;
    if (p < 0.32) r = lerpBox(f.from, f.mid, chestOut(p / 0.32));
    else if (p < 0.5) {
      r = { ...f.mid, y: f.mid.y - Math.sin(((p - 0.32) / 0.18) * Math.PI) * 6 };
    } else {
      const e = chestEase((p - 0.5) / 0.5);
      r = lerpBox(f.mid, to.rect, e);
      r.x += Math.sin(Math.PI * e) * Math.min(70, innerWidth * 0.15) * f.side;
      aspect = 0.75 + (to.rect.w / to.rect.h - 0.75) * e;
    }
    if (p >= 0.32 && !f.peak) {
      f.peak = true;
      if (f.tier) {
        const peakBox = p < 0.5 ? r : f.mid;
        chestWithFx(f, () => chestBurst(peakBox.x + peakBox.w / 2, peakBox.y + peakBox.h / 2, f.tier, true, !!f.fast));
        if (!f.fast || f.tier >= 3 || now - chestFx.lastRevealSfx >= 90) {
          chestFx.lastRevealSfx = now;
          sfx('reveal', Math.min(4, f.tier + 1), null, { pan: panFromRect(peakBox) });
        }
        if (f.tier >= 3) {
          flash.className = 'flash ' + RARITIES[3].key;
          void flash.offsetWidth;
          flash.classList.add('go');
        }
      }
    }
    const k = Math.max(0, (p - 0.5) / 0.5);
    if (f.halo) {
      const s = r.w * (1.9 + f.tier * 0.25) * (p < 0.5 ? Math.min(1, p / 0.3) : 1 - 0.55 * k);
      f.halo.style.transform = `translate(${r.x + r.w / 2 - s / 2}px,${r.y + r.h / 2 - s / 2}px)`;
      f.halo.style.width = f.halo.style.height = s + 'px';
    }
    if (f.img) {
      const scale = 0.82 + 0.18 * Math.abs(Math.cos(TAU * chestOut(p)));
      f.img.style.width = r.w + 'px';
      f.img.style.height = r.h + 'px';
      f.img.style.transform = `translate(${r.x}px,${r.y}px) scaleX(${scale}) rotate(${Math.sin(p * Math.PI) * 10 * f.side}deg)`;
    } else if (L) {
      try {
        chestDraw(
          L,
          r,
          aspect,
          {
            yaw: goal.yaw * p + TAU * (f.fast ? 1.5 : 3) * chestOut(p),
            pitch: goal.pitch * k,
            roll: goal.roll * k,
            scale: 1.32 + (goal.scale - 1.32) * k,
            time: goal.time,
          },
          f,
        );
      } catch {
        chestReleaseTex(f);
        const img = document.createElement('img');
        img.className = 'chest-flight';
        img.alt = '';
        img.src = packThumb(f.key);
        document.body.appendChild(img);
        f.img = img;
      }
    }
    const trailChance = (0.35 + f.tier * 0.2) * (f.fast ? (chestFx.flights.length >= 4 ? 0.35 : 0.65) : 1);
    if (f.tier && Math.random() < trailChance) {
      chestWithFx(f, () =>
        emit(r.x + r.w / 2, r.y + r.h * 0.5, f.fast ? Math.max(1, f.tier) : 1 + f.tier, {
          colors: DOT_COLORS[f.tier],
          spread: TAU,
          speed: [10, 60],
          life: f.fast ? [0.22, 0.48] : [0.4, 0.9],
          size: [1, 2.4 + f.tier * 0.4],
          gravity: -20,
          drag: 2,
          jitter: r.w * 0.3,
        }),
      );
    }
  }
  if (L) {
    if (chestFx.flights.length) L.canvas.hidden = false;
    else chestHideLayer();
  }
  if (chestFx.flights.length) chestFx.raf = requestAnimationFrame(chestLoop);
  else chestIdle();
}

function chestLand(key: string, to: any, tier: number, fast = false): void {
  app.chestIncoming[key] = Math.max(0, (app.chestIncoming[key] ?? 0) - 1);
  if (to.slot) {
    const c = to.slot.querySelector('.tray-count');
    c.textContent = packCountLabel(key);
    to.slot.style.visibility = '';
    to.slot.classList.remove('landed');
    void to.slot.offsetWidth;
    to.slot.classList.add('landed');
    updateTrayTotal();
  } else {
    if (pack3d.packKey !== save.currentPack) syncCurrentPack();
    else renderPile();
  }
  chestBurst(to.rect.x + to.rect.w / 2, to.rect.y + to.rect.h / 2, tier, !!to.big, fast);
  const now = performance.now();
  const isFinal = chestFx.flights.length === 0 && chestFx.queue.length === 0;
  const landPan = panFromRect(to.rect);
  if (!fast || isFinal || now - chestFx.lastLandSfx >= 65) {
    chestFx.lastLandSfx = now;
    sfx('chestLand', tier, null, { pan: landPan });
  }
  if (isFinal && chestFx.combo >= 1) {
    const finaleTier = chestFx.maxTier;
    clearTimeout(chestFx.finaleTimer);
    chestFx.finaleTimer = setTimeout(() => {
      chestFx.finaleTimer = 0;
      if (app.screen === 'home') sfx('chestFinale', finaleTier, null, { pan: landPan });
    }, 65);
  }
}

function toggleChestSkipButton(show: boolean): void {
  let btn = document.getElementById('chestSkipBtn') as HTMLButtonElement | null;
  if (!show) {
    if (btn) btn.hidden = true;
    return;
  }
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'chestSkipBtn';
    btn.className = 'chest-skip-btn';
    btn.textContent = '跳过宝箱动画';
    btn.addEventListener('click', () => {
      if (!app.chestBusy) return;
      sfx('tick');
      cancelChestFlights();
    });
    document.body.appendChild(btn);
  }
  btn.textContent = '跳过宝箱动画';
  if (getLang() !== 'zh') trNode(btn);
  btn.hidden = false;
}

function setChestLock(on: boolean): void {
  app.chestBusy = on;
  document.body.classList.toggle('chest-collecting', on);
  if (on) levelChest.setAttribute('aria-busy', 'true');
  else levelChest.removeAttribute('aria-busy');
  if (!on) toggleChestSkipButton(false);
}

function chestIdle(): void {
  if (chestFx.flights.length || chestFx.queue.length || chestFx.timer) return;
  chestFx.nextAt = 0;
  chestUnlaunched = 0;
  if (app.chestBusy) {
    setChestLock(false);
    renderChest();
  }
}

function chestSchedule(): void {
  if (chestFx.timer || !chestFx.queue.length) return;
  const next = chestFx.queue[0];
  const at = Math.max(next.earliest, chestFx.nextAt);
  const wait = at - performance.now();
  if (wait > 0) {
    chestFx.timer = setTimeout(() => {
      chestFx.timer = 0;
      chestSchedule();
    }, Math.ceil(wait));
    return;
  }
  chestFx.queue.shift();
  chestUnlaunched = Math.max(0, chestUnlaunched - 1);
  try {
    renderChest();
    chestLaunch(next.key);
  } catch (e) {
    console.warn('Chest launch interrupted', e);
    cancelChestFlights();
    return;
  }
  chestFx.nextAt = performance.now() + chestLaunchGap(chestFx.queue.length);
  chestSchedule();
  chestIdle();
}

export function cancelChestFlights(): void {
  if (!app.chestBusy && !chestFx.flights.length && !chestFx.queue.length) return;
  if (chestFx.raf) cancelAnimationFrame(chestFx.raf);
  chestFx.raf = 0;
  clearTimeout(chestFx.timer);
  chestFx.timer = 0;
  clearTimeout(chestFx.finaleTimer);
  chestFx.finaleTimer = 0;
  chestFx.nextAt = 0;
  chestFx.combo = 0;
  chestFx.maxTier = 0;
  chestFx.lastClaimSfx = 0;
  chestFx.lastRevealSfx = 0;
  chestFx.lastLandSfx = 0;
  for (const f of chestFx.flights) chestReleaseFlight(f);
  chestFx.flights.length = 0;
  chestFx.queue.length = 0;
  chestHideLayer();
  clearTimeout(chestLidTimer);
  levelChest.classList.remove('pop');
  app.chestIncoming = {};
  chestUnlaunched = 0;
  setChestLock(false);
  renderTray();
  renderPile();
  renderChest();
}

function chestLaunch(key: string): void {
  if (app.screen !== 'home') {
    app.chestIncoming[key] = Math.max(0, (app.chestIncoming[key] ?? 0) - 1);
    renderTray();
    renderPile();
    chestIdle();
    return;
  }
  const fast = isFastMode();
  const tier = chestTier(key);
  const duration = chestFlightDuration(tier, fast, prefs.keepHighCeremony);
  const cr = levelChest.getBoundingClientRect();
  const cx = cr.x + cr.width / 2;
  const from = { x: cx - 11, y: cr.y + 2, w: 22, h: 29 };
  levelChest.classList.remove('pop');
  void levelChest.offsetWidth;
  levelChest.classList.add('pop');
  clearTimeout(chestLidTimer);
  chestLidTimer = setTimeout(() => levelChest.classList.remove('pop'), chestLidPopDuration(fast));
  const now = performance.now();
  const combo = chestFx.combo++;
  chestFx.maxTier = Math.max(chestFx.maxTier, tier);
  const chestPan = panFromRect(cr);
  if (combo === 0) {
    chestFx.lastClaimSfx = now;
    sfx('chestOpen', tier, null, { pan: chestPan });
  } else if (!fast || now - chestFx.lastClaimSfx >= 65) {
    chestFx.lastClaimSfx = now;
    sfx('chestPop', combo, null, { pan: chestPan, intensity: tier });
  }
  const flight: any = { key, tier, fast, duration, halo: null, img: null, tex: null, start: now, from };
  const dense = fast && chestFx.flights.length >= 3;
  chestWithFx(flight, () => {
    emit(cx, cr.y + cr.height * 0.4, Math.max(8, Math.round((20 + tier * 14) * (dense ? 0.45 : fast ? 0.72 : 1))), {
      colors: DOT_COLORS[tier],
      angle: -Math.PI / 2,
      spread: 1.6,
      speed: [60, 240 + tier * 60],
      life: fast ? [0.28, 0.58] : [0.5, 1.1],
      size: [1.2, 3.2],
      gravity: 260,
      drag: 1.8,
    });
    if (tier) {
      ripples(
        cx,
        cr.y + cr.height / 2,
        TIER_COLORS[tier],
        fast ? Math.min(2, tier) : tier,
        30 + tier * 12,
        fast ? 0.34 : 0.6,
        fast ? 0.05 : 0.1,
      );
    }
  });
  if (key !== save.currentPack && !tray.querySelector(`[data-pack="${CSS.escape(key)}"]`)) renderTray();
  const L = motion.matches ? null : chestLayer();
  if (motion.matches) {
    chestReleaseFlight(flight);
    chestLand(key, chestTarget(key), tier, fast);
    chestIdle();
    return;
  }
  if (L) {
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = Math.round(innerWidth * dpr);
    const h = Math.round(innerHeight * dpr);
    if (L.canvas.width !== w || L.canvas.height !== h) {
      L.canvas.width = w;
      L.canvas.height = h;
    }
    L.canvas.style.filter = swapShadow(1);
    L.canvas.hidden = false;
  }
  let img: HTMLImageElement | null = null;
  if (!L) {
    img = document.createElement('img');
    img.className = 'chest-flight';
    img.alt = '';
    img.src = packThumb(key);
    document.body.appendChild(img);
  }
  const n = chestFx.flights.length;
  const mw = Math.min(170, innerWidth * 0.44);
  const off = ((n % 3) - 1) * mw * 0.35;
  let halo: HTMLElement | null = null;
  if (tier) {
    halo = document.createElement('i');
    halo.className = 'chest-halo t' + tier;
    document.body.appendChild(halo);
  }
  Object.assign(flight, {
    halo,
    img,
    start: performance.now(),
    mid: { x: innerWidth / 2 - mw / 2 + off, y: from.y + from.h + 18 + (n % 2) * 12, w: mw, h: mw / 0.75 },
    side: n % 2 ? -1 : 1,
  });
  chestFx.flights.push(flight);
  if (!chestFx.raf) chestFx.raf = requestAnimationFrame(chestLoop);
}

function openChest(): void {
  if (
    app.chestBusy ||
    app.screen !== 'home' ||
    app.opening ||
    app.grip ||
    app.swapping ||
    getDialog().open ||
    !levelDialog.hidden
  ) {
    return;
  }
  if (chestShown() < 1) {
    sfx('softDeny');
    levelChest.classList.remove('empty-bump');
    void levelChest.offsetWidth;
    levelChest.classList.add('empty-bump');
    setTimeout(() => levelChest.classList.remove('empty-bump'), 360);
    openDialog('等级宝箱', '<p>每升 1 级即可获得 1 个随机卡包宝箱！持续开包积累经验就能不断解锁新宝箱。</p>');
    if (getLang() !== 'zh') trNode(byId('dialogBody'));
    return;
  }
  const count = chestShown();
  const requestedAt = performance.now();
  clearTimeout(chestFx.finaleTimer);
  chestFx.finaleTimer = 0;
  chestFx.combo = 0;
  chestFx.maxTier = 0;
  chestFx.lastClaimSfx = 0;
  chestFx.lastRevealSfx = 0;
  chestFx.lastLandSfx = 0;
  setChestLock(true);
  if (count >= 2) toggleChestSkipButton(true);
  chestUnlaunched = count;
  for (let i = 0; i < count; i++) {
    const key = chestPack();
    save.chests--;
    save.packs[key] = (save.packs[key] ?? 0) + 1;
    app.chestIncoming[key] = (app.chestIncoming[key] ?? 0) + 1;
    chestFx.queue.push({ key, earliest: requestedAt });
  }
  storeSave();
  try {
    renderChest();
    if (pack3d.packKey !== save.currentPack || !save.packs[save.currentPack]) syncCurrentPack();
    else renderPile();
    chestSchedule();
  } catch (e) {
    console.warn('Chest batch interrupted', e);
    cancelChestFlights();
  }
}

export function settleBatchHome(suppressDialog = false): void {
  const before = levelShown.lv;
  if (suppressDialog) {
    trophyUpgradePending = false;
    for (const item of [...chargeQueue, ...activeChargeItems, ...app.dockCharges, ...fastTrophyItems]) {
      (item as any).credited = true;
      (item as any).filled = LEVEL_CHARGE[item.tier] ?? 0;
    }
    app.dockCharges.length = 0;
    chargeQueue.length = 0;
  }
  shownFromSave();
  renderLevel();
  if (levelShown.lv > before) {
    if (suppressDialog) {
      levelFrom = null;
    } else {
      levelFrom ??= before;
    }
    levelUpFx();
  }
  app.hooks.nextBanner();
}

export function bindLevelChestEvents(): void {
  app.hooks.clearTrophyText = clearTrophyText;
  app.hooks.cancelChestFlights = cancelChestFlights;
  app.hooks.chestResetTex = chestResetTex;
  app.hooks.renderLevel = renderLevel;
  app.hooks.syncLevelShownFromSave = syncLevelShownFromSave;
  app.hooks.addCharge = addCharge;
  app.hooks.dockToQueue = flushTrophyExp;
  app.hooks.recoverChargeFx = recoverChargeFx;
  app.hooks.settleBatchHome = settleBatchHome;
  app.hooks.chestShown = chestShown;
  app.hooks.openChest = openChest;
  app.hooks.showLevelDiffDialog = showLevelDiffDialog;
  app.hooks.onChestContextLost = () => {
    chestFx.layer = null;
    cancelChestFlights();
  };

  levelDialog.addEventListener('click', (event) => {
    const target = event.target as Element;
    if (!target.closest('#levelDialogOk') && target.closest('#levelDialogBody')) return;
    sfx('nav');
    closeLevelOverlay();
  });

  levelDialog.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      document.getElementById('levelDialogOk')?.focus();
    }
  });

  byId('levelInfo').addEventListener('click', showOdds);
  document.getElementById('pityStrip')?.addEventListener('click', showOdds);
  levelChest.addEventListener('click', openChest);
}
