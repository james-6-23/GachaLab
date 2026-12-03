import {
  DAILY_BONUS_PACK,
  DAILY_QUEST_COUNT,
  applyDailyEvent,
  canClaimBonus,
  canClaimQuest,
  claimBonus,
  claimQuest,
  claimableCount,
  ensureDailyState,
  questsForDay,
  type DailyQuest,
  type DailyQuestEvent,
  type DailyQuestState,
} from '@/core/dailyQuests';
import { packTierOfKey } from '@/core/gameplay';
import { getLang } from '@/core/i18n';
import { dayKey } from '@/core/progression';
import { addChronicles, save, storeSave } from '@/core/store';
import { MARKET_UNLOCK_LEVEL, packKind } from '@/data/packs';
import { panFromElement, sfx } from '@/render/audio';
import { floatDots } from '@/render/effects';
import { icon } from '@/render/icons';
import { app } from '@/ui/appContext';
import { getDialog, openDialog } from '@/ui/dialog';
import { trNode } from '@/ui/i18nDom';
import { flyPacksToOpen } from '@/ui/packTransfer';

const DIALOG_KIND = 'daily';
let questCache: { day: string; quests: DailyQuest[] } | null = null;

/** Today's quests and state, rolling the save over to a fresh day when needed. */
function today(): { state: DailyQuestState; quests: DailyQuest[] } {
  const day = dayKey();
  const state = ensureDailyState(save.daily, day);
  if (save.daily !== state) save.daily = state;
  if (questCache?.day !== day) questCache = { day, quests: questsForDay(day) };
  return { state, quests: questCache.quests };
}

const dailyUnlocked = (): boolean => save.level.lv >= MARKET_UNLOCK_LEVEL;

/**
 * Feeds a gameplay event into today's quests. Callers persist the save afterwards
 * (pack collection and trophy bumps already call storeSave).
 */
export function recordDailyEvent(event: DailyQuestEvent): void {
  const { state, quests } = today();
  const done = applyDailyEvent(state, quests, event);
  renderDailyStrip(done.length > 0);
  if (done.length && isDailyDialogOpen()) paintDailyDialog();
}

export function renderDailyStrip(justCompleted = false): void {
  const strip = document.getElementById('dailyStrip') as HTMLButtonElement | null;
  if (!strip) return;
  strip.hidden = !dailyUnlocked();
  if (strip.hidden) return;
  const { state, quests } = today();
  const completed = quests.filter((q, i) => (state.progress[i] ?? 0) >= q.goal).length;
  const ready = claimableCount(state, quests);
  const allDone = state.bonus;
  const sig = `${state.day}|${completed}|${ready}|${allDone}|${getLang()}`;
  if (strip.dataset.sig !== sig) {
    strip.dataset.sig = sig;
    strip.classList.toggle('is-ready', ready > 0);
    strip.classList.toggle('is-complete', allDone);
    strip.setAttribute('aria-label', ready > 0 ? `每日委托（${ready} 项可领取）` : '每日委托');
    strip.innerHTML = `<span class="daily-strip-icon">${icon('check')}</span><span>每日委托</span><b>${completed}/${DAILY_QUEST_COUNT}</b>${
      ready > 0 ? `<i class="daily-strip-dot" aria-hidden="true">${ready}</i>` : ''
    }`;
    if (getLang() !== 'zh') trNode(strip);
  }
  if (justCompleted) {
    strip.classList.remove('is-pulsing');
    void strip.offsetWidth;
    strip.classList.add('is-pulsing');
  }
}

function questRow(quest: DailyQuest, i: number, state: DailyQuestState, quests: DailyQuest[]): string {
  const progress = Math.min(quest.goal, state.progress[i] ?? 0);
  const done = progress >= quest.goal;
  const claimed = state.claimed[i];
  const label = claimed ? '已领取' : done ? '领取' : '进行中';
  return `<li class="daily-item${done ? ' is-done' : ''}${claimed ? ' is-claimed' : ''}">
    <div class="daily-main">
      <strong>${quest.label}</strong>
      ${quest.hint ? `<small>${quest.hint}</small>` : ''}
      <div class="daily-progress">
        <progress value="${progress}" max="${quest.goal}" aria-hidden="true"></progress>
        <span>${progress}/${quest.goal}</span>
      </div>
    </div>
    <div class="daily-side">
      <span class="daily-reward">史料 +${quest.reward}</span>
      <button type="button" class="claim daily-claim" data-daily-claim="${i}"${canClaimQuest(state, quests, i) ? '' : ' disabled'}>${label}</button>
    </div>
  </li>`;
}

function dailyDialogHtml(): string {
  const { state, quests } = today();
  const bonusReady = canClaimBonus(state);
  const packName = packKind(DAILY_BONUS_PACK).name;
  return `<div class="daily-dialog">
    <p class="daily-lead">完成委托可获得史料，全部领取后再送一个${packName}</p>
    <ul class="daily-list">${quests.map((q, i) => questRow(q, i, state, quests)).join('')}</ul>
    <div class="daily-bonus${bonusReady ? ' is-ready' : ''}${state.bonus ? ' is-claimed' : ''}">
      <span class="daily-bonus-text"><small>完成全部委托额外奖励</small><b>${packName} ×1</b></span>
      <button type="button" class="claim daily-claim" data-daily-bonus${bonusReady ? '' : ' disabled'}>${state.bonus ? '已领取' : '领取'}</button>
    </div>
    <p class="daily-foot">每日 0 点刷新</p>
  </div>`;
}

function isDailyDialogOpen(): boolean {
  const dialog = getDialog();
  return dialog.open && dialog.dataset.kind === DIALOG_KIND;
}

function paintDailyDialog(): void {
  const body = document.getElementById('dialogBody');
  if (!body) return;
  body.innerHTML = dailyDialogHtml();
  if (getLang() !== 'zh') trNode(body);
}

export function showDailyQuests(): void {
  openDialog('每日委托', dailyDialogHtml(), null, { kind: DIALOG_KIND });
  const body = document.getElementById('dialogBody');
  if (body && getLang() !== 'zh') trNode(body);
}

function celebrate(btn: HTMLElement, tier: number): void {
  const rect = btn.getBoundingClientRect();
  if (rect.width) floatDots(rect.x + rect.width / 2, rect.y + rect.height / 2, tier, 18, 40);
}

function onClaimQuest(btn: HTMLButtonElement): void {
  const { state, quests } = today();
  const reward = claimQuest(state, quests, Number(btn.dataset.dailyClaim));
  if (!reward) {
    sfx('softDeny', 0, null, { pan: panFromElement(btn) });
    return;
  }
  addChronicles(reward);
  storeSave();
  sfx('claim', 1, null, { pan: panFromElement(btn) });
  celebrate(btn, 1);
  paintDailyDialog();
  renderDailyStrip();
}

function onClaimBonus(btn: HTMLButtonElement): void {
  const { state } = today();
  if (!claimBonus(state)) {
    sfx('softDeny', 0, null, { pan: panFromElement(btn) });
    return;
  }
  save.packs[DAILY_BONUS_PACK] = (save.packs[DAILY_BONUS_PACK] ?? 0) + 1;
  storeSave();
  const tier = packTierOfKey(DAILY_BONUS_PACK);
  sfx('claim', tier, null, { pan: panFromElement(btn) });
  celebrate(btn, tier);
  flyPacksToOpen([{ packKey: DAILY_BONUS_PACK, sourceEl: btn, count: 1, tier }]);
  app.hooks.renderTray();
  paintDailyDialog();
  renderDailyStrip();
}

export function bindDailyQuestEvents(): void {
  document.getElementById('dailyStrip')?.addEventListener('click', () => {
    if (app.opening || app.batchOpening || app.chestBusy || getDialog().open) return;
    sfx('tick');
    showDailyQuests();
  });
  getDialog().addEventListener('click', (event) => {
    if (!isDailyDialogOpen()) return;
    const target = event.target as Element;
    const questBtn = target.closest<HTMLButtonElement>('[data-daily-claim]');
    if (questBtn) {
      onClaimQuest(questBtn);
      return;
    }
    const bonusBtn = target.closest<HTMLButtonElement>('[data-daily-bonus]');
    if (bonusBtn) onClaimBonus(bonusBtn);
  });
  // Roll over to the new day's quests when the tab comes back.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) renderDailyStrip();
  });
  renderDailyStrip();
}
