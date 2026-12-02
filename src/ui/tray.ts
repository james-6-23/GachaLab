import { MARKET_UNLOCK_LEVEL, SHELF_INTERVAL, packCards, packKind } from '@/data/packs';
import { baseLeft, shelfSlot } from '@/core/progression';
import { getLang } from '@/core/i18n';
import { marketState, save, storeSave } from '@/core/store';
import { sfx } from '@/render/audio';
import { icon } from '@/render/icons';
import {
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

const tray = byId('tray');
const trayWrap = byId('trayWrap');
const stage = byId('stage');
const emptyStockGuide = byId('emptyStockGuide');
const deskHint = document.getElementById('deskHint');
let emptyCountdownTimer: any = 0;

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

export function updateEmptyStockGuide(): void {
  const total = shownCount(save.currentPack);
  const empty = total < 1 && ownedPacks().length === 0;
  if (deskHint) deskHint.hidden = empty;
  if (!empty) {
    emptyStockGuide.hidden = true;
    emptyStockGuide.innerHTML = '';
    stopEmptyCountdown();
    return;
  }
  emptyStockGuide.hidden = false;
  const chests = app.hooks.chestShown();
  const marketUnlocked = save.level.lv >= MARKET_UNLOCK_LEVEL;
  const free = marketUnlocked ? app.hooks.marketFreeCount() : 0;

  let html = '';
  let needsTick = false;

  if (chests > 0) {
    html = `<p class="esg-text">卡包已开完，你有 <b>${chests}</b> 个升级宝箱</p>
      <div class="esg-actions"><button type="button" class="primary esg-cta" data-esg="chest"><span class="esg-icon" aria-hidden="true">${icon('star')}</span><span>开启宝箱</span><b>×${chests}</b></button></div>`;
  } else if (marketUnlocked && free > 0) {
    html = `<p class="esg-text">当前库存已空，市场有免费卡包等你领取</p>
      <div class="esg-actions"><button type="button" class="primary esg-cta" data-esg="market"><span class="esg-icon" aria-hidden="true">${icon('sparkle')}</span><span>去市场领取</span><b>${free}</b><span class="esg-arrow" aria-hidden="true">${icon('arrow')}</span></button></div>`;
  } else {
    needsTick = true;
    const now = Date.now();
    const m = marketState(now);
    const bLeft = baseLeft(m);
    const sLeft = Math.max(0, (shelfSlot(now) + 1) * SHELF_INTERVAL - now);
    const cdLine =
      bLeft > 0
        ? `<span>基础包刷新</span><b>${formatMmSs(bLeft)}</b><span class="esg-dot">·</span><span>货架重置</span><b>${formatMmSs(sLeft)}</b>`
        : `<span>基础包已就绪</span><span class="esg-dot">·</span><span>货架重置</span><b>${formatMmSs(sLeft)}</b>`;
    html = `<p class="esg-text">卡包冷却中</p>
      <p class="esg-cd" id="esgCountdown">${cdLine}</p>
      <div class="esg-actions">
        ${marketUnlocked ? `<button type="button" class="esg-sub-btn" data-esg="market">去市场看看</button>` : ''}
        <button type="button" class="esg-sub-btn" data-esg="binder">逛逛图鉴</button>
      </div>`;
  }

  emptyStockGuide.innerHTML = html;
  if (getLang() !== 'zh') trNode(emptyStockGuide);

  if (needsTick && app.screen === 'home') {
    if (!emptyCountdownTimer) {
      emptyCountdownTimer = setInterval(() => {
        if (app.screen !== 'home' || shownCount(save.currentPack) > 0) {
          stopEmptyCountdown();
          return;
        }
        app.hooks.updateMarketDot();
        updateEmptyStockGuide();
      }, 1000);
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
    } else if (action === 'market') {
      app.hooks.showMarket();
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
    sfx('flip');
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
