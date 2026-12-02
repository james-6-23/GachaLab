import { packCards, packKind } from '@/data/packs';
import { save, storeSave } from '@/core/store';
import { sfx } from '@/render/audio';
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

const tray = byId('tray');
const trayWrap = byId('trayWrap');
const stage = byId('stage');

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
