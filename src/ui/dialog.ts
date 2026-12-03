import type { Person } from '@/types/game';
import { TOTAL, number } from '@/core/rng';
import { exceededPercent, lifespanTier } from '@/core/scoring';
import { badge, lifespanPlacement, scorePlacement } from '@/core/person';
import { ABILITIES, RARITIES } from '@/data/abilities';
import { sfx } from '@/render/audio';
import { app, byId, type DialogOpenOptions } from '@/ui/appContext';

const dialog = byId<HTMLDialogElement>('dialog');
let returnFocus: HTMLElement | null = null;
let dialogBack: (() => void) | null = null;
let dialogLocked = false;
let supportsDisplayTransition: boolean | undefined;

function canTransitionDisplay(): boolean {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit(): boolean {
  return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
}

export async function closeDialogSmooth(): Promise<void> {
  if (!dialog.open || dialog.hasAttribute('data-closing')) return;
  if (!supportsTopLayerExit()) {
    dialog.setAttribute('data-closing', '');
    const anims = dialog.getAnimations?.({ subtree: true }) ?? [];
    if (anims.length > 0) {
      await Promise.race([
        Promise.allSettled(anims.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 260)),
      ]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }
  if (dialog.open) dialog.close();
}

export function getDialog(): HTMLDialogElement {
  return dialog;
}

export function setDialogHeaderExtra(html = ''): void {
  const extraEl = document.getElementById('dialogHeadExtra');
  if (!extraEl) return;
  extraEl.innerHTML = html;
  extraEl.hidden = !html;
}

export function openDialog(
  title: string,
  html: string,
  back: (() => void) | null = null,
  options?: DialogOpenOptions,
): void {
  dialog.removeAttribute('data-closing');
  if (!dialog.open) returnFocus = document.activeElement as HTMLElement | null;
  dialogBack = back;
  dialogLocked = Boolean(options?.locked);
  dialog.setAttribute('closedby', dialogLocked ? 'none' : 'any');
  const closeBtn = document.getElementById('dialogClose') as HTMLButtonElement | null;
  if (closeBtn) {
    closeBtn.hidden = dialogLocked;
    closeBtn.setAttribute('aria-label', back ? '返回上一级' : '关闭');
  }
  const isWide = options?.size === 'wide';
  dialog.classList.toggle('is-wide', isWide);
  dialog.classList.toggle('is-locked', dialogLocked);
  if (options?.kind) dialog.dataset.kind = options.kind;
  else delete dialog.dataset.kind;
  byId('dialogTitle').textContent = title;
  setDialogHeaderExtra(options?.headerExtra ?? '');
  const body = byId('dialogBody');
  body.innerHTML = html;
  body.scrollTop = 0;
  dialog.scrollTop = 0;
  if (!dialog.open) dialog.showModal();
  const focusTarget = options?.focusSelector
    ? body.querySelector<HTMLElement>(options.focusSelector)
    : null;
  (focusTarget ?? byId('dialogTitle')).focus({ preventScroll: true });
}

export function rankPanel(tier: number, value: string, place: string): string {
  const rank = tier ? RARITIES[tier].rank : '';
  return `<div class="rank-panel"><div class="rank-top"><span>全人类排名</span>${badge(tier)}</div><strong>${value}</strong><small>${place}${rank ? ' · ' + rank : ''}</small></div>`;
}

export function placementDetails(
  title: string,
  tier: number,
  value: string,
  placement: { above: number; below: number; tied: number; total: number },
): void {
  const rank = Math.max(1, Math.round(placement.above) + 1);
  const beat = ((placement.below * 100) / placement.total).toFixed(2);
  openDialog(
    title,
    rankPanel(tier, `第 ${number(rank)} 名`, `${number(placement.total)} 人`) +
      `<p><b>${value}</b></p><p>超越了 ${beat}% 的人类。</p>`,
  );
}

export function cardScoreDetails(person: Person): void {
  sfx('nav');
  placementDetails('卡片排名', person.tier, `${person.score} 分`, scorePlacement(person.score));
}

export function lifeDetails(person: Person): void {
  if (person.life === null) {
    sfx('nav');
    openDialog('寿命排名', '<p>暂无排名</p>');
    return;
  }
  sfx('nav');
  const years = Math.floor(person.life / 12);
  const months = person.life % 12;
  const label = years ? `${years}岁${months ? months + '个月' : ''}` : `${months}个月`;
  placementDetails('寿命排名', lifespanTier(person.life), label, lifespanPlacement(person.life));
}

export function rules(): void {
  openDialog(
    '开包说明',
    `<p>每包一张。点击卡包，或向右拖动封口即可撕开。撕到一半松手会回弹。</p><p>相同编号代表同一人，年龄可不同。</p>`,
  );
}

export function attributeDetails(index: number): void {
  if (!app.viewed) return;
  const item = app.viewed.attributes[index];
  sfx('nav');
  openDialog(
    item.name,
    rankPanel(item.tier, `第 ${number(item.rank)} 名`, `${number(TOTAL)} 人`) +
      `<p>超越了 ${exceededPercent(item.rank)}% 的人类。</p>`,
  );
}

export function abilityDetails(i: number, back: (() => void) | null = null): void {
  if (!app.viewed) return;
  const ability = ABILITIES[i];
  const tag = app.viewed.tags.find((entry) => entry.i === i);
  if (!ability || !tag) return;
  sfx('nav');
  openDialog(
    ability.name,
    rankPanel(tag.tier, `第 ${number(tag.rank)} 名`, `${number(TOTAL)} 人`) +
      `${tag.early ? `<p><b>生得太早</b>　${ability.name}要到 ${ability.since} 年前后才出现。</p>` : ''}` +
      `<p>${ability.description}</p>${ability.examples ? `<p><b>可体现于</b>　${ability.examples}</p>` : ''}`,
    back,
  );
}

export function bindDialogEvents(allTagsFn: () => void): void {
  app.hooks.openDialog = openDialog;

  const dismissDialog = () => {
    if (dialogLocked) return;
    if (dialogBack) {
      const back = dialogBack;
      dialogBack = null;
      back();
    } else {
      void closeDialogSmooth();
    }
  };

  document.getElementById('dialogClose')?.addEventListener('click', () => {
    if (dialogLocked) return;
    sfx('tick');
    dismissDialog();
  });

  // Fallback light-dismiss for browsers without native <dialog closedby="any"> (e.g., Safari)
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const isOutside = (event: PointerEvent) => {
      const bounds = dialog.getBoundingClientRect();
      return (
        event.clientX < bounds.left ||
        event.clientX > bounds.right ||
        event.clientY < bounds.top ||
        event.clientY > bounds.bottom
      );
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (event) => {
      pressedOutside = !dialogLocked && event.target === dialog && isOutside(event);
    });
    dialog.addEventListener('pointerup', (event) => {
      if (!dialogLocked && pressedOutside && event.target === dialog && isOutside(event)) {
        dismissDialog();
      }
      pressedOutside = false;
    });
  }

  dialog.addEventListener('click', (event) => {
    const tag = (event.target as Element).closest<HTMLElement>('#dialogBody [data-ability]');
    if (tag) {
      const fromList = !!(event.target as Element).closest('.all-tags');
      abilityDetails(Number(tag.dataset.ability), fromList ? allTagsFn : null);
    }
  });

  dialog.addEventListener('cancel', (event) => {
    if (dialogLocked) {
      event.preventDefault();
      return;
    }
    if (dialogBack) {
      event.preventDefault();
      const back = dialogBack;
      dialogBack = null;
      back();
      return;
    }
    if (!supportsTopLayerExit()) {
      event.preventDefault();
      void closeDialogSmooth();
    }
  });

  dialog.addEventListener('close', () => {
    dialog.returnValue = '';
    dialog.removeAttribute('data-closing');
    dialog.classList.remove('is-wide', 'is-locked');
    dialog.setAttribute('closedby', 'any');
    dialogBack = null;
    dialogLocked = false;
    const closeBtn = document.getElementById('dialogClose') as HTMLButtonElement | null;
    if (closeBtn) {
      closeBtn.hidden = false;
      closeBtn.setAttribute('aria-label', '关闭');
    }
    delete dialog.dataset.kind;
    setDialogHeaderExtra('');
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    document.dispatchEvent(new Event('dialogclosed'));
  });
}
