import {
  BASE_CD,
  BASE_GIFT,
  BASE_GIFT_N,
  MARKET_UNLOCK_LEVEL,
  SHELF_INTERVAL,
  SHELF_TIER,
  packCards,
  packKind,
  shelfOf,
} from '@/data/packs';
import { computeCelebrityAtlas, computeThemeAlbums } from '@/core/collections';
import { baseLeft, shelfSlot } from '@/core/progression';
import { getLang } from '@/core/i18n';
import { marketState, save, storeSave } from '@/core/store';
import { panFromElement, sfx } from '@/render/audio';
import { icon } from '@/render/icons';
import {
  invalidatePackMetrics,
  kickMini,
  miniPack,
  mountMiniPack,
  pack3d,
  paintPackTextures,
  runPackSwap,
  swap3d,
  unmountMiniPack,
  wakePack,
  warmPackLabels,
} from '@/render/pack3d';
import { app, byId, motion } from '@/ui/appContext';
import { trNode } from '@/ui/i18nDom';
import { updateOpenStockBadge } from '@/ui/packTransfer';

const tray = byId('tray');
const trayWrap = byId('trayWrap');
const stage = byId('stage');
const homeHero = document.querySelector<HTMLElement>('.home-hero');
const emptyStockGuide = byId('emptyStockGuide');
const deskHint = document.getElementById('deskHint');
let emptyCountdownTimer: any = 0;
let lastGuideSig = '';

function formatMmSs(ms: number): string {
  const secs = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function stopEmptyCountdown(): void {
  if (emptyCountdownTimer) {
    clearInterval(emptyCountdownTimer);
    emptyCountdownTimer = 0;
  }
}

function tickEmptyCountdown(): void {
  if (app.screen !== 'home' || shownCount(save.currentPack) > 0) {
    stopEmptyCountdown();
    return;
  }
  const now = Date.now();
  const prevSlot = save.market?.slot;
  const m = marketState(now);
  const bLeft = baseLeft(m);
  const sLeft = Math.max(0, (shelfSlot(now) + 1) * SHELF_INTERVAL - now);

  // If either base packs became ready or shelf rolled over, chime gently and refresh guide & dot.
  if (bLeft <= 0 || m.slot !== prevSlot) {
    sfx('supplyReady');
    app.hooks.updateMarketDot();
    updateEmptyStockGuide(true);
    return;
  }

  const baseTime = document.getElementById('esgBaseTime');
  const shelfTime = document.getElementById('esgShelfTime');
  const soonTime = document.getElementById('esgSoonTime');
  const baseProg = document.getElementById('esgBaseProg') as HTMLProgressElement | null;
  const shelfProg = document.getElementById('esgShelfProg') as HTMLProgressElement | null;

  if (baseTime) baseTime.textContent = formatMmSs(bLeft);
  if (shelfTime) shelfTime.textContent = formatMmSs(sLeft);
  if (soonTime) soonTime.textContent = formatMmSs(Math.min(bLeft, sLeft));
  if (baseProg) baseProg.value = Math.max(0, BASE_CD - bLeft);
  if (shelfProg) shelfProg.value = Math.max(0, SHELF_INTERVAL - sLeft);
}

function setEmptyHeroClass(empty: boolean): void {
  if (!homeHero) return;
  const had = homeHero.classList.contains('is-empty-stock');
  if (had !== empty) {
    homeHero.classList.toggle('is-empty-stock', empty);
    requestAnimationFrame(() => {
      invalidatePackMetrics();
      wakePack();
    });
  }
}

export function updateEmptyStockGuide(force = false): void {
  const total = shownCount(save.currentPack);
  const empty = total < 1 && ownedPacks().length === 0;
  if (deskHint) deskHint.hidden = empty;
  setEmptyHeroClass(empty);
  if (!empty) {
    emptyStockGuide.hidden = true;
    emptyStockGuide.innerHTML = '';
    lastGuideSig = '';
    stopEmptyCountdown();
    return;
  }
  emptyStockGuide.hidden = false;
  const chests = app.hooks.chestShown();
  const marketUnlocked = save.level.lv >= MARKET_UNLOCK_LEVEL;
  const free = marketUnlocked ? app.hooks.marketFreeCount() : 0;
  const now = Date.now();
  const m = marketState(now);
  const bLeft = baseLeft(m);
  const sLeft = Math.max(0, (shelfSlot(now) + 1) * SHELF_INTERVAL - now);
  const baseReady = bLeft <= 0;

  const mode =
    chests > 0 ? 'chest' : marketUnlocked && free > 0 ? 'market' : 'cooldown';
  const sig = `${mode}:${chests}:${free}:${Number(baseReady)}:${getLang()}:${save.keys.length}`;

  if (!force && sig === lastGuideSig) {
    if (mode === 'cooldown') tickEmptyCountdown();
    return;
  }
  lastGuideSig = sig;

  let html = '';
  let needsTick = false;

  if (mode === 'chest') {
    html = `
      <div class="esg-head">
        <span class="esg-status-pill esg-status-pill--gold">升级奖励待开启</span>
      </div>
      <p class="esg-text">当前卡包已开完，你有 <b>${chests}</b> 个升级宝箱可立即开启</p>
      <div class="esg-actions">
        <button type="button" class="primary esg-cta" data-esg="chest"><span class="esg-icon" aria-hidden="true">${icon('star')}</span><span>开启升级宝箱</span><b>×${chests}</b></button>
      </div>`;
  } else if (mode === 'market') {
    html = `
      <div class="esg-head">
        <span class="esg-status-pill esg-status-pill--mint">免费补给已就绪</span>
      </div>
      <p class="esg-text">市场有 <b>${free}</b> 份免费卡包等你领取</p>
      <div class="esg-actions">
        ${
          baseReady
            ? `<button type="button" class="esg-quick-btn" data-esg="claim-base"><span class="esg-icon" aria-hidden="true">${icon('sparkle')}</span><span>直接领基础包 ×${BASE_GIFT_N}</span></button>`
            : ''
        }
        <button type="button" class="primary esg-cta" data-esg="market"><span class="esg-icon" aria-hidden="true">${icon('sparkle')}</span><span>去市场领取</span><b>${free}</b><span class="esg-arrow" aria-hidden="true">${icon('arrow')}</span></button>
      </div>`;
  } else {
    needsTick = true;
    const atlas = computeCelebrityAtlas(save.keys);
    const albums = computeThemeAlbums(save.keys);
    const themesDone = albums.filter((a) => a.done).length;
    const soonest = Math.min(bLeft, sLeft);
    html = `
      <div class="esg-head">
        <span class="esg-status-pill"><i class="esg-pulse" aria-hidden="true"></i><span>卡包补给中</span></span>
        <span class="esg-soon"><span>最快</span><b id="esgSoonTime">${formatMmSs(soonest)}</b><span>后可领</span></span>
      </div>
      <div class="esg-timers">
        <div class="esg-timer-card">
          <div class="esg-timer-top">
            <span class="esg-timer-label">基础包 ×${BASE_GIFT_N}</span>
            <strong class="esg-timer-val" id="esgBaseTime">${formatMmSs(bLeft)}</strong>
          </div>
          <progress class="esg-prog esg-prog--base" id="esgBaseProg" value="${Math.max(0, BASE_CD - bLeft)}" max="${BASE_CD}" aria-label="基础包补给进度"></progress>
          <small class="esg-timer-sub">每 5 分钟免费补给</small>
        </div>
        <div class="esg-timer-card">
          <div class="esg-timer-top">
            <span class="esg-timer-label">市场货架</span>
            <strong class="esg-timer-val" id="esgShelfTime">${formatMmSs(sLeft)}</strong>
          </div>
          <progress class="esg-prog esg-prog--shelf" id="esgShelfProg" value="${Math.max(0, SHELF_INTERVAL - sLeft)}" max="${SHELF_INTERVAL}" aria-label="市场货架重置进度"></progress>
          <small class="esg-timer-sub">每 15 分钟上新 6 包</small>
        </div>
      </div>
      <div class="esg-explore">
        <button type="button" class="esg-sub-btn" data-esg="famous"><span>名人录</span><b>${atlas.collectedUnique}/${atlas.totalUnique}</b></button>
        <button type="button" class="esg-sub-btn" data-esg="themes"><span>主题册</span><b>${themesDone}/${albums.length}</b></button>
        <button type="button" class="esg-sub-btn" data-esg="trophy"><span>查看奖杯</span></button>
      </div>`;
  }

  emptyStockGuide.innerHTML = html;
  if (getLang() !== 'zh') trNode(emptyStockGuide);

  if (needsTick && app.screen === 'home') {
    if (!emptyCountdownTimer) {
      emptyCountdownTimer = setInterval(tickEmptyCountdown, 1000);
    }
  } else {
    stopEmptyCountdown();
  }
}

export const shownCount = (key: string): number =>
  Math.max(0, (save.packs[key] ?? 0) - (app.chestIncoming[key] ?? 0));

export const packCountLabel = (key: string): string => '×' + shownCount(key);

export function ownedPacks(): string[] {
  const keys = Object.keys(save.packs).filter((key) => save.packs[key] > 0);
  return keys.includes('base:1') ? ['base:1', ...keys.filter((k) => k !== 'base:1')] : keys;
}

export const hasPack = (): boolean => (save.packs[save.currentPack] ?? 0) > 0;

export function renderPile(): void {
  const key = save.currentPack;
  const total = shownCount(key);
  const chip = byId('pileCount');
  chip.hidden = false;
  if (chip.textContent !== '×' + total) chip.textContent = '×' + total;
  stage.classList.toggle('no-packs', total < 1);
  app.hooks.updateBaseBatchButton();
  updateEmptyStockGuide();
  updateOpenStockBadge(false);
}

export function updateTrayTotal(): void {
  const trayTotal = document.getElementById('trayTotal');
  if (!trayTotal) return;
  const otherTotal = ownedPacks()
    .filter((k) => k !== save.currentPack)
    .reduce((sum, k) => sum + shownCount(k), 0);
  trayTotal.textContent = otherTotal ? `×${otherTotal}` : '';
}

export function renderTray(): void {
  const others = ownedPacks().filter((key) => key !== save.currentPack);
  const wanted = new Set(others);
  const existing = new Map(
    Array.from(tray.children).map((slot) => [(slot as HTMLElement).dataset.pack!, slot as HTMLElement]),
  );
  let added = false;
  trayWrap.hidden = false;
  trayWrap.classList.toggle('tray-none', !others.length);
  for (const [key, slot] of existing) {
    if (wanted.has(key)) continue;
    const canvas = slot.querySelector('canvas');
    unmountMiniPack(canvas);
    slot.remove();
    existing.delete(key);
  }
  for (let i = 0; i < others.length; i++) {
    const key = others[i];
    let slot = existing.get(key);
    if (!slot) {
      slot = document.createElement('button');
      (slot as HTMLButtonElement).type = 'button';
      slot.className = 'tray-pack tray-new';
      slot.setAttribute('role', 'listitem');
      slot.dataset.pack = key;
      slot.setAttribute('aria-label', packKind(key).name + ' ' + packCards(key) + '张');
      slot.innerHTML = `<span class="tray-art"><canvas data-mini="${key}" aria-hidden="true"></canvas></span><b class="tray-count"></b><span class="tray-label">${packKind(key).name}</span>`;
      const s = slot;
      s.addEventListener('animationend', (e) => {
        if (e.target === s && e.animationName === 'tray-pack-in') s.classList.remove('tray-new');
      });
      s.addEventListener('animationend', (e) => {
        if (e.target === s && e.animationName === 'tray-landed') s.classList.remove('landed');
      });
      tray.insertBefore(s, tray.children[i] || null);
      mountMiniPack(s.querySelector('canvas'), key, i * 1.7, i % 2 ? 0.07 : -0.07);
      added = true;
    } else if (tray.children[i] !== slot) {
      tray.insertBefore(slot, tray.children[i] || null);
    }
    if (slot.style.getPropertyValue('--i') !== String(i)) slot.style.setProperty('--i', String(i));
    const count = slot.querySelector('.tray-count')!;
    const label = packCountLabel(key);
    const visibility = shownCount(key) ? '' : 'hidden';
    if (count.textContent !== label) count.textContent = label;
    const nameEl = slot.querySelector('.tray-label');
    const packTitle = packKind(key).name;
    if (nameEl && nameEl.textContent !== packTitle) nameEl.textContent = packTitle;
    if (slot.title !== packTitle) slot.title = packTitle;
    if (slot.style.visibility !== visibility) slot.style.visibility = visibility;
  }
  updateTrayTotal();
  if (added) warmPackLabels(ownedPacks());
  renderPile();
  kickMini();
}

export function syncCurrentPack(): void {
  if (!save.packs[save.currentPack]) {
    const next = ownedPacks()[0] ?? 'base:1';
    if (next !== save.currentPack) {
      save.currentPack = next;
      storeSave();
    }
  }
  if (pack3d.packKey !== save.currentPack) {
    pack3d.packKey = save.currentPack;
    paintPackTextures();
    wakePack();
  }
  renderTray();
}

export function bindTrayEvents(parkPendingFn: () => void): void {
  app.hooks.renderTray = renderTray;
  app.hooks.updateEmptyStockGuide = updateEmptyStockGuide;

  emptyStockGuide.addEventListener('click', (event) => {
    const btn = (event.target as Element).closest<HTMLButtonElement>('[data-esg]');
    if (!btn) return;
    const action = btn.dataset.esg;
    if (action === 'chest') {
      app.hooks.openChest();
    } else if (action === 'claim-base') {
      const m = marketState();
      if (baseLeft(m) > 0) return;
      m.baseAt = Date.now();
      save.packs[BASE_GIFT] = (save.packs[BASE_GIFT] ?? 0) + BASE_GIFT_N;
      save.currentPack = BASE_GIFT;
      storeSave();
      sfx('claim');
      app.hooks.trophyBump('market');
      syncCurrentPack();
      app.hooks.updateMarketDot();
    } else if (action === 'market') {
      app.hooks.showMarket();
    } else if (action === 'famous' || action === 'themes') {
      app.binderMode = action;
      byId('binderButton').click();
    } else if (action === 'trophy') {
      byId('trophyButton').click();
    } else if (action === 'binder') {
      byId('binderButton').click();
    }
  });

  tray.addEventListener('click', (event) => {
    const item = (event.target as Element).closest<HTMLElement>('[data-pack]');
    if (!item || app.swapping || app.opening || app.grip || app.progress > 0) return;
    const key = item.dataset.pack!;
    const old = save.currentPack;
    const trayCanvas = item.querySelector('canvas')!;
    app.swapping = true;
    const swapTier = key === 'base:1' ? 0 : (SHELF_TIER[shelfOf(key)] ?? 0);
    sfx('packSelect', swapTier, null, { pan: panFromElement(item) });
    try {
      const fromMini = ([...miniPack.items].find((m: any) => m.canvas === trayCanvas) as any) || { phase: 0, roll: 0 };
      const trayRect = trayCanvas.getBoundingClientRect();
      save.currentPack = key;
      storeSave();
      if (app.pending) {
        parkPendingFn();
        storeSave();
      }
      const reveal = () => {
        stage.classList.remove('swapping');
        trayCanvas.style.visibility = '';
        app.swapping = false;
      };
      item.dataset.pack = old;
      trayCanvas.dataset.mini = old;
      item.querySelector('.tray-count')!.textContent = packCountLabel(old);
      const swappedName = item.querySelector('.tray-label');
      if (swappedName) swappedName.textContent = packKind(old).name;
      item.title = packKind(old).name;
      item.setAttribute('aria-label', packKind(old).name + ' ' + packCards(old) + '张');
      updateTrayTotal();
      if (fromMini.canvas) {
        fromMini.key = old;
        fromMini.drawnAt = null;
        kickMini();
      }
      pack3d.packKey = key;
      paintPackTextures();
      wakePack();
      renderPile();
      const toMini = fromMini;
      const ok =
        !motion.matches &&
        pack3d.ok &&
        runPackSwap({
          outKey: old,
          inKey: key,
          bigCanvas: pack3d.canvas,
          trayCanvas,
          trayRect,
          fromMini: { ...fromMini },
          toMini,
          onStart: () => {
            stage.classList.add('swapping');
            trayCanvas.style.visibility = 'hidden';
          },
          onEnd: reveal,
        });
      if (!ok) reveal();
    } catch (e) {
      console.warn('Pack selection interrupted', e);
      swap3d.finish?.();
      app.swapping = false;
      stage.classList.remove('swapping');
      trayCanvas.style.visibility = '';
      try {
        syncCurrentPack();
      } catch {}
    }
  });
}
