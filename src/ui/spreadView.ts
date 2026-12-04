import {bestPackMessage} from './packMessage';
import type { Person } from '@/types/game';
import { randomFor, TAU } from '@/core/rng';
import { isFastMode, prefs } from '@/core/prefs';
import { birthplaceMarkup, calendar, nameOf, personKey, safe, serial } from '@/core/person';
import { ABILITIES, RARITIES } from '@/data/abilities';
import { packKind } from '@/data/packs';
import { save } from '@/core/store';
import { icon } from '@/render/icons';
import { cultureSoundIndex, panFromElement, sfx } from '@/render/audio';
import { portrait } from '@/render/pixelPortrait';
import {
  band,
  beat,
  bubble,
  clearTransientFx,
  dimTo,
  emit,
  endCeremony,
  flash,
  frame,
  rays,
  ring,
  ripples,
  urSplash,
  VIVID_TIER_COLORS,
} from '@/render/effects';
import { app, byId, motion, type CardHighlight } from '@/ui/appContext';
import { trNode } from '@/ui/i18nDom';
import { getLang } from '@/core/i18n';
import { counters, mainViewport, show, toggleFavorite, updateFavoriteButton } from '@/ui/views';
import { prepareCardBackArt, renderPerson } from '@/ui/cardView';
import { batchStockLeft } from '@/ui/batchStock';
import { rubbingChip, rubbingFrameClass, scoreBonusChip } from '@/ui/rubbingView';

const resultView = byId('resultView');
const spreadStage = byId('spreadStage');
const spreadTitle = byId('spreadTitle');
const spreadProgress = byId('spreadProgress');
const spreadSummary = byId('spreadSummary');
const spreadGrid = byId('spreadGrid');
const spreadRevealAllBtn = byId<HTMLButtonElement>('spreadRevealAll');
const spreadBatchStopBtn = byId<HTMLButtonElement>('spreadBatchStop');
const spreadSortToggle = byId('spreadSortToggle');
const spreadLevelBanner = byId('spreadLevelBanner');
const spreadActions = byId('spreadActions');
const spreadPrimaryBtn = byId<HTMLButtonElement>('spreadPrimaryBtn');
const spreadBatchBtn = byId<HTMLButtonElement>('spreadBatchBtn');
const spreadBackBtn = byId<HTMLButtonElement>('spreadBackBtn');
const spreadTopBack = byId<HTMLButtonElement>('spreadTopBack');
/** Spreads at least this large get a pinned top-left "back" button (the bottom one scrolls far away). */
const SPREAD_TOP_BACK_MIN = 6;
/** Mobile shows the floating button only after scrolling past the spread header. */
const SPREAD_TOP_BACK_SCROLL = 80;

function updateSpreadTopBack(): void {
  const session = app.spread;
  spreadTopBack.hidden = !(
    session &&
    isSpreadActive() &&
    !app.batchOpening &&
    session.people.length >= SPREAD_TOP_BACK_MIN
  );
}

const SPREAD_UR_MOTES = Array.from({ length: 10 }, (_, i) => {
  const r = randomFor(91 + i, 0x67);
  return `<i class="${r() < 0.35 ? 'star' : ''}" style="--x:${(6 + r() * 88).toFixed(1)}%;--d:${(4.5 + r() * 4.5).toFixed(2)}s;--t:${(-r() * 9).toFixed(2)}s;--s:${(0.55 + r() * 0.75).toFixed(2)};--h:${Math.floor(r() * 360)}deg;--w:${((r() - 0.5) * 18).toFixed(1)}px"></i>`;
}).join('');

function formatShortAge(months: number): string {
  return months >= 12 ? `${Math.floor(months / 12)}岁` : `${months}个月`;
}

export function clearSpreadTimers(): void {
  app.spreadTimers.forEach(clearTimeout);
  app.spreadTimers = [];
}

function scheduleSpread(fn: () => void, ms: number): void {
  app.spreadTimers.push(setTimeout(fn, ms));
}

export function isSpreadActive(): boolean {
  return app.screen === 'result' && resultView.classList.contains('is-spread') && !!app.spread;
}

export function isSpreadRevealing(): boolean {
  return isSpreadActive() && !!app.spread?.revealed.some((done) => !done);
}

export function clearSpread(): void {
  clearSpreadTimers();
  dimTo(0);
  rays.classList.remove('go');
  urSplash.classList.remove('go');
  frame.classList.remove('shake-1', 'shake-2');
  app.spread = null;
  spreadTopBack.hidden = true;
  document.body.classList.remove('spread-scrolled');
  spreadStage.hidden = true;
  spreadLevelBanner.hidden = true;
  spreadLevelBanner.innerHTML = '';
  spreadSortToggle.hidden = true;
  resultView.classList.remove('is-spread', 'is-summary');
  if (document.body.dataset.resultMode === 'spread') {
    delete document.body.dataset.resultMode;
  }
  spreadGrid.replaceChildren();
}

function spreadFlipDelay(tier: number): number {
  if (motion.matches) return 0;
  if (isFastMode()) {
    const high = prefs.keepHighCeremony;
    return [105, 165, 280, high ? 560 : 250, high ? 840 : 340][tier] ?? 120;
  }
  return [320, 480, 760, 1260, 1720][tier] ?? 360;
}

function spreadChargeDuration(tier: number): number {
  if (motion.matches || tier < 2) return 0;
  if (isFastMode()) {
    const high = prefs.keepHighCeremony;
    if (tier === 2) return high ? 95 : 55;
    if (tier === 3) return high ? 220 : 75;
    return high ? 340 : 95;
  }
  if (tier === 2) return 210;
  if (tier === 3) return 480;
  return 760;
}

function triggerChargeSparks(cardEl: HTMLElement, tier: number): void {
  if (motion.matches || document.hidden) return;
  const r = cardEl.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height * 0.48;
  const colors = VIVID_TIER_COLORS[tier];
  ring(cx, cy, colors[0], r.width * (tier >= 4 ? 1.15 : 0.85), 0.55, 0, tier >= 3 ? 3.2 : 2.4);
  emit(cx, cy, tier >= 4 ? 22 : tier === 3 ? 16 : 10, {
    colors,
    spread: TAU,
    speed: [35, 130],
    life: [0.35, 0.7],
    size: [1.8, 3.6],
    gravity: -40,
    drag: 2.0,
    jitter: r.width * 0.65,
  });
}

function showCardTierFlare(cardEl: HTMLElement, tier: number): void {
  if (tier < 1 || motion.matches) return;
  const existing = cardEl.querySelector('.spread-tier-flare');
  if (existing) existing.remove();
  const label = RARITIES[tier].key;
  const flare = document.createElement('span');
  flare.className = `spread-tier-flare ${label}`;
  flare.textContent = tier >= 3 ? `${label}!` : label;
  flare.setAttribute('aria-hidden', 'true');
  cardEl.appendChild(flare);
  scheduleSpread(() => flare.remove(), tier >= 3 ? 1200 : 850);
}

function triggerCardBurst(cardEl: HTMLElement, person: Person, rapid = false): void {
  if (motion.matches || document.hidden) return;
  const r = cardEl.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const tier = person.tier;
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height * 0.42;
  const colors = VIVID_TIER_COLORS[tier];
  const highCeremony = !isFastMode() || prefs.keepHighCeremony;

  if (tier === 0) {
    // Crisp warm tactile burst even for N cards so every flip feels alive on cream tabletop
    emit(cx, cy, rapid ? 6 : 14, {
      colors,
      spread: TAU,
      speed: [45, 160],
      life: [0.35, 0.72],
      size: [1.4, 2.8],
      gravity: 40,
      drag: 2.6,
      jitter: r.width * 0.48,
    });
    if (!rapid) ring(cx, cy, colors[0], r.width * 0.65, 0.52, 0, 1.8);
    if (person.historical) {
      emit(cx, r.top + r.height * 0.24, 12, {
        colors: VIVID_TIER_COLORS[3],
        spread: TAU,
        speed: [35, 135],
        life: [0.5, 1.0],
        size: [1.6, 3.0],
        gravity: -25,
        drag: 2.0,
        jitter: r.width * 0.45,
      });
    }
    return;
  }

  if (tier === 1) {
    // R: electric sapphire ring + vivid blue star burst + corner flare
    showCardTierFlare(cardEl, 1);
    ripples(cx, cy, colors, 2, r.width * 1.05, 0.85, 0.12, 3.0);
    emit(cx, cy, rapid ? 14 : 28, {
      colors,
      spread: TAU,
      speed: [65, 240],
      life: [0.65, 1.3],
      size: [1.8, 3.6],
      gravity: -22,
      drag: 1.8,
      jitter: r.width * 0.58,
    });
    if (!rapid) {
      flash.className = 'flash R';
      void flash.offsetWidth;
      flash.classList.add('go');
    }
    return;
  }

  if (tier === 2) {
    // SR: violet prism burst + rising aurora + confetti + bubbles + stamp flare
    showCardTierFlare(cardEl, 2);
    if (!rapid) {
      flash.className = 'flash SR';
      void flash.offsetWidth;
      flash.classList.add('go');
      band(['#efe4ff', '#a855f7', '#ec4899', '#efe4ff'], { duration: 1.05, thick: 0.42, amp: 16, alpha: 0.48 });
      bubble(cx, r.bottom - 12, 14, { colors, spreadX: r.width * 0.65, size: [3, 8], rise: [60, 160], life: [1.2, 2.0], window: 0.45 });
    }
    ripples(cx, cy, colors, 3, Math.max(r.width * 1.35, 220), 1.1, 0.12, 3.4);
    emit(cx, cy, rapid ? 18 : 38, {
      colors,
      spread: TAU,
      speed: [85, 310],
      life: [0.75, 1.5],
      size: [2.0, 4.2],
      gravity: -28,
      drag: 1.6,
      jitter: r.width * 0.72,
    });
    emit(cx, cy, rapid ? 8 : 16, {
      colors,
      angle: -Math.PI / 2,
      spread: 2.3,
      speed: [110, 320],
      life: [0.85, 1.45],
      size: [2.2, 4.0],
      gravity: 240,
      drag: 1.2,
      jitter: r.width * 0.55,
      confetti: true,
    });
    return;
  }

  if (tier === 3) {
    // SSR: golden thunder flash + aurora wave + shake + confetti fountain + SSR stamp
    showCardTierFlare(cardEl, 3);
    flash.className = 'flash SSR';
    void flash.offsetWidth;
    flash.classList.add('go');
    ripples(cx, cy, colors, 4, Math.max(r.width * 1.8, 300), 1.4, 0.13, 4.0);
    emit(cx, cy, rapid ? 26 : 56, {
      colors,
      spread: TAU,
      speed: [100, 380],
      life: [0.9, 1.8],
      size: [2.2, 4.8],
      gravity: -32,
      drag: 1.5,
      jitter: r.width * 0.9,
    });
    emit(cx, cy, rapid ? 12 : 28, {
      colors,
      angle: -Math.PI / 2,
      spread: 2.6,
      speed: [140, 420],
      life: [1.0, 1.9],
      size: [2.5, 4.5],
      gravity: 260,
      drag: 1.15,
      jitter: r.width * 0.7,
      confetti: true,
    });
    if (!rapid) {
      if (highCeremony) {
        band(['#fff1cc', '#ffd36b', '#f5a623', '#ff7a1a', '#ffd36b', '#fff1cc'], { duration: 1.35, thick: 0.75, amp: 20, alpha: 0.62 });
        urSplash.querySelector('b')!.textContent = 'SSR';
        urSplash.className = 'ur-splash ssr';
        void urSplash.offsetWidth;
        urSplash.classList.add('go');
        scheduleSpread(() => urSplash.classList.remove('go'), 1200);
      }
      bubble(cx, r.bottom, 20, { colors, spreadX: r.width * 0.85, size: [3, 10], rise: [75, 200], life: [1.4, 2.3], window: 0.6 });
      frame.classList.remove('shake-1', 'shake-2');
      void frame.offsetWidth;
      frame.classList.add('shake-1');
      scheduleSpread(() => frame.classList.remove('shake-1'), 380);
    }
    scheduleSpread(() => dimTo(0), 520);
    return;
  }

  // UR: showstopping rainbow eruption + prism aurora + confetti rain + UR splash + heavy shake
  showCardTierFlare(cardEl, 4);
  flash.className = 'flash UR';
  void flash.offsetWidth;
  flash.classList.add('go');
  beat.classList.remove('go');
  void beat.offsetWidth;
  beat.classList.add('go');
  ripples(cx, cy, colors, 5, Math.max(r.width * 2.2, 380), 1.65, 0.13, 4.4);
  emit(cx, cy, rapid ? 36 : 74, {
    colors,
    spread: TAU,
    speed: [110, 440],
    life: [1.0, 2.1],
    size: [2.4, 5.2],
    gravity: -36,
    drag: 1.4,
    jitter: r.width * 1.05,
  });
  emit(cx, cy, rapid ? 18 : 38, {
    colors,
    angle: -Math.PI / 2,
    spread: 2.8,
    speed: [150, 460],
    life: [1.2, 2.2],
    size: [2.8, 5.0],
    gravity: 250,
    drag: 1.05,
    jitter: r.width * 0.85,
    confetti: true,
  });
  if (!rapid) {
    if (highCeremony) {
      band(['#ff2e88', '#ff9500', '#ffd60a', '#10d98e', '#2997ff', '#9b51ff', '#ff2e88'], { duration: 1.6, thick: 0.9, amp: 24, alpha: 0.72 });
      urSplash.querySelector('b')!.textContent = 'UR';
      urSplash.className = 'ur-splash ur';
      void urSplash.offsetWidth;
      urSplash.classList.add('go');
      scheduleSpread(() => urSplash.classList.remove('go'), 1450);
    }
    // Overhead celebratory rainbow confetti shower
    emit(innerWidth / 2, -14, 34, {
      colors,
      angle: Math.PI / 2,
      spread: 1.1,
      speed: [80, 240],
      life: [1.6, 2.8],
      size: [2.8, 5.0],
      gravity: 160,
      drag: 0.9,
      jitter: innerWidth * 0.65,
      confetti: true,
    });
    frame.classList.remove('shake-1', 'shake-2');
    void frame.offsetWidth;
    frame.classList.add('shake-2');
    scheduleSpread(() => frame.classList.remove('shake-2'), 500);
  }
  scheduleSpread(() => {
    dimTo(0);
    rays.classList.remove('go');
  }, 750);
}

function setupSpreadTwinkles(): void {
  spreadGrid.querySelectorAll<HTMLElement>('.twinkles i').forEach((star) => {
    const place = () => {
      star.style.left = (6 + Math.random() * 88).toFixed(1) + '%';
      star.style.top = (4 + Math.random() * 92).toFixed(1) + '%';
      star.style.setProperty('--s', (8 + Math.random() * 10).toFixed(1) + 'px');
      star.style.setProperty('--d', (1.5 + Math.random() * 1.8).toFixed(2) + 's');
    };
    place();
    star.style.setProperty('--delay', (-Math.random() * 2.5).toFixed(2) + 's');
    star.addEventListener('animationiteration', place);
  });
}

let spreadPaintEpoch = 0;

function orderedSpreadIndices(people: Person[], mode: 'rarity' | 'order'): number[] {
  const indices = people.map((_, i) => i);
  if (mode === 'order') return indices;
  return indices.sort((a, b) => {
    const pa = people[a];
    const pb = people[b];
    return (
      pb.tier - pa.tier ||
      Number(!!pb.historical) - Number(!!pa.historical) ||
      pb.score - pa.score ||
      a - b
    );
  });
}

function renderSpreadLevelBanner(): void {
  const session = app.spread;
  const range = session?.levelRange;
  if (!session || !range || range.to <= range.from) {
    spreadLevelBanner.hidden = true;
    spreadLevelBanner.innerHTML = '';
    return;
  }
  const gained = range.to - range.from;
  app.batchLevelBannerSeen = true;
  spreadLevelBanner.innerHTML = `
    <span class="slb-badge" aria-hidden="true">${icon('sparkle')}</span>
    <span class="slb-copy"><strong>升级啦！</strong><span>Lv.${range.from} → Lv.${range.to}</span><em class="slb-chest">+${gained} 宝箱</em></span>
    <button type="button" class="slb-btn" data-level-diff="${range.from}:${range.to}">查看概率变化</button>
  `;
  spreadLevelBanner.hidden = false;
  if (getLang() !== 'zh') trNode(spreadLevelBanner);
}

function paintSpreadCards(instantFaceUp: boolean): void {
  const session = app.spread;
  if (!session) return;
  const epoch = ++spreadPaintEpoch;
  const sortMode = session.summarySort ?? 'order';
  const indices = orderedSpreadIndices(session.people, sortMode);
  const favored = new Set(save.favorites);
  spreadGrid.dataset.count = String(session.people.length);
  spreadGrid.innerHTML = indices
    .map((idx, pos) => {
      const p = session.people[idx];
      const grade = RARITIES[p.tier].key;
      const key = personKey(p);
      const isFav = favored.has(key);
      const favLabel = isFav ? '取消收藏' : '收藏此卡';
      const hl = session.highlights.get(key);
      const badgeMarkup = hl
        ? `<span class="spread-new spread-badge--${hl.kind}">${safe(hl.label)}</span>`
        : '';
      const extraTags = p.tags.length > 2 ? `<span class="spread-tag-more">+${p.tags.length - 2}</span>` : '';
      const topTags =
        p.tags
          .slice(0, 2)
          .map((t) => {
            const tGrade = RARITIES[t.tier].key;
            return `<span class="ability-tag ${tGrade}"><b>${tGrade}</b><span>${ABILITIES[t.i].name}</span></span>`;
          })
          .join('') + extraTags;
      const originLine = birthplaceMarkup(p) + (p.era ? ` · <span>${safe(p.era)}</span>` : '');
      const metaLine = `<span>${calendar(p.year)}</span> · <span>${formatShortAge(p.age)}</span>${p.role ? ` · <span>${safe(p.role)}</span>` : ''}`;
      const famousClass = p.historical ? ' is-famous' : '';
      const isFaceUp = instantFaceUp || session.revealed[idx];
      const flippedClass = isFaceUp ? ' is-flipped is-instant' : '';
      const backA11y = isFaceUp ? ' inert aria-hidden="true" tabindex="-1"' : '';
      const frontA11y = isFaceUp ? '' : ' inert aria-hidden="true"';
      return `<article class="spread-card rarity-frame ${grade} pre-${grade}${famousClass}${rubbingFrameClass(p)}${flippedClass}" data-spread-idx="${idx}" data-tier="${p.tier}" style="--i:${Math.min(pos, 15)}" role="listitem">
        <div class="spread-card-inner">
          <button type="button" class="spread-face spread-back" data-spread-flip="${idx}" aria-label="翻开卡片"${backA11y}>
            <span class="spread-back-glow" aria-hidden="true"></span>
            <span class="spread-back-badge" aria-hidden="true">${idx + 1}</span>
          </button>
          <div class="spread-face spread-front"${frontA11y}>
            ${p.tier === 3 ? `<div class="twinkles" aria-hidden="true">${'<i></i>'.repeat(7)}</div>` : ''}
            ${p.tier === 4 ? `<div class="ur-motes" aria-hidden="true">${SPREAD_UR_MOTES}</div>` : ''}
            <button type="button" class="spread-open" data-spread-inspect="${idx}">
              <span class="spread-thumb">
                <canvas width="336" height="176" aria-hidden="true"></canvas>
                ${rubbingChip(p, 'spread-rubbing')}
                <span class="spread-thumb-meta">${serial(p)}${badgeMarkup}</span>
              </span>
              <span class="spread-body">
                <span class="spread-name-row">
                  <span class="rarity spread-grade ${grade}">${grade}</span>
                  <strong class="spread-name">${safe(nameOf(p, save.nameOverrides))}</strong>
                  <span class="spread-score" title="综合评分"><small>评分</small><b>${p.score}</b>${scoreBonusChip(p)}</span>
                </span>
                <small class="spread-origin">${originLine}</small>
                <small class="spread-meta">${metaLine}</small>
                ${p.wish ? `<span class="spread-wish">「${safe(p.wish)}」</span>` : ''}
                ${topTags ? `<span class="spread-tags">${topTags}</span>` : ''}
              </span>
            </button>
            <button type="button" class="spread-fav favorite" data-spread-fav="${key}" aria-pressed="${isFav}" aria-label="${favLabel}" title="${favLabel}">${icon('heart')}</button>
          </div>
        </div>
      </article>`;
    })
    .join('');

  if (getLang() !== 'zh') trNode(spreadGrid);

  const canvases = Array.from(spreadGrid.querySelectorAll('canvas'));
  const immediate = Math.min(8, canvases.length);
  for (let i = 0; i < immediate; i++) {
    portrait(canvases[i], session.people[indices[i]]);
  }
  if (canvases.length > immediate) {
    (async () => {
      for (let i = immediate; i < canvases.length; i++) {
        if (i % 6 === 0) await new Promise((r) => setTimeout(r, 0));
        if (epoch !== spreadPaintEpoch || !canvases[i].isConnected) return;
        portrait(canvases[i], session.people[indices[i]]);
      }
    })();
  }
  setupSpreadTwinkles();
}

function spreadTitleMarkup(session: NonNullable<typeof app.spread>): string {
  const packName = session.allStock ? '全部库存' : safe(packKind(session.packKey).name);
  const titleLabel = session.isSummary ? `${packName} · 连抽汇总` : packName;
  const left = batchStockLeft(session.packKey);
  const blessingPill = session.blessingNote
    ? `<span class="spread-blessing-pill tier-${session.blessingNote.tier}">✨ ${safe(session.blessingNote.text)}</span>`
    : '';
  return `<span class="spread-pack-name">${titleLabel}</span><span class="spread-pack-count">${session.people.length}张</span>${blessingPill}<span class="spread-pack-left"${!app.batchOpening || left < 1 ? ' hidden' : ''}><span>剩余</span><b>×${left}</b></span>`;
}

function updateSpreadHeader(): void {
  updateSpreadTopBack();
  const session = app.spread;
  if (!session) return;
  const revealedCount = session.revealed.filter(Boolean).length;
  const total = session.people.length;
  const allDone = revealedCount >= total;

  const shownLeft = batchStockLeft(session.packKey);
  spreadProgress.textContent = `${revealedCount} / ${total}`;
  spreadProgress.hidden = allDone;
  spreadRevealAllBtn.hidden = allDone;
  spreadBatchStopBtn.hidden = !app.batchOpening || shownLeft < 1;

  const showSort = allDone && !app.batchOpening && total > 1;
  spreadSortToggle.hidden = !showSort;
  if (showSort) {
    const mode = session.summarySort ?? 'order';
    spreadSortToggle.querySelectorAll<HTMLButtonElement>('[data-spread-sort]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.spreadSort === mode));
    });
  }

  const leftPill = spreadTitle.querySelector<HTMLElement>('.spread-pack-left');
  if (leftPill) {
    leftPill.hidden = !app.batchOpening || shownLeft < 1;
    const num = leftPill.querySelector('b');
    if (num) num.textContent = `×${shownLeft}`;
  }

  if (allDone) {
    const counts = [0, 0, 0, 0, 0];
    for (const p of session.people) counts[p.tier]++;
    const chips = [4, 3, 2, 1, 0]
      .filter((t) => counts[t] > 0)
      .map((t) => `<span class="spread-sum-chip"><span class="rarity ${RARITIES[t].key}">${RARITIES[t].key}</span><b>×${counts[t]}</b></span>`)
      .join('');
    const best = bestPackMessage(session.highlights);
    spreadSummary.innerHTML = chips + (best ? `<strong>${safe(best)}</strong>` : '');
    spreadSummary.hidden = false;
  } else {
    spreadSummary.hidden = true;
    spreadSummary.innerHTML = '';
  }
}

function updateSpreadActions(): void {
  const session = app.spread;
  if (!session) return;
  const allDone = session.revealed.every(Boolean);
  if (!allDone) {
    spreadActions.hidden = true;
    return;
  }
  const sameLeft = save.packs[session.packKey] ?? 0;
  const hasMoreSame = sameLeft > 0;
  spreadActions.hidden = app.batchOpening;

  const hasLargerBatchHistory = !session.isSummary && app.batchHistory.length > session.people.length;
  if (hasLargerBatchHistory) {
    spreadPrimaryBtn.dataset.action = 'summary';
    spreadPrimaryBtn.innerHTML = `<span class="lead">${icon('star')}</span><span>查看本次全部汇总</span><b class="spread-btn-count">${app.batchHistory.length}张</b><span class="arrow">${icon('arrow')}</span>`;
    spreadBatchBtn.hidden = true;
    spreadBackBtn.hidden = false;
  } else if (hasMoreSame) {
    spreadPrimaryBtn.dataset.action = 'next-pack';
    spreadPrimaryBtn.innerHTML = `<span class="lead">${icon('star')}</span><span>再开一包</span><b class="spread-btn-count">×${sameLeft}</b><span class="arrow">${icon('arrow')}</span>`;
    spreadBatchBtn.hidden = sameLeft < 2;
    spreadBatchBtn.innerHTML = `<span class="spread-batch-icon">${icon('bolt')}</span><span>连开全部</span><b>×${sameLeft}</b>`;
    spreadBackBtn.hidden = false;
  } else {
    spreadPrimaryBtn.dataset.action = 'home';
    spreadPrimaryBtn.innerHTML = `<span class="lead">${icon('star')}</span><span>返回开包</span><span class="arrow">${icon('arrow')}</span>`;
    spreadBatchBtn.hidden = true;
    spreadBackBtn.hidden = true;
  }
  if (getLang() !== 'zh') trNode(spreadActions);
}

function finishBatchToSummary(session: NonNullable<typeof app.spread>): void {
  app.hooks.checkTrophies();
  const levelRange =
    app.batchStartLevel !== null && save.level.lv > app.batchStartLevel
      ? { from: app.batchStartLevel, to: save.level.lv }
      : null;
  if (app.batchHistory.length > session.people.length) {
    renderSpread(app.batchHistory, session.packKey, app.batchHighlights, false, {
      isSummary: true,
      levelRange,
    });
    return;
  }
  session.levelRange = levelRange;
  renderSpreadLevelBanner();
  updateSpreadHeader();
  updateSpreadActions();
}

function onSpreadAllRevealed(): void {
  const session = app.spread;
  if (!session) return;
  clearSpreadTimers();
  dimTo(0);
  rays.classList.remove('go');
  updateSpreadHeader();
  updateSpreadActions();
  const best = Math.max(...session.people.map((p) => p.tier));
  if (best >= 2 && !session.isSummary) {
    scheduleSpread(() => {
      if (isSpreadActive()) sfx('spreadFinale', best);
    }, 180);
  }
  if (!app.batchOpening) {
    if (app.batchHistory.length > 0 && !session.isSummary) {
      const wait = motion.matches || app.batchHistory.length <= session.people.length ? 0 : isFastMode() ? 520 : 900;
      if (wait === 0) finishBatchToSummary(session);
      else {
        scheduleSpread(() => {
          if (isSpreadActive() && app.spread === session && !app.batchOpening) {
            finishBatchToSummary(session);
          }
        }, wait);
      }
    } else {
      app.hooks.checkTrophies();
    }
    return;
  }
  const canMore = batchStockLeft(session.packKey) > 0;
  if (canMore) {
    const dwell =
      best >= 3 && prefs.keepHighCeremony
        ? isFastMode()
          ? 900
          : 1800
        : isFastMode()
          ? 460
          : 1200;
    scheduleSpread(() => {
      if (!app.batchOpening || !isSpreadActive()) return;
      app.hooks.openNextFromSpread(true);
    }, dwell);
  } else {
    app.hooks.stopBaseBatch();
    const wait = motion.matches ? 0 : isFastMode() ? 520 : 900;
    if (wait === 0) finishBatchToSummary(session);
    else {
      scheduleSpread(() => {
        if (isSpreadActive() && app.spread === session && !app.batchOpening) {
          finishBatchToSummary(session);
        }
      }, wait);
    }
  }
}

function flipCardIndex(index: number, rapid = false): boolean {
  const session = app.spread;
  if (!session || index < 0 || index >= session.people.length || session.revealed[index]) return false;
  session.revealed[index] = true;
  const cardEl = spreadGrid.querySelector<HTMLElement>(`.spread-card[data-spread-idx="${index}"]`);
  const person = session.people[index];
  if (cardEl) {
    cardEl.classList.remove('is-charging');
    cardEl.classList.add('is-flipped', 'just-flipped', `tier-pop-${person.tier}`);
    const backFace = cardEl.querySelector<HTMLElement>('.spread-back');
    const frontFace = cardEl.querySelector<HTMLElement>('.spread-front');
    if (backFace) {
      backFace.inert = true;
      backFace.setAttribute('aria-hidden', 'true');
      backFace.tabIndex = -1;
    }
    if (frontFace) {
      frontFace.inert = false;
      frontFace.removeAttribute('aria-hidden');
    }
    triggerCardBurst(cardEl, person, rapid);
  }
  if (!rapid) {
    const cardPan = panFromElement(cardEl);
    sfx('spreadFlip', person.tier + index * 10, null, { pan: cardPan });
    if (person.historical) {
      const cultureIdx = cultureSoundIndex(person);
      scheduleSpread(() => {
        if (isSpreadActive()) sfx('eraCue', cultureIdx, null, { pan: cardPan });
      }, 160);
    }
  }
  updateSpreadHeader();
  if (session.revealed.every(Boolean)) {
    onSpreadAllRevealed();
  }
  return true;
}

function scheduleNextAutoFlip(): void {
  const session = app.spread;
  if (!session || !isSpreadActive()) return;
  const nextIndex = session.revealed.findIndex((done) => !done);
  if (nextIndex === -1) {
    onSpreadAllRevealed();
    return;
  }
  const person = session.people[nextIndex];
  const tier = person.tier;
  const chargeMs = spreadChargeDuration(tier);
  const performFlip = () => {
    if (!isSpreadActive() || !app.spread) return;
    flipCardIndex(nextIndex, false);
    if (!app.spread || app.spread.revealed.every(Boolean)) return;
    scheduleSpread(scheduleNextAutoFlip, spreadFlipDelay(tier));
  };

  if (chargeMs > 0) {
    const cardEl = spreadGrid.querySelector<HTMLElement>(`.spread-card[data-spread-idx="${nextIndex}"]`);
    if (cardEl && !session.revealed[nextIndex]) {
      cardEl.classList.add('is-charging');
      sfx('spreadCharge', tier, null, { pan: panFromElement(cardEl) });
      triggerChargeSparks(cardEl, tier);
      if (tier === 3 && (!isFastMode() || prefs.keepHighCeremony)) dimTo(0.42);
      if (tier >= 4 && (!isFastMode() || prefs.keepHighCeremony)) {
        dimTo(0.68);
        rays.classList.remove('go');
        void rays.offsetWidth;
        rays.classList.add('go');
      }
      scheduleSpread(performFlip, chargeMs);
      return;
    }
  }
  performFlip();
}

export function revealAllSpread(userTriggered = false): void {
  const session = app.spread;
  if (!session || !isSpreadActive()) return;
  clearSpreadTimers();
  dimTo(0);
  rays.classList.remove('go');
  spreadGrid.querySelectorAll('.is-charging').forEach((el) => el.classList.remove('is-charging'));
  const remaining: number[] = [];
  session.revealed.forEach((done, i) => {
    if (!done) remaining.push(i);
  });
  if (!remaining.length) return;
  if (userTriggered) app.hooks.noteFastSkip();
  const best = Math.max(...remaining.map((i) => session.people[i].tier));
  const topFamous = remaining
    .map((i) => session.people[i])
    .filter((p) => p.historical)
    .sort((a, b) => b.tier - a.tier)[0];
  sfx('spreadFlip', best);
  if (topFamous) scheduleSpread(() => sfx('eraCue', cultureSoundIndex(topFamous)), 160);
  const stepMs = motion.matches ? 0 : isFastMode() ? 30 : 58;
  remaining.forEach((idx, k) => {
    const flip = () => {
      if (k > 0 && session.people[idx].tier < best) {
        const el = spreadGrid.querySelector<HTMLElement>(`.spread-card[data-spread-idx="${idx}"]`);
        sfx('spreadDeal', idx, null, { pan: panFromElement(el) });
      }
      flipCardIndex(idx, session.people[idx].tier < best || remaining.length > 1);
    };
    if (stepMs === 0) flip();
    else scheduleSpread(flip, k * stepMs);
  });
}

function syncSpreadFavorites(): void {
  const favored = new Set(save.favorites);
  spreadGrid.querySelectorAll<HTMLElement>('[data-spread-fav]').forEach((btn) => {
    const key = btn.dataset.spreadFav!;
    updateFavoriteButton(btn, favored.has(key));
  });
}

export function restoreSpread(): void {
  const session = app.spread;
  if (!session) {
    app.hooks.prepareNext();
    return;
  }
  endCeremony();
  app.resultSource = session.batch || session.isSummary ? 'batch' : 'home';
  document.body.dataset.resultMode = 'spread';
  resultView.classList.add('is-spread');
  resultView.classList.toggle('is-summary', !!session.isSummary);
  spreadStage.hidden = false;
  syncSpreadFavorites();
  renderSpreadLevelBanner();
  updateSpreadHeader();
  updateSpreadActions();
  show('result');
}

export function renderSpread(
  people: Person[],
  packKey: string,
  highlights: Map<string, CardHighlight>,
  batch = false,
  opts?: {
    isSummary?: boolean;
    levelRange?: { from: number; to: number } | null;
    blessingNote?: { tier: number; text: string } | null;
  },
): void {
  clearSpreadTimers();
  endCeremony();
  clearTransientFx();
  prepareCardBackArt();

  const isSummary = !!opts?.isSummary;
  const session = {
    people: people.slice(),
    packKey,
    highlights: new Map(highlights),
    revealed: people.map(() => isSummary),
    batch,
    isSummary,
    summarySort: (isSummary ? 'rarity' : 'order') as 'rarity' | 'order',
    levelRange: opts?.levelRange ?? null,
    allStock: isSummary && app.batchAllStock,
    blessingNote: opts?.blessingNote ?? null,
  };
  app.spread = session;
  app.viewed = people[0] ?? null;
  app.resultSource = batch || isSummary ? 'batch' : 'home';
  app.revealQueue = [];
  app.revealTotal = people.length;

  spreadTitle.innerHTML = spreadTitleMarkup(session);
  if (getLang() !== 'zh') trNode(spreadTitle);

  paintSpreadCards(isSummary);
  renderSpreadLevelBanner();
  spreadTitle.tabIndex = -1;
  requestAnimationFrame(() => {
    if (isSpreadActive()) spreadTitle.focus({ preventScroll: true });
  });

  document.body.dataset.resultMode = 'spread';
  resultView.classList.add('is-spread');
  resultView.classList.toggle('is-summary', isSummary);
  spreadStage.hidden = false;
  updateSpreadHeader();
  updateSpreadActions();
  counters();
  show('result');
  mainViewport.scrollTop = 0;

  if (isSummary) {
    const bestTier = Math.max(...people.map((p) => p.tier));
    if (bestTier >= 2) sfx('spreadFinale', bestTier);
    return;
  }

  // Rhythmic card deal-in swooshes + hidden high-tier shimmer tease
  const fast = isFastMode();
  const dealStep = motion.matches ? 0 : fast ? 26 : 56;
  const bestTier = Math.max(...people.map((p) => p.tier));
  if (dealStep > 0) {
    people.forEach((_, idx) => {
      scheduleSpread(() => {
        if (isSpreadActive()) {
          const el = spreadGrid.querySelector<HTMLElement>(`.spread-card[data-spread-idx="${idx}"]`);
          sfx('spreadDeal', idx, null, { pan: panFromElement(el) });
        }
      }, idx * dealStep);
    });
  }
  const dealStartDelay = motion.matches ? 0 : fast ? 175 : 380 + Math.min(people.length, 5) * 28;
  if (!motion.matches && bestTier >= 2) {
    scheduleSpread(() => {
      if (!isSpreadActive()) return;
      sfx('spreadTease', bestTier);
      people.forEach((p, idx) => {
        if (p.tier >= 2 && app.spread && !app.spread.revealed[idx]) {
          const el = spreadGrid.querySelector<HTMLElement>(`.spread-card[data-spread-idx="${idx}"]`);
          if (el) triggerChargeSparks(el, p.tier);
        }
      });
    }, Math.max(80, dealStartDelay - 140));
  }

  // Start automatic sequential one-by-one reveal after cards settle on screen.
  scheduleSpread(() => {
    if (!isSpreadActive()) return;
    if (motion.matches) revealAllSpread(false);
    else scheduleNextAutoFlip();
  }, dealStartDelay);
}

export function bindSpreadEvents(): void {
  app.hooks.renderSpread = renderSpread;
  app.hooks.restoreSpread = restoreSpread;
  app.hooks.clearSpread = clearSpread;
  app.hooks.isSpreadActive = isSpreadActive;
  app.hooks.isSpreadRevealing = isSpreadRevealing;
  app.hooks.revealAllSpread = () => revealAllSpread(true);
  app.hooks.rerenderSpreadForLang = () => {
    const session = app.spread;
    if (!session || !isSpreadActive()) return;
    spreadTitle.innerHTML = spreadTitleMarkup(session);
    if (getLang() !== 'zh') trNode(spreadTitle);
    paintSpreadCards(true);
    updateSpreadHeader();
    updateSpreadActions();
    renderSpreadLevelBanner();
  };

  let spreadPausedByHidden = false;
  document.addEventListener('visibilitychange', () => {
    if (!isSpreadActive() || !app.spread) return;
    if (document.hidden) {
      if (app.batchOpening || isSpreadRevealing()) {
        clearSpreadTimers();
        spreadPausedByHidden = true;
      }
    } else if (spreadPausedByHidden) {
      spreadPausedByHidden = false;
      if (isSpreadRevealing()) {
        scheduleNextAutoFlip();
      } else if (app.batchOpening) {
        onSpreadAllRevealed();
      }
    }
  });

  spreadRevealAllBtn.addEventListener('click', () => {
    if (!isSpreadRevealing()) return;
    revealAllSpread(true);
  });

  spreadSortToggle.addEventListener('click', (event) => {
    const btn = (event.target as Element).closest<HTMLButtonElement>('[data-spread-sort]');
    const session = app.spread;
    if (!btn || !session || app.batchOpening) return;
    const mode = btn.dataset.spreadSort === 'rarity' ? 'rarity' : 'order';
    if (session.summarySort === mode) return;
    sfx('tick');
    session.summarySort = mode;
    paintSpreadCards(true);
    updateSpreadHeader();
  });

  spreadLevelBanner.addEventListener('click', (event) => {
    const btn = (event.target as Element).closest<HTMLButtonElement>('[data-level-diff]');
    if (!btn) return;
    const [from, to] = btn.dataset.levelDiff!.split(':').map(Number);
    if (Number.isFinite(from) && Number.isFinite(to) && to > from) {
      app.hooks.showLevelDiffDialog(from, to);
    }
  });

  spreadBatchStopBtn.addEventListener('click', () => {
    if (!app.batchOpening) return;
    sfx('tick');
    if (!isSpreadRevealing()) clearSpreadTimers();
    app.hooks.stopBaseBatch();
    const session = app.spread;
    if (session && session.revealed.every(Boolean)) {
      finishBatchToSummary(session);
    } else {
      updateSpreadHeader();
      updateSpreadActions();
    }
  });

  spreadGrid.addEventListener('click', (event) => {
    const target = event.target as Element;
    const favBtn = target.closest<HTMLElement>('[data-spread-fav]');
    if (favBtn) {
      const key = favBtn.dataset.spreadFav!;
      const active = toggleFavorite(key, favBtn);
      updateFavoriteButton(favBtn, active);
      return;
    }
    const flipBtn = target.closest<HTMLElement>('[data-spread-flip]');
    if (flipBtn) {
      const idx = Number(flipBtn.dataset.spreadFlip);
      flipCardIndex(idx, false);
      return;
    }
    const inspectBtn = target.closest<HTMLElement>('[data-spread-inspect]');
    if (inspectBtn && app.spread) {
      const idx = Number(inspectBtn.dataset.spreadInspect);
      if (!app.spread.revealed[idx]) {
        flipCardIndex(idx, false);
        return;
      }
      if (app.batchOpening) {
        clearSpreadTimers();
        app.hooks.stopBaseBatch();
      }
      sfx('flip');
      resultView.classList.remove('is-spread', 'is-summary');
      delete document.body.dataset.resultMode;
      spreadStage.hidden = true;
      renderPerson(app.spread.people[idx], 'spread', false);
    }
  });

  spreadPrimaryBtn.addEventListener('click', () => {
    if (!isSpreadActive()) return;
    if (isSpreadRevealing()) {
      revealAllSpread(true);
      return;
    }
    if (spreadPrimaryBtn.dataset.action === 'summary' && app.spread) {
      sfx('tick');
      finishBatchToSummary(app.spread);
      return;
    }
    if (spreadPrimaryBtn.dataset.action === 'next-pack') {
      sfx('tick');
      app.hooks.openNextFromSpread(false);
    } else {
      sfx('tick');
      app.hooks.prepareNext();
    }
  });

  spreadBatchBtn.addEventListener('click', () => {
    if (!isSpreadActive() || isSpreadRevealing()) return;
    sfx('tick');
    app.hooks.openNextFromSpread(true);
  });

  spreadTopBack.addEventListener('click', () => {
    if (!isSpreadActive()) return;
    sfx('nav');
    if (app.batchOpening) app.hooks.stopBaseBatch();
    app.hooks.prepareNext();
  });

  mainViewport.addEventListener(
    'scroll',
    () => {
      if (!isSpreadActive()) return;
      document.body.classList.toggle('spread-scrolled', mainViewport.scrollTop > SPREAD_TOP_BACK_SCROLL);
    },
    { passive: true },
  );

  spreadBackBtn.addEventListener('click', () => {
    if (!isSpreadActive()) return;
    sfx('nav');
    if (app.batchOpening) app.hooks.stopBaseBatch();
    app.hooks.prepareNext();
  });
}
