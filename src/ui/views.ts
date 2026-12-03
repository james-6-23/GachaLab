import type { ScreenName } from '@/types/game';
import { TAU, number } from '@/core/rng';
import { personKey } from '@/core/person';
import { hasStorageIssue, save, storeSave } from '@/core/store';
import { prefs, savePrefs } from '@/core/prefs';
import { icon } from '@/render/icons';
import { sfx, suspendAudio } from '@/render/audio';
import { syncBgmState } from '@/render/bgm';
import { syncPortraitLoop } from '@/render/pixelPortrait';
import { clearMouthFx, invalidatePackMetrics, kickMini, labelWarmTimer, pack3d, swap3d, wakePack } from '@/render/pack3d';
import { clearTransientFx, emit } from '@/render/effects';
import { app, byId } from '@/ui/appContext';
import { settlePackTransfers } from '@/ui/packTransfer';

export const views: Record<ScreenName, HTMLElement> = {
  home: byId('homeView'),
  result: byId('resultView'),
  binder: byId('binderView'),
  market: byId('marketView'),
  trophy: byId('trophyView'),
  workshop: byId('workshopView'),
  leaderboard: byId('leaderboardView'),
};

export const mainViewport = document.querySelector('#frame>main') as HTMLElement;
export const sharedDock = byId('sharedDock');
export const tabIds: Record<'home' | 'binder' | 'trophy' | 'market' | 'workshop' | 'leaderboard', string> = {
  home: 'homeButton',
  binder: 'binderButton',
  trophy: 'trophyButton',
  market: 'marketButton',
  workshop: 'workshopButton',
  leaderboard: 'leaderboardButton',
};
export const tabScroll: Record<string, number> = {
  home: 0,
  binder: 0,
  trophy: 0,
  market: 0,
  workshop: 0,
  leaderboard: 0,
};

export function updateSharedDock(target: ScreenName): void {
  const isTab = Object.prototype.hasOwnProperty.call(tabIds, target);
  document.documentElement.classList.toggle('tab-layout', isTab);
  sharedDock.hidden = !isTab;
  for (const [key, id] of Object.entries(tabIds)) {
    const button = byId(id);
    const active = key === target;
    button.classList.toggle('selected', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}

export function show(target: ScreenName): void {
  const previous = app.screen;
  if (target !== previous && Object.prototype.hasOwnProperty.call(tabIds, previous)) {
    tabScroll[previous] = mainViewport.scrollTop;
  }
  if (target !== app.screen) {
    clearTransientFx();
    if (target === 'home' || target === 'result') settlePackTransfers();
    if (app.screen === 'result') app.hooks.clearSpread();
    if (app.screen === 'home') {
      app.hooks.clearTrophyText();
      swap3d.finish?.();
      clearMouthFx();
      app.hooks.cancelChestFlights();
    }
  }
  if (app.screen === 'home' && target !== 'home') {
    views.home.classList.add('home-entered');
    const tray = byId('tray');
    for (const slot of Array.from(tray.children)) slot.classList.remove('tray-new', 'landed');
    clearTimeout(labelWarmTimer);
  }
  if (target === 'home' && app.screen !== 'home') {
    pack3d.spin = 1;
    pack3d.flyStart = 0;
  }
  app.screen = target;
  document.body.dataset.screen = target;
  for (const key of Object.keys(views) as ScreenName[]) {
    views[key].hidden = key !== target;
  }
  updateSharedDock(target);
  if (target !== previous) {
    window.scrollTo(0, 0);
    mainViewport.scrollTop = tabScroll[target] ?? 0;
  }
  if (target === 'home') {
    invalidatePackMetrics();
    wakePack();
    app.hooks.renderLevel();
    app.hooks.updateEmptyStockGuide();
  }
  kickMini();
  syncPortraitLoop();
}

export function updateSound(): void {
  const button = byId('soundButton');
  const tip = save.sound ? '关闭音效' : '开启音效';
  button.innerHTML = icon(save.sound ? 'sound' : 'mute');
  button.classList.toggle('is-muted', !save.sound);
  button.setAttribute('aria-pressed', String(save.sound));
  button.setAttribute('aria-label', '游戏音效');
  button.title = tip;
}

export function updateMusic(): void {
  const button = document.getElementById('musicButton');
  if (!button) return;
  const tip = prefs.music ? '关闭音乐' : '开启音乐';
  button.innerHTML = icon(prefs.music ? 'music' : 'musicOff');
  button.classList.toggle('is-playing', prefs.music);
  button.classList.toggle('is-muted', !prefs.music);
  button.setAttribute('aria-pressed', String(prefs.music));
  button.setAttribute('aria-label', '背景音乐');
  button.title = tip;
}

let freshTimer: any = 0;
export function counters(): void {
  const count = `已开启 <strong>${number(save.draws)}</strong> 包`;
  const suffix = hasStorageIssue() ? ' · 当前浏览器未能保存进度' : '';
  byId('homeCount').innerHTML = count + suffix;
  const deskCards = document.getElementById('deskCardsCount');
  if (deskCards) deskCards.textContent = number(save.keys.length);
  const deskFav = document.getElementById('deskFavCount');
  if (deskFav) deskFav.textContent = number(save.favorites.length);
  const fresh = !save.draws && !save.keys.length;
  const body = document.body.classList;
  if (fresh) {
    if (freshTimer) {
      clearTimeout(freshTimer);
      freshTimer = 0;
    }
    body.add('fresh');
  } else if (body.contains('fresh')) {
    if (save.draws > 1 || save.keys.length > 1) {
      if (freshTimer) {
        clearTimeout(freshTimer);
        freshTimer = 0;
      }
      body.remove('fresh');
    } else if (!freshTimer) {
      freshTimer = setTimeout(() => {
        freshTimer = 0;
        body.remove('fresh');
      }, 2000);
    }
  }
  app.hooks.renderBlessing();
}

export function updateFavoriteButton(button: Element, active: boolean): void {
  const label = active ? '取消收藏' : '收藏此卡';
  button.setAttribute('aria-pressed', String(active));
  button.setAttribute('aria-label', label);
  (button as HTMLElement).title = label;
}

export function favoriteState(): void {
  const button = byId('favoriteButton');
  updateFavoriteButton(button, !!app.viewed && save.favorites.includes(personKey(app.viewed)));
}

export function toggleFavorite(key: string, button?: Element | null): boolean {
  const index = save.favorites.indexOf(key);
  const active = index === -1;
  if (active) {
    save.favorites.push(key);
    sfx('fav');
    if (button) {
      button.classList.remove('pop');
      void (button as HTMLElement).offsetWidth;
      button.classList.add('pop');
      const r = button.getBoundingClientRect();
      emit(r.x + r.width / 2, r.y + r.height / 2, 12, {
        colors: ['#ff8fb4', '#ffd0e0', '#ffffff'],
        spread: TAU,
        speed: [40, 170],
        life: [0.35, 0.75],
        size: [0.8, 1.8],
        gravity: 120,
        drag: 2.4,
      });
    }
  } else {
    save.favorites.splice(index, 1);
    sfx('unfav');
  }
  storeSave();
  counters();
  return active;
}

export function bindGlobalViewControls(): void {
  byId('favoriteButton').addEventListener('click', (event) => {
    if (!app.viewed || app.batchOpening) return;
    toggleFavorite(personKey(app.viewed), event.currentTarget as Element);
    favoriteState();
  });

  byId('soundButton').addEventListener('click', () => {
    const next = !save.sound;
    save.sound = next;
    savePrefs({ sound: next });
    storeSave();
    updateSound();
    counters();
    if (next) sfx('tick');
    else suspendAudio();
  });

  document.getElementById('musicButton')?.addEventListener('click', () => {
    const next = !prefs.music;
    savePrefs({ music: next });
    updateMusic();
    syncBgmState();
    if (next && save.sound) sfx('tick');
  });

  app.hooks.show = show;
  app.hooks.counters = counters;
}
