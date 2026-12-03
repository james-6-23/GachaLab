import { icon } from '@/render/icons';

export type ToyTone = 'gold' | 'sky' | 'coral' | 'mint' | 'cream' | 'grape';

export interface StatPillOptions {
  icon?: string;
  label: string;
  value: string | number;
  tone?: ToyTone;
  compact?: boolean;
}

export interface ProgressMeterOptions {
  tone?: 'gold' | 'mint' | 'sky';
  label?: string;
  showPct?: boolean;
}

export interface EmptyStateOptions {
  icon: string;
  title: string;
  subtitle: string;
  action?: { label: string; attr: string };
}

/**
 * Reusable cartoon sticker stat capsule.
 * Keeps Chinese labels in dedicated text nodes so `i18nDom` translates cleanly.
 */
export function renderStatPill({
  icon: iconName,
  label,
  value,
  tone = 'cream',
  compact = false,
}: StatPillOptions): string {
  const iconHtml = iconName ? `<span class="toy-pill-icon" aria-hidden="true">${icon(iconName)}</span>` : '';
  return `<span class="toy-pill toy-pill--${tone}${compact ? ' is-compact' : ''}">${iconHtml}<span class="toy-pill-label">${label}</span><b class="toy-pill-val">${value}</b></span>`;
}

/**
 * Reusable glossy candy progress bar component.
 */
export function renderProgressMeter(
  value: number,
  max: number,
  { tone = 'gold', label, showPct = true }: ProgressMeterOptions = {},
): string {
  const safeMax = Math.max(1, max);
  const clamped = Math.max(0, Math.min(safeMax, value));
  const pct = Math.round((clamped / safeMax) * 100);
  const visualPct = clamped > 0 ? Math.max(3, pct) : 0;
  const pctLabel = clamped > 0 && pct === 0 ? '<1%' : `${pct}%`;
  const head =
    label || showPct
      ? `<div class="toy-meter-head">${label ? `<span class="toy-meter-label">${label}</span>` : ''}${
          showPct ? `<b class="toy-meter-pct">${pctLabel}</b>` : ''
        }</div>`
      : '';
  return `<div class="toy-meter toy-meter--${tone}">${head}<div class="toy-meter-track" role="progressbar" aria-valuemin="0" aria-valuemax="${safeMax}" aria-valuenow="${clamped}"${
    label ? ` aria-label="${label}"` : ''
  }><i class="toy-meter-fill" style="width:${visualPct}%"></i></div></div>`;
}

/**
 * Illustrated toybox empty-state card (replaces plain dashed text boxes).
 */
export function renderEmptyState({ icon: iconName, title, subtitle, action }: EmptyStateOptions): string {
  const actHtml = action
    ? `<button type="button" class="toy-empty-action" ${action.attr}>${action.label}</button>`
    : '';
  return `<div class="empty toy-empty" role="status"><span class="toy-empty-badge" aria-hidden="true">${icon(iconName)}</span><strong class="toy-empty-title">${title}</strong><span class="toy-empty-sub">${subtitle}</span>${actHtml}</div>`;
}

/**
 * Safe DOM HTML updater that skips no-op writes to avoid redundant MutationObserver churn.
 */
export function setRegionHtml(el: HTMLElement | null, html: string): void {
  if (!el || el.dataset.uiHtml === html) return;
  el.dataset.uiHtml = html;
  el.innerHTML = html;
}
