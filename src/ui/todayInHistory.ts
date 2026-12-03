import { getLang } from '@/core/i18n';
import { calendar, safe } from '@/core/person';
import { save } from '@/core/store';
import {
  BIRTHDAY_CHRONICLE_BONUS,
  calendarDay,
  todaysBirthdayFigures,
  type BirthdayFigure,
} from '@/core/todayInHistory';
import { sfx } from '@/render/audio';
import { icon } from '@/render/icons';
import { app } from '@/ui/appContext';
import { getDialog, openDialog } from '@/ui/dialog';
import { trNode } from '@/ui/i18nDom';

function ownedHistoricalIds(): Set<number> {
  const ids = new Set<number>();
  for (const key of save.keys) ids.add(Number(key.split(':')[0]));
  return ids;
}

/** Home pill: hidden on the few days with no recorded birthdays. */
export function renderTodayStrip(): void {
  const strip = document.getElementById('todayStrip') as HTMLButtonElement | null;
  if (!strip) return;
  const figures = todaysBirthdayFigures();
  strip.hidden = figures.length === 0;
  if (!figures.length) return;
  const owned = ownedHistoricalIds();
  const missing = figures.filter((f) => !owned.has(f.id)).length;
  const sig = `${calendarDay().month}-${calendarDay().day}|${figures.length}|${missing}|${getLang()}`;
  if (strip.dataset.sig === sig) return;
  strip.dataset.sig = sig;
  strip.classList.toggle('is-complete', missing === 0);
  strip.setAttribute('aria-label', '历史上的今天');
  strip.innerHTML = `<span class="today-strip-icon">${icon('calendar')}</span><span>今日寿星</span><b>${figures.length - missing}/${figures.length}</b>`;
  if (getLang() !== 'zh') trNode(strip);
}

function figureRow(f: BirthdayFigure, owned: boolean): string {
  const name = getLang().startsWith('zh') ? f.name : f.originalName;
  const life = f.deathYear === null ? calendar(f.birthYear) : `${calendar(f.birthYear)} – ${calendar(f.deathYear)}`;
  return `<li class="bday-item${owned ? ' is-owned' : ''}">
    <span class="bday-main">
      <strong>${safe(name)}</strong>
      <small>${safe(f.place)} · ${safe(f.title)}</small>
      <em>${life}</em>
    </span>
    <span class="bday-state">${owned ? '已收录' : '未收录'}</span>
  </li>`;
}

export function showTodayInHistory(): void {
  const figures = todaysBirthdayFigures();
  if (!figures.length) return;
  const { month, day } = calendarDay();
  const owned = ownedHistoricalIds();
  const missing = figures.some((f) => !owned.has(f.id));
  openDialog(
    '历史上的今天',
    `<div class="bday-dialog">
      <p class="bday-lead">${month}月${day}日 · ${figures.length} 位历史名人诞辰</p>
      <ul class="bday-list">${figures.map((f) => figureRow(f, owned.has(f.id))).join('')}</ul>
      <ul class="bday-perks">
        <li>名人类卡包中，今日寿星出现率提升</li>
        <li>收录今日寿星可额外获得 +${BIRTHDAY_CHRONICLE_BONUS} 史料</li>
      </ul>
      ${missing ? '<button type="button" class="claim bday-go" data-bday-workshop>去工坊兑换名人包</button>' : ''}
    </div>`,
  );
  const body = document.getElementById('dialogBody');
  if (body && getLang() !== 'zh') trNode(body);
}

export function bindTodayInHistoryEvents(): void {
  document.getElementById('todayStrip')?.addEventListener('click', () => {
    if (app.opening || app.batchOpening || app.chestBusy || getDialog().open) return;
    sfx('tick');
    showTodayInHistory();
  });
  getDialog().addEventListener('click', (event) => {
    if (!(event.target as Element).closest('[data-bday-workshop]')) return;
    getDialog().close();
    app.hooks.showWorkshop();
  });
  // Roll over to the new day's figures when the tab comes back.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) renderTodayStrip();
  });
  renderTodayStrip();
}
