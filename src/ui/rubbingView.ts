import type { Person } from '@/types/game';
import { getLang } from '@/core/i18n';
import { nameOf, safe } from '@/core/person';
import {
  RUBBING_GILD_STARS,
  RUBBING_MAX_STARS,
  RUBBING_STAR_REWARDS,
  RUBBING_STAR_STEPS,
  nextStarNeed,
  rubbingCountOf,
  rubbingStars,
  starString,
} from '@/core/rubbings';
import { save } from '@/core/store';
import { openDialog } from '@/ui/dialog';
import { trNode } from '@/ui/i18nDom';

export function figureStars(p: Pick<Person, 'id' | 'historical'>): number {
  return p.historical ? rubbingStars(rubbingCountOf(save.rubbings, p.id)) : 0;
}

/** Extra frame classes for a historical card: gilded from ★3, prismatic at ★5. */
export function rubbingFrameClass(p: Pick<Person, 'id' | 'historical'>): string {
  const stars = figureStars(p);
  if (stars >= RUBBING_MAX_STARS) return ' rubbing-gild rubbing-max';
  return stars >= RUBBING_GILD_STARS ? ' rubbing-gild' : '';
}

/** Card-detail star button (shown for every historical figure, even at ★0). */
export function cardRubbingButton(p: Person): string {
  if (!p.historical) return '';
  const stars = figureStars(p);
  return `<button type="button" class="portrait-rubbing stars-${stars}" data-rubbing-info aria-label="拓片 ★${stars}，查看升星进度">${starString(stars)}</button>`;
}

/** Compact star chip for spread cards and atlas tiles; empty below ★1. */
export function rubbingChip(p: Pick<Person, 'id' | 'historical'>, className: string): string {
  const stars = figureStars(p);
  return stars > 0 ? `<span class="${className} stars-${stars}" aria-label="拓片 ★${stars}">★${stars}</span>` : '';
}

export function showRubbingInfo(p: Person): void {
  if (!p.historical) return;
  const count = rubbingCountOf(save.rubbings, p.id);
  const stars = rubbingStars(count);
  const need = nextStarNeed(count);
  const status = need === null ? '拓片已满星' : `再得 ${need - count} 张升至 ★${stars + 1}`;
  const rows = RUBBING_STAR_STEPS.map(
    (step, i) => `<li class="${stars > i ? 'is-reached' : ''}">
      <span class="rubbing-step-stars">★${i + 1}</span>
      <span>累计 ${step} 张拓片</span>
      <b>史料 +${RUBBING_STAR_REWARDS[i]}</b>
    </li>`,
  ).join('');
  openDialog(
    '拓片升星',
    `<div class="rubbing-dialog">
      <div class="rubbing-head">
        <strong>${safe(nameOf(p, save.nameOverrides))}</strong>
        <span class="rubbing-big-stars stars-${stars}">${starString(stars)}</span>
        <small>已集拓片 ${count} 张 · ${status}</small>
      </div>
      <ul class="rubbing-steps">${rows}</ul>
      <p class="rubbing-note">再次抽到已收录的历史名人即得 1 张拓片；★3 起卡面镶金，★5 呈现流光边框。</p>
    </div>`,
  );
  const body = document.getElementById('dialogBody');
  if (body && getLang() !== 'zh') trNode(body);
}
