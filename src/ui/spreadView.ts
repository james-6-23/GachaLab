import type { Person } from '@/types/game';
import { randomFor, TAU } from '@/core/rng';
import { isFastMode, prefs } from '@/core/prefs';
import { birthplaceMarkup, calendar, nameOf, personKey, safe, serial } from '@/core/person';
import { ABILITIES, RARITIES } from '@/data/abilities';
import { packKind } from '@/data/packs';
import { save } from '@/core/store';
import { icon } from '@/render/icons';
import { sfx } from '@/render/audio';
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
import { app, byId, motion } from '@/ui/appContext';
import { trNode } from '@/ui/i18nDom';
import { getLang } from '@/core/i18n';
import { counters, mainViewport, show, toggleFavorite, updateFavoriteButton } from '@/ui/views';
import { prepareCardBackArt, renderPerson } from '@/ui/cardView';

const resultView = byId('resultView');
const spreadStage = byId('spreadStage');
const spreadTitle = byId('spreadTitle');
const spreadProgress = byId('spreadProgress');
const spreadSummary = byId('spreadSummary');
const spreadGrid = byId('spreadGrid');
const spreadRevealAllBtn = byId<HTMLButtonElement>('spreadRevealAll');
const spreadBatchStopBtn = byId<HTMLButtonElement>('spreadBatchStop');
const spreadActions = byId('spreadActions');
const spreadPrimaryBtn = byId<HTMLButtonElement>('spreadPrimaryBtn');
const spreadBatchBtn = byId<HTMLButtonElement>('spreadBatchBtn');
const spreadBackBtn = byId<HTMLButtonElement>('spreadBackBtn');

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
  spreadStage.hidden = true;
  resultView.classList.remove('is-spread');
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

function updateSpreadHeader(): void {
  const session = app.spread;
  if (!session) return;
  const revealedCount = session.revealed.filter(Boolean).length;
  const total = session.people.length;
  const allDone = revealedCount >= total;

  const sameLeft = save.packs[session.packKey] ?? 0;
  spreadProgress.textContent = `${revealedCount} / ${total}`;
  spreadProgress.hidden = allDone;
  spreadRevealAllBtn.hidden = allDone;
  spreadBatchStopBtn.hidden = !app.batchOpening || sameLeft < 1;

  const leftPill = spreadTitle.querySelector<HTMLElement>('.spread-pack-left');
  if (leftPill) {
    leftPill.hidden = !app.batchOpening || sameLeft < 1;
    const num = leftPill.querySelector('b');
    if (num) num.textContent = `×${sameLeft}`;
  }

  if (allDone) {
    const counts = [0, 0, 0, 0, 0];
    for (const p of session.people) counts[p.tier]++;
    const chips = [4, 3, 2, 1, 0]
      .filter((t) => counts[t] > 0)
      .map((t) => `<span class="spread-sum-chip"><span class="rarity ${RARITIES[t].key}">${RARITIES[t].key}</span><b>×${counts[t]}</b></span>`)
      .join('');
    spreadSummary.innerHTML = chips;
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

  if (hasMoreSame) {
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

function onSpreadAllRevealed(): void {
  const session = app.spread;
  if (!session) return;
  clearSpreadTimers();
  dimTo(0);
  rays.classList.remove('go');
  updateSpreadHeader();
  updateSpreadActions();
  const best = Math.max(...session.people.map((p) => p.tier));
  if (best >= 2) {
    scheduleSpread(() => {
      if (isSpreadActive()) sfx('spreadFinale', best);
    }, 180);
  }
  if (!app.batchOpening) {
    app.hooks.checkTrophies();
    return;
  }
  const sameLeft = save.packs[session.packKey] ?? 0;
  if (sameLeft > 0) {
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
    updateSpreadHeader();
    updateSpreadActions();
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
    triggerCardBurst(cardEl, person, rapid);
  }
  if (!rapid) {
    sfx('spreadFlip', person.tier + index * 10);
    if (person.historical) {
      scheduleSpread(() => {
        if (isSpreadActive()) sfx('famousCue');
      }, 145);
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
      sfx('spreadCharge', tier);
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

export function revealAllSpread(): void {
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
  const best = Math.max(...remaining.map((i) => session.people[i].tier));
  const hasFamous = remaining.some((i) => !!session.people[i].historical);
  sfx('spreadFlip', best);
  if (hasFamous) scheduleSpread(() => sfx('famousCue'), 150);
  const stepMs = motion.matches ? 0 : isFastMode() ? 30 : 58;
  remaining.forEach((idx, k) => {
    const flip = () => {
      if (k > 0 && session.people[idx].tier < best) {
        sfx('spreadDeal', idx);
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
  app.resultSource = session.batch ? 'batch' : 'home';
  document.body.dataset.resultMode = 'spread';
  resultView.classList.add('is-spread');
  spreadStage.hidden = false;
  syncSpreadFavorites();
  updateSpreadHeader();
  updateSpreadActions();
  show('result');
}

export function renderSpread(
  people: Person[],
  packKey: string,
  newKeys: Set<string>,
  batch = false,
): void {
  clearSpreadTimers();
  endCeremony();
  clearTransientFx();
  prepareCardBackArt();

  const session = {
    people: people.slice(),
    packKey,
    newKeys,
    revealed: people.map(() => false),
    batch,
  };
  app.spread = session;
  app.viewed = people[0] ?? null;
  app.resultSource = batch ? 'batch' : 'home';
  app.revealQueue = [];
  app.revealTotal = people.length;

  const kind = packKind(packKey);
  const totalCards = people.length;
  const sameLeft = save.packs[packKey] ?? 0;
  spreadTitle.innerHTML = `<span class="spread-pack-name">${safe(kind.name)}</span><span class="spread-pack-count">${totalCards}张</span><span class="spread-pack-left"${!app.batchOpening || sameLeft < 1 ? ' hidden' : ''}><span>剩余</span><b>×${sameLeft}</b></span>`;
  spreadGrid.dataset.count = String(people.length);

  const favored = new Set(save.favorites);
  spreadGrid.innerHTML = people
    .map((p, i) => {
      const grade = RARITIES[p.tier].key;
      const key = personKey(p);
      const isFav = favored.has(key);
      const favLabel = isFav ? '取消收藏' : '收藏档案';
      const isNew = newKeys.has(key);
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
      return `<article class="spread-card rarity-frame ${grade} pre-${grade}${famousClass}" data-spread-idx="${i}" data-tier="${p.tier}" style="--i:${i}" role="listitem">
        <div class="spread-card-inner">
          <button type="button" class="spread-face spread-back" data-spread-flip="${i}" aria-label="翻开卡片">
            <span class="spread-back-glow" aria-hidden="true"></span>
            <span class="spread-back-badge" aria-hidden="true">${i + 1}</span>
          </button>
          <div class="spread-face spread-front">
            ${p.tier === 3 ? `<div class="twinkles" aria-hidden="true">${'<i></i>'.repeat(7)}</div>` : ''}
            ${p.tier === 4 ? `<div class="ur-motes" aria-hidden="true">${SPREAD_UR_MOTES}</div>` : ''}
            <button type="button" class="spread-open" data-spread-inspect="${i}">
              <span class="spread-thumb">
                <canvas width="336" height="176" aria-hidden="true"></canvas>
                <span class="spread-thumb-meta">${serial(p)}${isNew ? '<span class="spread-new">NEW</span>' : ''}</span>
              </span>
              <span class="spread-body">
                <span class="spread-name-row">
                  <span class="rarity spread-grade ${grade}">${grade}</span>
                  <strong class="spread-name">${safe(nameOf(p, save.nameOverrides))}</strong>
                  <b class="spread-score">${p.score}</b>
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

  if (getLang() !== 'zh') trNode(spreadStage);

  const canvases = Array.from(spreadGrid.querySelectorAll('canvas'));
  for (let i = 0; i < canvases.length; i++) {
    portrait(canvases[i], people[i]);
  }
  setupSpreadTwinkles();

  document.body.dataset.resultMode = 'spread';
  resultView.classList.add('is-spread');
  spreadStage.hidden = false;
  updateSpreadHeader();
  updateSpreadActions();
  counters();
  show('result');
  mainViewport.scrollTop = 0;

  // Rhythmic card deal-in swooshes + hidden high-tier shimmer tease
  const fast = isFastMode();
  const dealStep = motion.matches ? 0 : fast ? 26 : 56;
  const bestTier = Math.max(...people.map((p) => p.tier));
  if (dealStep > 0) {
    people.forEach((_, idx) => {
      scheduleSpread(() => {
        if (isSpreadActive()) sfx('spreadDeal', idx);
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
    if (motion.matches) revealAllSpread();
    else scheduleNextAutoFlip();
  }, dealStartDelay);
}

export function bindSpreadEvents(): void {
  app.hooks.renderSpread = renderSpread;
  app.hooks.restoreSpread = restoreSpread;
  app.hooks.clearSpread = clearSpread;
  app.hooks.isSpreadActive = isSpreadActive;
  app.hooks.isSpreadRevealing = isSpreadRevealing;
  app.hooks.revealAllSpread = revealAllSpread;

  spreadRevealAllBtn.addEventListener('click', () => {
    if (!isSpreadRevealing()) return;
    revealAllSpread();
  });

  spreadBatchStopBtn.addEventListener('click', () => {
    if (!app.batchOpening) return;
    sfx('tick');
    if (!isSpreadRevealing()) clearSpreadTimers();
    app.hooks.stopBaseBatch();
    updateSpreadHeader();
    updateSpreadActions();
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
      resultView.classList.remove('is-spread');
      delete document.body.dataset.resultMode;
      spreadStage.hidden = true;
      renderPerson(app.spread.people[idx], 'spread', false);
    }
  });

  spreadPrimaryBtn.addEventListener('click', () => {
    if (!isSpreadActive()) return;
    if (isSpreadRevealing()) {
      revealAllSpread();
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

  spreadBackBtn.addEventListener('click', () => {
    if (!isSpreadActive()) return;
    sfx('nav');
    if (app.batchOpening) app.hooks.stopBaseBatch();
    app.hooks.prepareNext();
  });
}
