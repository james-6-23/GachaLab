import { sfx } from '@/render/audio';
import { sizeFx } from '@/render/effects';
import { invalidatePackMetrics, wakePack } from '@/render/pack3d';
import { app, byId } from '@/ui/appContext';
import { advanceResult, canAdvanceResult } from '@/ui/cardView';
import { getDialog } from '@/ui/dialog';
import { fitDock, fitTitle } from '@/ui/settings';

const TAB_KEYS: Readonly<Record<string, string>> = {
  '1': 'homeButton',
  '2': 'binderButton',
  '3': 'trophyButton',
  '4': 'marketButton',
  '5': 'workshopButton',
  '6': 'leaderboardButton',
};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function isInteractiveFocus(): boolean {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement)) return false;
  if (el.id === 'pouch') return false;
  return el.tagName === 'BUTTON' || el.tagName === 'A' || el.getAttribute('role') === 'button';
}

export function bindDesktopInteractions(): void {
  const dialog = getDialog();
  const levelDialog = byId('levelDialog');
  const tray = byId('tray');

  document.addEventListener('keydown', (event) => {
    if (document.body.classList.contains('auth-gated')) return;
    if (event.metaKey || event.ctrlKey || event.altKey || app.chestBusy) return;

    // Gift ceremony full-screen overlay takes precedence over underlying shortcuts
    const giftCeremony = document.getElementById('giftCeremony');
    if (giftCeremony && !giftCeremony.hidden) {
      if (event.key === 'Escape' || event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        giftCeremony.click();
      }
      return;
    }

    if (isEditableTarget(event.target)) return;

    // Top-layer <dialog> takes precedence over lower overlays like #levelDialog
    if (dialog.open) return;

    // Level-up modal overlay handling
    if (!levelDialog.hidden) {
      if (event.key === 'Escape' || event.key === ' ' || event.key === 'Enter') {
        const ok = document.getElementById('levelDialogOk') as HTMLButtonElement | null;
        if (ok && !ok.disabled) {
          event.preventDefault();
          ok.click();
        }
      }
      return;
    }

    const key = event.key;

    // Sound mute/unmute
    if (key === 'm' || key === 'M') {
      if (event.repeat) return;
      event.preventDefault();
      byId('soundButton').click();
      return;
    }

    // Background music toggle
    if (key === 'b' || key === 'B') {
      if (event.repeat) return;
      event.preventDefault();
      document.getElementById('musicButton')?.click();
      return;
    }

    // Escape: stop batch open, skip spread reveal, or return from result/spread view
    if (key === 'Escape') {
      if (app.screen === 'result') {
        event.preventDefault();
        if (app.hooks.isSpreadActive()) {
          if (app.batchOpening) {
            sfx('tick');
            app.hooks.stopBaseBatch();
            app.hooks.restoreSpread();
          } else if (app.hooks.isSpreadRevealing()) {
            app.hooks.revealAllSpread();
          } else {
            sfx('nav');
            app.hooks.prepareNext();
          }
          return;
        }
        if (app.batchOpening) {
          sfx('tick');
          app.hooks.stopBaseBatch();
        } else {
          const back = byId<HTMLButtonElement>('resultBack');
          if (!back.hidden && !back.disabled && back.style.visibility !== 'hidden') back.click();
          else app.hooks.prepareNext();
        }
      }
      return;
    }

    // 1..4 tab navigation on workspace screens
    const tabId = TAB_KEYS[key];
    if (tabId) {
      if (
        event.repeat ||
        app.screen === 'result' ||
        app.opening ||
        app.batchOpening ||
        document.body.classList.contains('fresh')
      ) {
        return;
      }
      const btn = byId<HTMLButtonElement>(tabId);
      if (!btn.hidden && !btn.disabled) {
        event.preventDefault();
        btn.click();
      }
      return;
    }

    // Space / Enter primary action
    if (key === ' ' || key === 'Enter') {
      if (event.repeat || isInteractiveFocus()) return;
      if (app.screen === 'home') {
        if (!app.opening && !app.swapping && !app.grip && !app.batchOpening) {
          event.preventDefault();
          byId('pouch').click();
        }
        return;
      }
      if (app.screen === 'result') {
        if (app.hooks.isSpreadActive()) {
          event.preventDefault();
          if (app.hooks.isSpreadRevealing()) {
            app.hooks.revealAllSpread();
          } else if (app.batchOpening) {
            sfx('tick');
            app.hooks.stopBaseBatch();
            app.hooks.restoreSpread();
          } else {
            byId<HTMLButtonElement>('spreadPrimaryBtn').click();
          }
          return;
        }
        if (app.batchOpening) {
          event.preventDefault();
          sfx('tick');
          app.hooks.stopBaseBatch();
          return;
        }
        const cta = byId('againButton').closest('.cta-row');
        if (cta && !cta.classList.contains('waiting')) {
          event.preventDefault();
          void advanceResult();
        }
      }
      return;
    }

    // Arrow navigation on result stack & binder pagination
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      if (app.screen === 'result' && !app.batchOpening && !app.hooks.isSpreadActive()) {
        if (key === 'ArrowLeft' && app.cardHistory.length > 0) {
          event.preventDefault();
          byId<HTMLButtonElement>('resultBack').click();
          return;
        }
        if (canAdvanceResult()) {
          event.preventDefault();
          void advanceResult(key === 'ArrowRight' ? 1 : -1);
        }
        return;
      }
      if (app.screen === 'binder') {
        const pager = byId('binderPager');
        if (!pager.hidden) {
          const dir = key === 'ArrowLeft' ? '-1' : '1';
          const btn = pager.querySelector<HTMLButtonElement>(`button[data-page="${dir}"]`);
          if (btn && !btn.disabled) {
            event.preventDefault();
            btn.click();
          }
        }
      }
      return;
    }

    // F to favorite viewed card
    if (
      (key === 'f' || key === 'F') &&
      app.screen === 'result' &&
      !app.batchOpening &&
      !app.hooks.isSpreadActive() &&
      !event.repeat
    ) {
      const fav = byId<HTMLButtonElement>('favoriteButton');
      if (!fav.hidden && !fav.disabled) {
        event.preventDefault();
        fav.click();
      }
    }
  });

  // Translate vertical mouse wheel to horizontal tray scroll on compact/tablet widths
  tray.addEventListener(
    'wheel',
    (event) => {
      if (tray.scrollWidth <= tray.clientWidth + 2) return;
      if (!event.shiftKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.preventDefault();
        tray.scrollLeft += event.deltaY;
      }
    },
    { passive: false },
  );

  // Recalculate 3D foil metrics and typography when crossing the desktop breakpoint
  const desktopMql = window.matchMedia('(min-width: 960px)');
  const onBreakpoint = () => {
    invalidatePackMetrics();
    sizeFx();
    fitTitle();
    fitDock();
    if (app.screen === 'home') wakePack();
  };
  if (typeof desktopMql.addEventListener === 'function') {
    desktopMql.addEventListener('change', onBreakpoint);
  }
}
