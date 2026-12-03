import type { Person } from '@/types/game';
import { getLang } from '@/core/i18n';
import { isFastMode } from '@/core/prefs';
import { nameOf, safe } from '@/core/person';
import { renderPixelAvatarSvg } from '@/core/pixelAvatar';
import { save } from '@/core/store';
import { RARITIES } from '@/data/abilities';
import { sfx } from '@/render/audio';
import { VIVID_TIER_COLORS, emit, flash, ring, sizeFx } from '@/render/effects';
import { app, byId, motion } from '@/ui/appContext';
import { renderPerson } from '@/ui/cardView';
import { trNode } from '@/ui/i18nDom';

export interface GiftCeremonyParams {
  person: Person;
  senderName: string;
  senderAvatarKey: string | null;
  message: string;
}

let activeCleanup: (() => void) | null = null;

function cancelActiveCeremony(): void {
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }
}

/**
 * Plays a 3-stage wax-seal unsealing ceremony matched to the claimed card's rarity,
 * then hands off seamlessly into `renderPerson(..., 'gift', true)` with sender attribution.
 */
export function playGiftClaimCeremony(params: GiftCeremonyParams): void {
  cancelActiveCeremony();

  const { person, senderName, senderAvatarKey, message } = params;
  const overlay = document.getElementById('giftCeremony');

  app.giftFromMeta = {
    senderName,
    senderAvatarKey,
    message,
  };

  const revealNow = () => {
    cancelActiveCeremony();
    app.revealQueue = [];
    renderPerson(person, 'gift', true);
  };

  if (!overlay || motion.matches) {
    sfx('giftOpen', person.tier);
    revealNow();
    return;
  }

  const grade = RARITIES[person.tier]?.key ?? 'N';
  const cardDisplayName = nameOf(person, save.nameOverrides);
  const fast = isFastMode();
  const breakAt = fast ? 180 : 380;
  const riseAt = fast ? 380 : 860;
  const finishAt = fast ? 620 : 1280;

  overlay.className = `gift-ceremony tier-${grade} is-entering`;
  document.body.classList.add('gift-ceremony-active');
  overlay.innerHTML = `
    <div class="gc-backdrop" aria-hidden="true"></div>
    <div class="gc-beam" aria-hidden="true"></div>
    <div class="gc-stage">
      <div class="gc-sender-pill">
        <span class="px-avatar-frame px-avatar-frame--xs">${renderPixelAvatarSvg(senderAvatarKey, senderName, { alt: senderName })}</span>
        <span>来自 <b>${safe(senderName)}</b> 的史官赠礼</span>
      </div>

      <div class="gc-envelope-wrap">
        <div class="gc-envelope">
          <div class="gc-env-back"></div>
          <div class="gc-card-peek rarity-frame ${grade}">
            <span class="rarity ${grade}">${grade}</span>
            <strong>${safe(cardDisplayName)}</strong>
          </div>
          <div class="gc-env-flap"></div>
          <div class="gc-env-front"></div>
          <div class="gc-wax-seal" aria-hidden="true">
            <span class="gc-seal-emblem">✦</span>
          </div>
        </div>
      </div>

      ${message ? `<p class="gc-note">「${safe(message)}」</p>` : ''}
      <span class="gc-skip-hint">点击任意位置或按 Space 加速揭晓</span>
    </div>
  `;
  if (getLang() !== 'zh') trNode(overlay);
  overlay.hidden = false;

  const timers: Array<ReturnType<typeof setTimeout>> = [];
  let finished = false;

  const teardown = () => {
    overlay.hidden = true;
    overlay.innerHTML = '';
    overlay.className = 'gift-ceremony';
    overlay.removeEventListener('click', onSkip);
    document.body.classList.remove('gift-ceremony-active');
    activeCleanup = null;
  };

  const finish = (immediate = false) => {
    if (finished) return;
    finished = true;
    for (const t of timers) clearTimeout(t);
    app.revealQueue = [];
    if (immediate) {
      teardown();
      renderPerson(person, 'gift', true);
      return;
    }
    overlay.classList.add('is-exiting');
    renderPerson(person, 'gift', true);
    setTimeout(teardown, 180);
  };

  const onSkip = () => {
    sfx('tick');
    finish(true);
  };
  overlay.addEventListener('click', onSkip);

  activeCleanup = () => {
    finished = true;
    for (const t of timers) clearTimeout(t);
    teardown();
  };

  // Stage 1: sound prelude
  sfx('flip');

  // Stage 2: wax seal shatters + envelope bursts open with rarity FX
  timers.push(
    setTimeout(() => {
      if (finished) return;
      overlay.classList.remove('is-entering');
      overlay.classList.add('is-opening');
      sfx('giftOpen', person.tier);

      sizeFx();
      const cx = window.innerWidth * 0.5;
      const cy = window.innerHeight * 0.48;
      const colors = VIVID_TIER_COLORS[person.tier] ?? VIVID_TIER_COLORS[0];

      ring(cx, cy, colors[0], Math.min(window.innerWidth, window.innerHeight) * (0.28 + person.tier * 0.06), 0.72, 0, 3.2);
      if (person.tier >= 2) {
        ring(cx, cy, colors[1] ?? colors[0], Math.min(window.innerWidth, window.innerHeight) * (0.42 + person.tier * 0.07), 0.9, 0.08, 2.4);
      }

      emit(cx, cy, 34 + person.tier * 18, {
        colors,
        angle: -Math.PI / 2,
        spread: Math.PI * 1.9,
        speed: [110, 420 + person.tier * 70],
        life: [0.55, 1.25],
        size: [2.2, 5.2],
        gravity: 260,
        drag: 1.8,
        confetti: true,
      });

      if (person.tier >= 3) {
        flash.classList.remove('go');
        void flash.offsetWidth;
        flash.classList.add('go');
      }
    }, breakAt),
  );

  // Stage 3: card ascends from envelope
  timers.push(
    setTimeout(() => {
      if (finished) return;
      overlay.classList.add('is-rising');
    }, riseAt),
  );

  // Handoff to native full-card reveal ceremony
  timers.push(
    setTimeout(() => {
      finish();
    }, finishAt),
  );
}

export function renderGiftFromBanner(): void {
  const banner = document.getElementById('giftFromBanner');
  if (!banner) return;
  const meta = app.giftFromMeta;
  if (!meta || app.resultSource !== 'gift') {
    banner.hidden = true;
    banner.innerHTML = '';
    return;
  }
  banner.hidden = false;
  banner.innerHTML = `
    <span class="px-avatar-frame px-avatar-frame--xs">${renderPixelAvatarSvg(meta.senderAvatarKey, meta.senderName, { alt: meta.senderName })}</span>
    <span class="gfb-text"><strong>来自 ${safe(meta.senderName)} 的赠礼</strong>${meta.message ? `<em>「${safe(meta.message)}」</em>` : ''}</span>
  `;
  if (getLang() !== 'zh') trNode(banner);
}

export function clearGiftFromBanner(): void {
  app.giftFromMeta = null;
  const banner = document.getElementById('giftFromBanner');
  if (banner) {
    banner.hidden = true;
    banner.innerHTML = '';
  }
}

// Keep byId referenced cleanly if needed
void byId;
