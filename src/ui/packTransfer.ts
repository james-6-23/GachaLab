import { clamp } from '@/core/rng';
import { isFastMode } from '@/core/prefs';
import { save } from '@/core/store';
import { packKind } from '@/data/packs';
import { VIVID_TIER_COLORS, emit, ring } from '@/render/effects';
import { packThumb } from '@/render/pack3d';
import { panFromElement, sfx } from '@/render/audio';
import { app, byId, mobileRender, motion } from '@/ui/appContext';

export interface PackFlightItem {
  packKey: string;
  sourceEl: Element | null;
  count?: number;
  tier?: number;
  delayMs?: number;
}

interface ResolvedFlightSpec {
  packKey: string;
  tier: number;
  startX: number;
  startY: number;
  width: number;
  height: number;
  artCanvas: HTMLCanvasElement | null;
  delayMs: number;
  landDelta: number;
  comboIdx: number;
  isLastInBurst: boolean;
}

const CATCH_GLOW_COLORS = ['#4fb4ff', '#4b86ff', '#b275ff', '#ffcb3d', '#ff64b4'] as const;
const MAX_FLYERS_PER_BURST = 12;

let inFlightPacks = 0;
let comboCounter = 0;
let comboResetTimer: ReturnType<typeof setTimeout> | null = null;
const activeTimers = new Set<ReturnType<typeof setTimeout>>();
const activeRafs = new Set<number>();
const activeNodes = new Set<HTMLElement>();

export function packVisualTier(packKey: string): number {
  if (packKey === 'famous:1') return 3;
  const kind = packKind(packKey);
  if (kind.famous) return 3;
  const id = packKey.split(':')[0];
  if (id === 'past' || id === 'namesake' || id === 'ancient' || id === 'future') return 2;
  if (id === 'base') return 0;
  const cards = Number(packKey.split(':')[1] ?? 1);
  return cards >= 3 ? 1 : 0;
}

export function totalOwnedPacks(): number {
  let sum = 0;
  for (const key of Object.keys(save.packs)) {
    const n = save.packs[key] ?? 0;
    if (n > 0) sum += n;
  }
  return sum;
}

export function updateOpenStockBadge(bump = false): void {
  const homeBtn = document.getElementById('homeButton');
  if (!homeBtn) return;
  const iconWrap = homeBtn.querySelector<HTMLElement>('.entry-icon');
  if (!iconWrap) return;
  let badge = iconWrap.querySelector<HTMLElement>('.entry-badge--stock');
  if (!badge) {
    badge = document.createElement('i');
    badge.className = 'entry-badge entry-badge--stock';
    badge.setAttribute('aria-hidden', 'true');
    iconWrap.appendChild(badge);
  }
  const chestPending = Object.values(app.chestIncoming).reduce((acc, v) => acc + Math.max(0, v), 0);
  const shown = Math.max(0, totalOwnedPacks() - inFlightPacks - chestPending);
  badge.hidden = shown <= 0;
  if (shown > 0) {
    const nextText = shown > 99 ? '99+' : String(shown);
    if (badge.textContent !== nextText) badge.textContent = nextText;
    if (bump) {
      badge.classList.remove('is-bumping');
      void badge.offsetWidth;
      badge.classList.add('is-bumping');
    }
  }
}

export function settlePackTransfers(): void {
  for (const t of activeTimers) clearTimeout(t);
  activeTimers.clear();
  for (const raf of activeRafs) cancelAnimationFrame(raf);
  activeRafs.clear();
  for (const node of activeNodes) node.remove();
  activeNodes.clear();
  inFlightPacks = 0;
  updateOpenStockBadge(false);
}

function findSourcePackNode(sourceEl: Element | null): { box: DOMRect | null; canvas: HTMLCanvasElement | null } {
  if (!sourceEl) return { box: null, canvas: null };
  const container =
    sourceEl.closest('.offer, .ws-card, .pick3-card') ??
    (sourceEl.matches('.offer, .ws-card, .pick3-card') ? sourceEl : null);
  const canvas =
    container?.querySelector<HTMLCanvasElement>('canvas[data-mini]') ??
    (sourceEl instanceof HTMLCanvasElement ? sourceEl : null);
  const packEl = container?.querySelector('.offer-pack, .ws-pack') ?? canvas ?? sourceEl;
  const rect = packEl.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    return { box: rect, canvas };
  }
  const fallback = sourceEl.getBoundingClientRect();
  return { box: fallback.width > 0 ? fallback : null, canvas };
}

function snapshotMiniCanvas(sourceCanvas: HTMLCanvasElement | null): HTMLCanvasElement | null {
  if (!sourceCanvas || sourceCanvas.width <= 4 || sourceCanvas.height <= 4) return null;
  try {
    const out = document.createElement('canvas');
    const w = Math.min(sourceCanvas.width, 180);
    const h = Math.round((sourceCanvas.height / sourceCanvas.width) * w);
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(sourceCanvas, 0, 0, w, h);
    // Verify the mini WebGL canvas actually rendered pixels before reusing it.
    const probe = ctx.getImageData(w >> 1, h >> 1, 1, 1).data;
    if (probe[3] < 16) return null;
    out.className = 'pack-flyer-art';
    return out;
  } catch {
    return null;
  }
}

function getOpenTargetCenter(): { x: number; y: number; btn: HTMLElement | null } {
  const btn = document.getElementById('homeButton');
  if (!btn) return { x: 48, y: 120, btn: null };
  const iconEl = btn.querySelector<HTMLElement>('.entry-icon') ?? btn;
  const r = iconEl.getBoundingClientRect();
  if (r.width > 0 && r.height > 0) {
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, btn };
  }
  const br = btn.getBoundingClientRect();
  return { x: br.x + br.width / 2, y: br.y + br.height / 2, btn };
}

function bumpComboIndex(): number {
  const idx = comboCounter++;
  if (comboResetTimer) clearTimeout(comboResetTimer);
  comboResetTimer = setTimeout(() => {
    comboCounter = 0;
    comboResetTimer = null;
  }, 1150);
  return idx;
}

function spawnLandingPlus(tx: number, ty: number, delta: number, tier: number, jitterIndex: number): void {
  const plus = document.createElement('span');
  plus.className = `pack-fly-plus pack-fly-plus--t${clamp(tier, 0, 3)}`;
  plus.setAttribute('aria-hidden', 'true');
  plus.textContent = `+${delta}`;
  const isDesktop = innerWidth >= 960;
  const spreadX = ((jitterIndex % 5) - 2) * 7;
  const startX = isDesktop ? tx + 26 + spreadX : tx + spreadX;
  const startY = isDesktop ? ty - 14 : ty - 26;
  plus.style.left = `${Math.round(startX)}px`;
  plus.style.top = `${Math.round(startY)}px`;
  document.body.appendChild(plus);
  activeNodes.add(plus);
  const cleanup = () => {
    activeNodes.delete(plus);
    plus.remove();
  };
  plus.addEventListener('animationend', cleanup, { once: true });
  const guard = setTimeout(() => {
    activeTimers.delete(guard);
    cleanup();
  }, 950);
  activeTimers.add(guard);
}

function triggerOpenCatchFeedback(tier: number, landDelta: number, comboIdx: number, isFinalBurst: boolean): void {
  inFlightPacks = Math.max(0, inFlightPacks - landDelta);
  updateOpenStockBadge(true);

  const { x: tx, y: ty, btn } = getOpenTargetCenter();
  const safeTier = clamp(tier, 0, 3);
  const glowColor = CATCH_GLOW_COLORS[safeTier] ?? CATCH_GLOW_COLORS[0];

  if (btn) {
    btn.style.setProperty('--catch-glow', glowColor);
    btn.classList.remove('is-catching');
    void btn.offsetWidth;
    btn.classList.add('is-catching');
  }

  spawnLandingPlus(tx, ty, landDelta, safeTier, comboIdx);

  if (!motion.matches && !document.hidden) {
    ring(tx, ty, glowColor, safeTier >= 3 ? 44 : 32, 0.46, 0, safeTier >= 3 ? 2.6 : 2.1);
    emit(tx, ty, safeTier >= 3 ? 11 : 7, {
      colors: VIVID_TIER_COLORS[safeTier] ?? VIVID_TIER_COLORS[0],
      angle: -Math.PI / 2,
      spread: Math.PI * 2,
      speed: [42, safeTier >= 3 ? 150 : 112],
      life: [0.26, 0.48],
      size: [1.5, safeTier >= 3 ? 3.2 : 2.6],
      gravity: 55,
      drag: 3.4,
    });
  }

  sfx('packCatch', comboIdx, null, {
    pan: panFromElement(btn),
    intensity: isFinalBurst ? Math.max(safeTier, 2) + 4 : safeTier,
  });
}

function launchSingleFlyer(spec: ResolvedFlightSpec): void {
  const { x: initialTx, y: initialTy } = getOpenTargetCenter();
  const flyer = document.createElement('div');
  flyer.className = `pack-flyer pack-flyer--t${clamp(spec.tier, 0, 3)}`;
  flyer.setAttribute('aria-hidden', 'true');
  flyer.style.width = `${Math.round(spec.width)}px`;
  flyer.style.height = `${Math.round(spec.height)}px`;

  if (spec.artCanvas) {
    flyer.appendChild(spec.artCanvas);
  } else {
    const img = document.createElement('img');
    img.className = 'pack-flyer-art';
    img.alt = '';
    img.src = packThumb(spec.packKey);
    flyer.appendChild(img);
  }

  document.body.appendChild(flyer);
  activeNodes.add(flyer);

  const fast = isFastMode();
  const dist = Math.hypot(initialTx - spec.startX, initialTy - spec.startY);
  const duration = fast
    ? clamp(310 + dist * 0.1, 330, 440)
    : clamp(470 + dist * 0.14, 520, 680);

  const lift = clamp(dist * 0.24, 68, 178);
  const fanSpread = ((spec.comboIdx % 5) - 2) * 18;
  const windUpSign = initialTx < spec.startX ? 1 : -1;
  const popHeight = fast ? 14 : 20;
  const trailColors = VIVID_TIER_COLORS[clamp(spec.tier, 0, 3)] ?? VIVID_TIER_COLORS[0];
  const trailInterval = mobileRender ? 36 : 24;

  const startTime = performance.now();
  let lastTrailAt = startTime;
  const halfW = spec.width / 2;
  const halfH = spec.height / 2;

  const tick = (now: number) => {
    activeRafs.delete(rafId);
    if (!activeNodes.has(flyer)) return;
    if (document.hidden || app.screen === 'home') {
      activeNodes.delete(flyer);
      flyer.remove();
      inFlightPacks = Math.max(0, inFlightPacks - spec.landDelta);
      updateOpenStockBadge(false);
      return;
    }

    const u = Math.min(1, (now - startTime) / duration);
    const { x: tx, y: ty } = getOpenTargetCenter();

    let x: number;
    let y: number;
    let scale: number;
    let rot: number;
    let opacity = 1;

    const split = 0.17;
    if (u < split) {
      // Phase 1: anticipation pop-up & slight wind-up tilt
      const p = u / split;
      const easeOut = 1 - Math.pow(1 - p, 2.2);
      x = spec.startX + (tx - spec.startX) * 0.02 * easeOut;
      y = spec.startY - popHeight * easeOut;
      scale = 0.94 + 0.2 * easeOut;
      rot = windUpSign * 9 * easeOut;
    } else {
      // Phase 2: smooth quadratic Bézier parabola into Open icon
      const s = (u - split) / (1 - split);
      const smooth = s * s * (3 - 2 * s);
      const accel = s * s;
      const e = 0.52 * smooth + 0.48 * accel;
      const ax0 = spec.startX + (tx - spec.startX) * 0.02;
      const ay0 = spec.startY - popHeight;
      const cx = (ax0 + tx) * 0.5 + fanSpread * 0.55;
      const cy = clamp(Math.min(ay0, ty) - lift * 0.55 + fanSpread * 0.65, 22, innerHeight - 24);
      const mt = 1 - e;
      x = mt * mt * ax0 + 2 * mt * e * cx + e * e * tx;
      y = mt * mt * ay0 + 2 * mt * e * cy + e * e * ty;
      scale = 1.14 - 0.78 * Math.pow(e, 0.9);
      rot = windUpSign * (9 - 30 * e);
      if (e > 0.86) opacity = 1 - ((e - 0.86) / 0.14) * 0.72;
    }

    flyer.style.transform = `translate3d(${(x - halfW).toFixed(1)}px, ${(y - halfH).toFixed(1)}px, 0) scale(${scale.toFixed(3)}) rotate(${rot.toFixed(1)}deg)`;
    flyer.style.opacity = opacity.toFixed(3);

    if (u >= 0.14 && u <= 0.94 && now - lastTrailAt >= trailInterval) {
      lastTrailAt = now;
      emit(x, y, spec.tier >= 3 ? 2 : 1, {
        colors: trailColors,
        angle: Math.PI / 2,
        spread: Math.PI * 2,
        speed: [10, 42],
        life: [0.22, 0.4],
        size: [1.4, spec.tier >= 3 ? 3.2 : 2.5],
        gravity: 34,
        drag: 3.1,
      });
    }

    if (u < 1) {
      rafId = requestAnimationFrame(tick);
      activeRafs.add(rafId);
      return;
    }

    activeNodes.delete(flyer);
    flyer.remove();
    triggerOpenCatchFeedback(spec.tier, spec.landDelta, spec.comboIdx, spec.isLastInBurst);
  };

  let rafId = requestAnimationFrame(tick);
  activeRafs.add(rafId);
}

/**
 * Launches real-thumbnail card pack(s) along a parabolic arc into the "开包" navigation button.
 * Call right after incrementing `save.packs[...]` (and BEFORE any DOM rerender that destroys `sourceEl`).
 */
export function flyPacksToOpen(items: PackFlightItem[]): void {
  const valid = items.filter((it) => (it.count ?? 1) > 0);
  if (!valid.length) return;

  const totalCount = valid.reduce((sum, it) => sum + Math.max(1, Math.floor(it.count ?? 1)), 0);

  // On Home screen or when reduced-motion / hidden tab is active, update stock cleanly without flying.
  if (app.screen === 'home' || document.hidden || motion.matches) {
    updateOpenStockBadge(true);
    if (app.screen !== 'home' && !document.hidden) {
      const topTier = Math.max(...valid.map((it) => it.tier ?? packVisualTier(it.packKey)));
      const { x, y, btn } = getOpenTargetCenter();
      spawnLandingPlus(x, y, totalCount, topTier, 0);
      if (btn) {
        btn.style.setProperty('--catch-glow', CATCH_GLOW_COLORS[clamp(topTier, 0, 3)] ?? CATCH_GLOW_COLORS[0]);
        btn.classList.remove('is-catching');
        void btn.offsetWidth;
        btn.classList.add('is-catching');
      }
      sfx('packCatch', 0, null, { pan: panFromElement(btn), intensity: topTier });
    }
    return;
  }

  // Snapshot all source positions and canvas art synchronously before callers re-render DOM.
  const prepared = valid.map((it) => {
    const count = Math.max(1, Math.floor(it.count ?? 1));
    const tier = it.tier ?? packVisualTier(it.packKey);
    const { box, canvas } = findSourcePackNode(it.sourceEl);
    const startX = box ? box.x + box.width / 2 : innerWidth * 0.56;
    const startY = box ? box.y + box.height / 2 : innerHeight * 0.44;
    const baseW = clamp(box ? Math.min(box.width, 76) : 56, 46, 76);
    const baseH = Math.round(baseW * 1.36);
    const artMaster = snapshotMiniCanvas(canvas);
    return {
      packKey: it.packKey,
      count,
      tier,
      startX,
      startY,
      width: baseW,
      height: baseH,
      artMaster,
      delayMs: it.delayMs ?? 0,
    };
  });

  // Expand into staggered individual flyers (capped at MAX_FLYERS_PER_BURST so huge claims stay crisp).
  const totalFlyers = Math.min(totalCount, MAX_FLYERS_PER_BURST);
  const staggerMs = isFastMode() ? 38 : 62;
  const specs: ResolvedFlightSpec[] = [];

  // Allocate flyer counts proportionally across items so every item flies at least once when <= MAX_FLYERS_PER_BURST.
  const flyerCounts = prepared.map((p) => p.count);
  while (flyerCounts.reduce((a, b) => a + b, 0) > MAX_FLYERS_PER_BURST) {
    let maxIdx = 0;
    for (let i = 1; i < flyerCounts.length; i++) {
      if (flyerCounts[i] > flyerCounts[maxIdx]) maxIdx = i;
    }
    if (flyerCounts[maxIdx] <= 1) break;
    flyerCounts[maxIdx]--;
  }

  let seq = 0;
  for (let i = 0; i < prepared.length; i++) {
    const p = prepared[i];
    const nFly = Math.min(p.count, flyerCounts[i]);
    const baseDelta = Math.floor(p.count / nFly);
    let rem = p.count - baseDelta * nFly;
    for (let j = 0; j < nFly; j++) {
      const landDelta = baseDelta + (rem > 0 ? 1 : 0);
      if (rem > 0) rem--;
      let artCopy: HTMLCanvasElement | null = null;
      if (p.artMaster) {
        if (j === 0) {
          artCopy = p.artMaster;
        } else {
          const dup = document.createElement('canvas');
          dup.width = p.artMaster.width;
          dup.height = p.artMaster.height;
          dup.className = 'pack-flyer-art';
          dup.getContext('2d')?.drawImage(p.artMaster, 0, 0);
          artCopy = dup;
        }
      }
      const comboIdx = bumpComboIndex();
      specs.push({
        packKey: p.packKey,
        tier: p.tier,
        startX: p.startX + (j > 0 ? ((j % 3) - 1) * 6 : 0),
        startY: p.startY + (j > 0 ? -j * 2 : 0),
        width: p.width,
        height: p.height,
        artCanvas: artCopy,
        delayMs: p.delayMs + seq * staggerMs,
        landDelta,
        comboIdx,
        isLastInBurst: false,
      });
      seq++;
    }
  }

  if (specs.length >= 3) {
    specs[specs.length - 1].isLastInBurst = true;
  }

  // Reserve in-flight count so the Open badge ticks up smoothly on each landing.
  inFlightPacks += totalCount;
  updateOpenStockBadge(false);

  for (const spec of specs) {
    if (spec.delayMs <= 0) {
      launchSingleFlyer(spec);
    } else {
      const timer = setTimeout(() => {
        activeTimers.delete(timer);
        if (document.hidden || app.screen === 'home') {
          inFlightPacks = Math.max(0, inFlightPacks - spec.landDelta);
          updateOpenStockBadge(false);
          return;
        }
        launchSingleFlyer(spec);
      }, spec.delayMs);
      activeTimers.add(timer);
    }
  }
}

export function initOpenStockBadge(): void {
  const homeBtn = document.getElementById('homeButton');
  if (homeBtn) {
    homeBtn.addEventListener('animationend', (e) => {
      if (e.target === homeBtn && e.animationName === 'open-pack-catch') {
        homeBtn.classList.remove('is-catching');
      }
    });
  }
  updateOpenStockBadge(false);
}

export function getInFlightPackCount(): number {
  return inFlightPacks;
}

export function getHomeTabElement(): HTMLElement {
  return byId('homeButton');
}
