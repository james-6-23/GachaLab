import { detectLang, ensureLocaleLoaded } from '@/core/i18n';
import { syncPrefsClasses } from '@/core/prefs';
import { packKind } from '@/data/packs';
import { save, storeSave, trophyFirstRun } from '@/core/store';
import { mountStaticIcons } from '@/render/icons';
import { paperTexture } from '@/render/pixelPortrait';
import {
  clearMouthFx,
  initPack3d,
  invalidatePackMetrics,
  kickMini,
  labelWarmTimer,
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

  // Initialize 3D pack surface, procedural paper textures, and FX canvas
  if (!initPack3d()) showPackFallback();
  document.fonts
    ?.load('750 16px Archive', '1000亿分之一')
    .then(() => {
      paintPackTextures();
      wakePack();
    })
    .catch(() => {});

  document.documentElement.style.setProperty('--paper-tex', `url(${paperTexture(1)})`);
  document.documentElement.style.setProperty('--desk-tex', `url(${paperTexture(0.55)})`);
  sizeFx();
  fx.hidden = true;

  addEventListener('resize', () => {
    invalidatePackMetrics();
    sizeFx();
    wakePack();
  });

  const stage = byId('stage');
  stage.addEventListener('pointerdown', wakePack, { capture: true });
  stage.addEventListener('pointerenter', wakePack);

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
      if (app.screen === 'home') wakePack();
      kickMini();
    }
  });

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
  if (!save.sound) {
    save.sound = true;
    storeSave();
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') document.body.classList.add('kbd');
  });
  document.addEventListener('pointerdown', () => document.body.classList.remove('kbd'));

  paintAboutButton();
  updateSharedDock(app.screen);
  const initialLang = detectLang();
  await ensureLocaleLoaded(initialLang);
  await setLang(initialLang, false);
  paintLangButton();
  fitTitle();
  fitDock();

  await initCloudFeature();
  window.requestIdleCallback?.(prepareCardBackArt);
}

bootstrap().finally(() => {
  document.documentElement.classList.remove('booting');
});
