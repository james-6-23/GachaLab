import type { LocaleCode } from '@/types/game';
import { LANGS, getLang, tr } from '@/core/i18n';
import { LANG_ICON, icon } from '@/render/icons';
import { sfx } from '@/render/audio';
import {
  kickMini,
  miniCache,
  miniPack,
  packLabels,
  packThumbs,
  paintPackTextures,
  swap3d,
  wakePack,
} from '@/render/pack3d';
import { app, byId } from '@/ui/appContext';
import { setLang } from '@/ui/i18nDom';
import { tabIds } from '@/ui/views';
import { getDialog, openDialog } from '@/ui/dialog';
import { renderPerson } from '@/ui/cardView';
import { renderTray } from '@/ui/tray';
import { renderBinder } from '@/ui/binder';
import { renderMarket } from '@/ui/market';
import { chestResetTex, renderLevel } from '@/ui/levelChest';
import { renderTrophies } from '@/ui/trophy';

export function paintLangButton(): void {
  const lang = getLang();
  byId('langButton').innerHTML = LANG_ICON + `<span>${LANGS.find(([c]) => c === lang)?.[1] ?? ''}</span>`;
}

export function paintAboutButton(): void {
  const button = byId('aboutButton');
  button.innerHTML = icon('info');
  button.setAttribute('aria-label', tr('关于'));
}

export function showAbout(): void {
  openDialog(
    '关于',
    `<nav class="about-links">
    <a class="about-nav" href="/privacy" target="_blank" rel="noopener"><span class="about-nav-icon">${icon('shield')}</span><span>隐私政策</span><span class="about-chevron" aria-hidden="true">›</span></a>
    <a class="about-nav" href="/contact" target="_blank" rel="noopener"><span class="about-nav-icon">${icon('mail')}</span><span>联系</span><span class="about-chevron" aria-hidden="true">›</span></a>
  </nav>`,
  );
}

export function fitTitle(): void {
  const h = byId('gameTitle');
  h.style.fontSize = '';
  const parentWidth = h.parentElement?.clientWidth ?? 0;
  const room = (parentWidth > 120 ? parentWidth : document.documentElement.clientWidth) - 24;
  const r = document.createRange();
  r.selectNodeContents(h);
  let size = parseFloat(getComputedStyle(h).fontSize);
  for (let n = 0; n < 30 && r.getBoundingClientRect().width > room && size > 18; n++) {
    size -= 1;
    h.style.fontSize = size + 'px';
  }
}

export function fitDock(): void {
  const entries = Array.from(document.querySelectorAll<HTMLElement>('.home-entries .entry:not([hidden])'));
  entries.forEach((e) => {
    e.style.fontSize = '';
  });
  if (!entries.length || window.innerWidth >= 960) return;
  let size = parseFloat(getComputedStyle(entries[0]).fontSize);
  const over = () => entries.some((e) => e.scrollWidth > e.clientWidth + 1);
  for (let n = 0; n < 14 && over() && size > 9; n++) {
    size -= 0.5;
    entries.forEach((e) => {
      e.style.fontSize = size + 'px';
    });
  }
}

export function bindSettingsEvents(): void {
  app.hooks.fitDock = fitDock;

  const dialog = getDialog();
  const levelDialog = byId('levelDialog');

  // Batch lock active only during chest collection sequence.
  const stop = (e: Event) => {
    if (app.chestBusy && e.isTrusted) {
      if (e.cancelable) e.preventDefault();
      e.stopImmediatePropagation();
    }
  };
  for (const type of [
    'pointerdown',
    'pointerup',
    'pointermove',
    'touchstart',
    'touchmove',
    'touchend',
    'click',
    'dblclick',
    'contextmenu',
    'wheel',
    'keydown',
    'keyup',
  ]) {
    document.addEventListener(type, stop, { capture: true, passive: false });
  }

  // Mobile home buttons: dispatch one click at touch-end instead of relying on delayed Safari clicks.
  {
    const selector = '#homeView button:not(#pouch),#soundButton,#sharedDock button';
    let tap: { b: HTMLButtonElement; id: number; x: number; y: number } | null = null;
    let lastTap: { b: HTMLButtonElement; at: number } | null = null;
    const eligible = (b: Element | null): b is HTMLButtonElement =>
      b instanceof HTMLButtonElement && !b.disabled && !b.closest('[hidden]') && getComputedStyle(b).visibility === 'visible';
    document.addEventListener(
      'touchstart',
      (e) => {
        tap = null;
        if (
          app.chestBusy ||
          !Object.prototype.hasOwnProperty.call(tabIds, app.screen) ||
          dialog.open ||
          !levelDialog.hidden ||
          e.touches.length !== 1
        ) {
          return;
        }
        const b = (e.target as Element).closest?.(selector) ?? null;
        if (!eligible(b)) return;
        const t = e.changedTouches[0];
        if (t) tap = { b, id: t.identifier, x: t.clientX, y: t.clientY };
      },
      { capture: true, passive: true },
    );
    document.addEventListener(
      'touchmove',
      (e) => {
        if (!tap) return;
        const t = Array.from(e.touches).find((touch) => touch.identifier === tap!.id);
        if (e.touches.length !== 1 || !t || Math.hypot(t.clientX - tap.x, t.clientY - tap.y) > 14) tap = null;
      },
      { capture: true, passive: true },
    );
    document.addEventListener(
      'touchcancel',
      () => {
        tap = null;
      },
      { capture: true, passive: true },
    );
    document.addEventListener(
      'touchend',
      (e) => {
        const a = tap;
        tap = null;
        if (
          !a ||
          app.chestBusy ||
          !Object.prototype.hasOwnProperty.call(tabIds, app.screen) ||
          dialog.open ||
          !levelDialog.hidden ||
          e.touches.length ||
          !eligible(a.b)
        ) {
          return;
        }
        const t = Array.from(e.changedTouches).find((touch) => touch.identifier === a.id);
        if (!t || Math.hypot(t.clientX - a.x, t.clientY - a.y) > 14) return;
        const r = a.b.getBoundingClientRect();
        if (t.clientX < r.left - 8 || t.clientX > r.right + 8 || t.clientY < r.top - 8 || t.clientY > r.bottom + 8) return;
        if (e.cancelable) e.preventDefault();
        lastTap = { b: a.b, at: performance.now() };
        a.b.click();
      },
      { capture: true, passive: false },
    );
    document.addEventListener(
      'click',
      (e) => {
        if (
          e.isTrusted &&
          lastTap &&
          performance.now() - lastTap.at < 750 &&
          (e.target as Element).closest?.(selector) === lastTap.b
        ) {
          lastTap = null;
          if (e.cancelable) e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      { capture: true },
    );
  }

  // Multi-touch gesture guard.
  {
    const stopDefault = (e: Event) => {
      if (e.cancelable) e.preventDefault();
    };
    for (const event of ['gesturestart', 'gesturechange', 'gestureend']) {
      document.addEventListener(event, stopDefault, { capture: true, passive: false });
    }
    for (const event of ['touchstart', 'touchmove']) {
      document.addEventListener(
        event,
        (e: Event) => {
          if ((e as TouchEvent).touches.length > 1) stopDefault(e);
        },
        { capture: true, passive: false },
      );
    }
  }

  document.addEventListener('langchange', paintLangButton);
  document.addEventListener('langchange', paintAboutButton);

  byId('aboutButton').addEventListener('click', () => {
    sfx('nav');
    showAbout();
  });

  byId('langButton').addEventListener('click', () => {
    const lang = getLang();
    sfx('nav');
    openDialog(
      '语言',
      `<div class="lang-list">${LANGS.map(([code, name]) => `<button type="button" class="lang-item${code === lang ? ' on' : ''}" data-lang="${code}" lang="${code}">${name}</button>`).join('')}</div>`,
    );
  });

  byId('dialogBody').addEventListener('click', (event) => {
    const b = (event.target as Element).closest<HTMLElement>('[data-lang]');
    if (!b) return;
    sfx('tick');
    dialog.close();
    setLang(b.dataset.lang as LocaleCode);
  });

  document.addEventListener('langchange', () => {
    packThumbs.clear();
    miniCache.clear();
    packLabels.clear();
    if (miniPack.gl) {
      for (const pair of miniPack.tex.values()) {
        for (const t of pair) miniPack.gl.deleteTexture(t);
      }
    }
    miniPack.tex.clear();
    chestResetTex();
    if (swap3d.layers) {
      for (const layer of swap3d.layers) layer.key = null;
    }
    try {
      paintPackTextures();
      wakePack();
    } catch {}
    for (const item of miniPack.items) item.drawnAt = 0;
    kickMini();
    renderTray();
    renderLevel();
    app.hooks.paintBinderSort();
    if (app.screen === 'market') renderMarket();
    if (app.screen === 'trophy') renderTrophies();
    if (app.screen === 'binder') renderBinder();
    if (app.screen === 'result' && app.viewed) {
      if (app.resultSource === 'batch' && app.batchOpening) app.hooks.presentBatchCard(app.viewed);
      else renderPerson(app.viewed, app.resultSource);
    }
  });

  document.addEventListener('langchange', () => requestAnimationFrame(fitTitle));
  addEventListener('resize', fitTitle);
  document.addEventListener('langchange', () => requestAnimationFrame(fitDock));
  addEventListener('resize', fitDock);
}
