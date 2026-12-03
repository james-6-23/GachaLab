import { detectLang, ensureLocaleLoaded } from '@/core/i18n';
import { prefs, syncPrefsClasses } from '@/core/prefs';
import { packKind } from '@/data/packs';
import { save, trophyFirstRun } from '@/core/store';
import { mountStaticIcons } from '@/render/icons';
import { paperTexture } from '@/render/pixelPortrait';
import {
  clearMouthFx,
  initPack3d,
  invalidatePackMetrics,
  kickMini,
  labelWarmTimer,
  miniCache,
  miniPack,
  packLabels,
  packThumbs,
  paintPackTextures,
  showPackFallback,
  swap3d,
  wakePack,
} from '@/render/pack3d';
import { clearTransientFx, fx, resumeFx, sizeFx } from '@/render/effects';
import { app, byId } from '@/ui/appContext';
import { setLang } from '@/ui/i18nDom';
import { bindGlobalViewControls, counters, updateMusic, updateSharedDock, updateSound } from '@/ui/views';
import { initBgmHooks } from '@/render/bgm';
import { bindDialogEvents } from '@/ui/dialog';
import { allTags, bindCardViewEvents, prepareCardBackArt } from '@/ui/cardView';
import { bindSpreadEvents } from '@/ui/spreadView';
import { bindTrayEvents, syncCurrentPack } from '@/ui/tray';
import {
  bindPackOpenerEvents,
  cancelTearFrame,
  clearGrip,
  createPending,
  parkPending,
  recoverPackInput,
  setTear,
} from '@/ui/packOpener';
import { bindBinderEvents, showBinder } from '@/ui/binder';
import { bindMarketEvents, updateMarketDot } from '@/ui/market';
import { bindWorkshopEvents } from '@/ui/workshop';
import { bindTodayInHistoryEvents } from '@/ui/todayInHistory';
import { bindDailyQuestEvents } from '@/ui/dailyQuests';
import { bindBlessingEvents } from '@/ui/blessingView';
import { bindLeaderboardEvents } from '@/ui/leaderboard';
import { bindAccountEvents, initCloudFeature } from '@/ui/account';
import { bindPlayerProfileEvents } from '@/ui/playerProfile';
import { bindInboxEvents } from '@/ui/inbox';
import { bindShareGiftEvents } from '@/ui/shareGift';
import {
  bindLevelChestEvents,
  cancelChestFlights,
  clearTrophyText,
  playCharge,
  renderChest,
  renderLevel,
} from '@/ui/levelChest';
import { bindTrophyEvents, checkTrophies } from '@/ui/trophy';
import { bindSettingsEvents, fitDock, fitTitle, paintAboutButton, paintLangButton } from '@/ui/settings';
import { bindDesktopInteractions } from '@/ui/desktop';
import { bindArchiveProfileEvents } from '@/ui/archiveProfile';
import { initOpenStockBadge, settlePackTransfers } from '@/ui/packTransfer';

async function bootstrap(): Promise<void> {
  syncPrefsClasses();
  mountStaticIcons();

  // Wire all UI modules and event listeners
  bindGlobalViewControls();
  bindDialogEvents(allTags);
  bindCardViewEvents(showBinder);
  bindSpreadEvents();
  bindTrayEvents(parkPending);
  bindPackOpenerEvents(playCharge);
  bindBinderEvents();
  bindMarketEvents();
  bindWorkshopEvents();
  bindTodayInHistoryEvents();
  bindDailyQuestEvents();
  bindBlessingEvents();
  bindLeaderboardEvents();
  bindAccountEvents();
  bindPlayerProfileEvents();
  bindInboxEvents();
  bindShareGiftEvents();
  bindLevelChestEvents();
  bindTrophyEvents();
  bindSettingsEvents();
  bindDesktopInteractions();
  bindArchiveProfileEvents();
  initOpenStockBadge();
  initBgmHooks();

  let pack3dBooted = false;
  let fontsReady = false;

  const refreshPackFontTextures = () => {
    packLabels.clear();
    packThumbs.clear();
    miniCache.clear();
    if (miniPack.gl) {
      for (const pair of miniPack.tex.values()) {
        for (const t of pair) miniPack.gl.deleteTexture(t);
      }
    }
    miniPack.tex.clear();
    if (swap3d.layers) {
      for (const layer of swap3d.layers) layer.key = null;
    }
    for (const item of miniPack.items) item.drawnAt = 0;
    if (pack3dBooted) {
      try {
        paintPackTextures();
        wakePack();
      } catch {}
    }
    kickMini();
  };

  const ensurePack3dReady = () => {
    if (pack3dBooted) {
      if (app.screen === 'home') wakePack();
      return;
    }
    pack3dBooted = true;
    if (!initPack3d()) showPackFallback();
    document.documentElement.style.setProperty('--paper-tex', `url(${paperTexture(1)})`);
    if (fontsReady) refreshPackFontTextures();
    sizeFx();
    fx.hidden = true;
    invalidatePackMetrics();
    if (app.screen === 'home') wakePack();
  };
  app.hooks.ensurePack3dReady = ensurePack3dReady;

  document.fonts
    ?.load('750 16px Archive', '1000亿分之一')
    .then(() => {
      fontsReady = true;
      refreshPackFontTextures();
    })
    .catch(() => {});

  addEventListener('resize', () => {
    if (pack3dBooted) invalidatePackMetrics();
    sizeFx();
    if (pack3dBooted && app.screen === 'home' && !document.body.classList.contains('auth-gated')) wakePack();
  });

  const stage = byId('stage');
  stage.addEventListener('pointerdown', wakePack, { capture: true });
  stage.addEventListener('pointerenter', wakePack);

  document.addEventListener('dialogclosed', () => {
    if (pack3dBooted && app.screen === 'home' && !document.body.classList.contains('auth-gated')) {
      wakePack();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearTrophyText();
      swap3d.finish?.();
      if (app.grip) {
        try {
          clearGrip();
          cancelTearFrame();
          app.clickBlocked = false;
          setTear(0);
        } catch {
          recoverPackInput();
        }
      }
      cancelChestFlights();
      settlePackTransfers();
      clearTransientFx();
      clearMouthFx();
      clearTimeout(labelWarmTimer);
    } else {
      sizeFx();
      resumeFx();
      if (pack3dBooted && app.screen === 'home' && !document.body.classList.contains('auth-gated')) wakePack();
      kickMini();
    }
  });

  // Sync device-local sound preference before painting controls (never force-unmute!)
  save.sound = prefs.sound;

  // Initial UI render
  byId('packWrap').classList.toggle('has-interacted', save.guideSeen);
  setTear(app.progress);
  updateSound();
  updateMusic();
  counters();
  syncCurrentPack();
  updateMarketDot();
  renderLevel();
  renderChest();

  document.body.dataset.screen ??= app.screen;
  app.trophyReady = true;
  checkTrophies(trophyFirstRun);

  if (!save.draws && !save.keys.length && app.pending && app.pending.tier > 0 && !packKind(save.currentPack).famous) {
    app.pending = null;
    save.pending = null;
    createPending();
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') document.body.classList.add('kbd');
  });
  document.addEventListener('pointerdown', () => document.body.classList.remove('kbd'));

  paintAboutButton();
  updateSharedDock(app.screen);
  const initialLang = detectLang();
  await Promise.all([ensureLocaleLoaded(initialLang), initCloudFeature()]);
  await setLang(initialLang, false);
  paintLangButton();
  fitTitle();
  fitDock();

  // Only initialize WebGL 3D pack when entering the game (skip while sitting on full-screen auth gate)
  if (!document.body.classList.contains('auth-gated')) {
    ensurePack3dReady();
    window.requestIdleCallback?.(prepareCardBackArt);
  }
}

bootstrap().finally(() => {
  document.documentElement.classList.remove('booting');
  document.getElementById('bootSplash')?.remove();
});
