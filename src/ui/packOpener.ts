import {computeCelebrityAtlas, getChapterMilestones} from '@/core/collections';
import {bestPackMessage,mergePackHighlight} from './packMessage';
import type { Person } from '@/types/game';
import { tr } from '@/core/i18n';
import { clamp } from '@/core/rng';
import { isFastMode, prefs, savePrefs } from '@/core/prefs';
import { loadPerson, personKey, safe } from '@/core/person';
import { RARITIES } from '@/data/abilities';
import { BASIC_PACK, BATCH_UNLOCK_LEVEL, NAME_PACKS, packCards, packKind } from '@/data/packs';
import { applyWish, availableWish } from '@/data/wishes';
import {
  SR_PITY_HARD,
  SSR_PITY_HARD,
  advancePackPity,
  collectCard,
  drawFromPack,
  drawPackRest,
  namesake,
  packPityProgress,
  pastLife,
  pityAfterPack,
} from '@/core/gacha';
import { chroniclesForCard, matchesWishTheme } from '@/core/gameplay';
import {
  blessingAppliesToPack,
  blessingBonusChestChance,
  blessingBonusPackChance,
  blessingChronicleAmount,
  blessingExpMultiplier,
  blessingExtraCards,
  blessingExtraRubbing,
  blessingPityStepBonus,
  blessingRefundChance,
  blessingWishResonanceBonus,
  consumeBlessingCharge,
  getBlessingDef,
  rollBlessingBonusPack,
} from '@/core/blessings';
import { BIRTHDAY_CHRONICLE_BONUS, isBirthdayToday } from '@/core/todayInHistory';
import { addRubbing } from '@/core/rubbings';
import { addChronicles, gainExp, save, savedPending, storeSave } from '@/core/store';
import { audio, sfx, tearDrive, tearStart, tearStop, type SoundCue } from '@/render/audio';
import { pack3d, wakePack } from '@/render/pack3d';
import { TIER_COLORS, burstFx, ctaRow, emit, endCeremony } from '@/render/effects';
import { app, byId, mobileRender, motion, type CardHighlight } from '@/ui/appContext';
import { getLang } from '@/core/i18n';
import { trNode } from '@/ui/i18nDom';
import { counters, show } from '@/ui/views';
import { getDialog, openDialog } from '@/ui/dialog';
import { renderCardStack, renderPerson } from '@/ui/cardView';
import { hasPack, ownedPacks, shownCount, syncCurrentPack } from '@/ui/tray';
import { allStockQueue, allStockTotal, batchStockLeft, canAllStockBatch, nextBatchPack } from '@/ui/batchStock';
import { recordDailyEvent } from '@/ui/dailyQuests';

const stage = byId('stage');
const pouch = byId('pouch');
const packWrap = byId('packWrap');
const card = byId('personCard');
const baseBatchButton = byId<HTMLButtonElement>('baseBatchButton');
const batchStopButton = byId<HTMLButtonElement>('batchStopButton');
const allStockBatchButton = byId<HTMLButtonElement>('allStockBatchButton');

function setBatchEntryDisabled(disabled: boolean): void {
  baseBatchButton.disabled = disabled;
  allStockBatchButton.disabled = disabled;
}

const dragThreshold = 6;
const PACK_GLOW: ReadonlyArray<readonly [number, number, number]> = [
  [0.72, 0.78, 0.9],
  [0.25, 0.5, 1],
  [0.6, 0.35, 1],
  [1, 0.62, 0.15],
  [1, 0.55, 0.8],
];

export const pendingTier = (): number =>
  Math.max(app.pending?.tier ?? 0, ...(save.pending?.rest ?? []).map((cardItem) => cardItem.tier ?? 0));

export const glowTier = pendingTier;

export const canBatchOpen = (): boolean => {
  const kindKey = save.currentPack.split(':')[0];
  if (NAME_PACKS[kindKey]) return false;
  return save.level.lv >= BATCH_UNLOCK_LEVEL && shownCount(save.currentPack) >= 2;
};

function updateAllStockBatchButton(): void {
  const eligible = canAllStockBatch();
  allStockBatchButton.hidden = !eligible;
  if (!eligible) return;
  allStockBatchButton.innerHTML = `<span>全部库存连开</span><b class="batch-btn-count">×${allStockTotal()}</b>`;
  if (getLang() !== 'zh') trNode(allStockBatchButton);
}

export function updateBaseBatchButton(): void {
  updateAllStockBatchButton();
  const eligible = canBatchOpen();
  baseBatchButton.hidden = !eligible;
  if (!eligible) return;
  const count = shownCount(save.currentPack);
  if (save.currentPack === BASIC_PACK) {
    baseBatchButton.innerHTML = `<span>基础包连抽</span><b class="batch-btn-count">×${count}</b>`;
  } else {
    baseBatchButton.innerHTML = `<span>连开全部</span><b class="batch-btn-count">×${count}</b>`;
  }
  if (getLang() !== 'zh') trNode(baseBatchButton);
}

// Incrementally track previously discovered rarities, nations, and historical IDs
// so card badges celebrate meaningful firsts instead of tagging every card "NEW".
const discoveryCache = {
  seen: new Set<string>(),
  tiers: new Set<number>(),
  nations: new Set<string>(),
  histIds: new Set<number>(),
};

function syncDiscoveryCache(): void {
  if (save.keys.length < discoveryCache.seen.size || (save.keys.length === discoveryCache.seen.size && save.keys.some(key=>!discoveryCache.seen.has(key)))) {
    discoveryCache.seen.clear();
    discoveryCache.tiers.clear();
    discoveryCache.nations.clear();
    discoveryCache.histIds.clear();
  }
  for (const key of save.keys) {
    if (discoveryCache.seen.has(key)) continue;
    discoveryCache.seen.add(key);
    try {
      const p = loadPerson(key);
      discoveryCache.tiers.add(p.tier);
      const area = p.nation || p.place;
      if (area) discoveryCache.nations.add(area);
      if (p.historical) discoveryCache.histIds.add(p.id);
    } catch {}
  }
}

function computePackHighlights(people: Person[], starUps: Map<string, number>): Map<string, CardHighlight> {
  const map = new Map<string, CardHighlight>();
  for (const p of people) {
    const key = personKey(p);
    const area = p.nation || p.place;
    let badge: CardHighlight | null = null;
    const starUp = starUps.get(key);
    if (starUp) {
      badge = { kind: 'rubbing', label: `拓片升至 ★${starUp}` };
    } else if (isBirthdayToday(p)) {
      badge = { kind: 'birthday', label: '今日寿星' };
    } else if (p.historical && !discoveryCache.histIds.has(p.id)) {
      badge = { kind: 'famous', label: tr('首次收录名人')+' · '+p.name };
    } else if (!discoveryCache.tiers.has(p.tier)) {
      badge = { kind: 'tier', label: `首张 ${RARITIES[p.tier].key}` };
    } else if (area && !discoveryCache.nations.has(area)) {
      badge = { kind: 'nation', label: '新地区' };
    }
    discoveryCache.seen.add(key);
    discoveryCache.tiers.add(p.tier);
    if (area) discoveryCache.nations.add(area);
    if (p.historical) discoveryCache.histIds.add(p.id);
    if (badge) map.set(key, badge);
  }
  return map;
}

function nudgeEmptyStockGuide(): void {
  const guide = document.getElementById('emptyStockGuide');
  if (!guide || guide.hidden) return;
  sfx('softDeny');
  guide.classList.remove('is-nudged');
  void guide.offsetWidth;
  guide.classList.add('is-nudged');
  guide.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
}

let lastPityPulseAt = 0;

function maybePlayPityPulse(): void {
  const now = performance.now();
  if (now - lastPityPulseAt < 1200) return;
  const cycle = save.pityCycle;
  if (!cycle) return;
  if (SSR_PITY_HARD - cycle.sinceSSR <= 2) {
    lastPityPulseAt = now;
    sfx('pityPulse', 3);
  } else if (SR_PITY_HARD - cycle.sinceSR <= 1) {
    lastPityPulseAt = now;
    sfx('pityPulse', 2);
  }
}

export function setTear(value: number): void {
  app.progress = clamp(value, 0, 1);
  const p = app.progress;
  packWrap.classList.toggle('torn', p > 0);
  packWrap.style.setProperty('--tear', (p * 100).toFixed(3) + '%');
  const tier = glowTier();
  const glow = Math.min(tier >= 2 ? 1 : 0.72, p * 3.2);
  packWrap.dataset.tier = String(tier);
  packWrap.style.setProperty('--glow', glow.toFixed(3));
  const c = PACK_GLOW[tier];
  pack3d.glow = [c[0], c[1], c[2]];
  if (p > 0) wakePack();
}

function tearPoint(): [number, number] {
  const rect = pouch.getBoundingClientRect();
  return [rect.left + rect.width * (0.04 + app.progress * 0.92), rect.top + rect.height * 0.135];
}

const namePackKind = () => {
  const k = save.currentPack.split(':')[0];
  return NAME_PACKS[k] ? k : null;
};
const isPastPack = () => namePackKind() === 'past';

function needsPastName(): boolean {
  const kind = namePackKind();
  if (!kind || (app.pending && save.pending?.name)) return false;
  if (app.pastName && !app.pending) return false;
  openDialog(
    NAME_PACKS[kind][0],
    `<form id="pastForm" novalidate><p class="gift-lead">${NAME_PACKS[kind][1]}</p><input class="gift-input" id="pastInput" maxlength="20" autocomplete="off" aria-label="你的名字" placeholder="你的名字" required><p class="gift-message" id="pastError" role="status"></p><div class="share-actions"><button type="submit" class="claim" data-past>确定</button></div></form>`,
    null,
    { focusSelector: '#pastInput' },
  );
  return true;
}

export function parkPending(): void {
  if (!app.pending || !save.pending) return;
  (save.parked ??= {})[save.pending.pack ?? BASIC_PACK] = save.pending;
  app.pending = null;
  save.pending = null;
}

/** Clears pre-rolled pending/parked packs after rolling a new blessing so it takes effect immediately. */
export function invalidatePendingForBlessing(): void {
  if (app.opening || app.batchOpening) return;
  app.pending = null;
  save.pending = null;
  save.parked = {};
}

export function createPending(): void {
  if (app.pending && (save.pending?.pack ?? BASIC_PACK) !== save.currentPack) parkPending();
  if (app.pending) return;
  const parked = save.parked?.[save.currentPack];
  if (parked) {
    delete save.parked[save.currentPack];
    save.pending = parked;
    app.pending = savedPending();
    if (parked.name) app.pastName = parked.name;
    storeSave();
    counters();
    return;
  }
  if (isPastPack()) {
    app.pending = pastLife(app.pastName);
    save.pending = {
      cards: [personKey(app.pending)],
      queue: save.drama.queue.slice(),
      wishId: app.pending.wishId,
      pack: save.currentPack,
      name: app.pastName,
      rest: [],
    };
    storeSave();
    counters();
    return;
  }
  if (namePackKind() === 'namesake') {
    app.pending = namesake(app.pastName);
    save.pending = {
      cards: [personKey(app.pending)],
      queue: save.drama.queue.slice(),
      wishId: app.pending.wishId,
      pack: save.currentPack,
      name: app.pastName,
      rest: [],
    };
    storeSave();
    counters();
    return;
  }
  const next = drawFromPack(save.currentPack);
  app.pending = next.person;
  save.pending = {
    cards: [personKey(app.pending)],
    queue: next.queue,
    wishId: app.pending.wishId,
    pack: save.currentPack,
  };
  if (namePackKind() === 'namesake') save.pending.name = app.pastName;
  save.pending.rest = drawPackRest(app.pending, next.queue, save.currentPack);
  storeSave();
  counters();
}

export function cancelTearFrame(): void {
  if (app.tearFrame) cancelAnimationFrame(app.tearFrame);
  app.tearFrame = 0;
}

function springBack(): void {
  cancelTearFrame();
  if (app.progress > 0.04) sfx('packRelease');
  if (app.progress === 0 || motion.matches) {
    setTear(0);
    return;
  }
  const start = performance.now();
  const distance = app.progress;
  const frequency = 16;
  function tick(now: number) {
    const time = Math.max(0, (now - start) / 1000);
    const left = distance * (1 + frequency * time) * Math.exp(-frequency * time);
    if (left < 0.0015 || time > 0.56) {
      app.tearFrame = 0;
      setTear(0);
      return;
    }
    setTear(left);
    app.tearFrame = requestAnimationFrame(tick);
  }
  app.tearFrame = requestAnimationFrame(tick);
}

function dismissGuide(): void {
  if (save.guideSeen) return;
  save.guideSeen = true;
  packWrap.classList.add('has-interacted');
  storeSave();
}

export function clearGrip(): void {
  if (!app.grip) return;
  const { control, id } = app.grip;
  app.grip = null;
  tearStop();
  control.classList.remove('dragging');
  packWrap.classList.remove('gripped');
  if (control.hasPointerCapture(id)) control.releasePointerCapture(id);
}

function gripProgress(clientX: number): number {
  const distance = app.grip.start * app.grip.travel + clientX - app.grip.x;
  return distance >= app.grip.travel - 3 ? 1 : clamp(distance / app.grip.travel, 0, 1);
}

function beginGrip(event: PointerEvent): void {
  if (
    app.batchOpening ||
    app.opening ||
    app.swapping ||
    getDialog().open ||
    app.screen !== 'home' ||
    app.grip ||
    event.button !== 0 ||
    !event.isPrimary
  ) {
    return;
  }
  if (!hasPack()) {
    nudgeEmptyStockGuide();
    return;
  }
  if (app.chestBusy && shownCount(save.currentPack) < 1) app.hooks.cancelChestFlights();
  if (needsPastName()) {
    app.clickBlocked = true;
    return;
  }
  cancelTearFrame();
  app.clickBlocked = false;
  dismissGuide();
  const control = event.currentTarget as HTMLElement;
  const width = control.getBoundingClientRect().width;
  app.grip = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    start: app.progress,
    control,
    active: false,
    travel: clamp(width * 0.72, 92, 170),
  };
  control.setPointerCapture(event.pointerId);
  control.classList.add('dragging');
  packWrap.classList.add('gripped');
  wakePack();
  audio();
}

function moveGrip(event: PointerEvent): void {
  if (app.grip?.id !== event.pointerId || app.opening) return;
  const dx = event.clientX - app.grip.x;
  const dy = event.clientY - app.grip.y;
  if (Math.hypot(dx, dy) >= dragThreshold) app.clickBlocked = true;
  if (!app.grip.active) {
    if (Math.abs(dx) < dragThreshold || Math.abs(dx) < Math.abs(dy) * 0.58) return;
    if (dx < 0 && app.grip.start === 0) return;
    app.grip.active = true;
    createPending();
    maybePlayPityPulse();
    tearStart();
  }
  const value = gripProgress(event.clientX);
  const delta = value - app.progress;
  tearDrive(Math.abs(delta), value);
  if (delta > 0.004) {
    const [x, y] = tearPoint();
    emit(x, y, delta > 0.03 ? 3 : 1, {
      colors: TIER_COLORS[glowTier()],
      angle: -Math.PI / 2.4,
      spread: 1.9,
      speed: [40, 220],
      life: [0.3, 0.7],
      size: [0.7, 1.9],
      gravity: 380,
      drag: 2.2,
    });
  }
  if (value >= 1) {
    cancelTearFrame();
    setTear(1);
    clearGrip();
    finishPack();
    return;
  }
  cancelTearFrame();
  app.tearFrame = requestAnimationFrame(() => {
    app.tearFrame = 0;
    setTear(value);
  });
}

function endGrip(event: PointerEvent): void {
  if (app.grip?.id !== event.pointerId) return;
  const released = event.type === 'pointerup';
  const tap = released && !app.grip.active && Math.hypot(event.clientX - app.grip.x, event.clientY - app.grip.y) < 10;
  if (!tap) app.clickBlocked = true;
  if (released && app.grip.active) setTear(gripProgress(event.clientX));
  clearGrip();
  if (app.progress >= 1) {
    cancelTearFrame();
    finishPack();
  } else if (tap) {
    app.clickBlocked = false;
    autoTear(event);
  } else {
    springBack();
  }
}

function autoTear(event: MouseEvent): void {
  if (
    app.batchOpening ||
    app.opening ||
    app.swapping ||
    app.grip ||
    getDialog().open ||
    app.screen !== 'home' ||
    (event.detail > 0 && app.clickBlocked)
  ) {
    return;
  }
  if (!hasPack()) {
    nudgeEmptyStockGuide();
    return;
  }
  if (needsPastName()) return;
  dismissGuide();
  cancelTearFrame();
  createPending();
  maybePlayPityPulse();
  animateTear();
}

export function clearBatchPlayback(): void {
  const cue = app.batchCue;
  app.batchCue = null;
  clearTimeout(app.batchTimer);
  app.batchTimer = 0;
  if (!cue) return;
  cue.unlisten?.();
  for (const source of cue.sources) {
    try {
      source.stop();
    } catch {}
  }
}

export function stopBaseBatch(): void {
  clearBatchPlayback();
  app.batchOpening = false;
  app.batchPackKey = null;
  app.batchRemainingLimit = null;
  setBatchEntryDisabled(false);
  card.inert = false;
  (byId('favoriteButton') as HTMLButtonElement).disabled = false;
  batchStopButton.hidden = true;
  const spreadStop = document.getElementById('spreadBatchStop');
  if (spreadStop) spreadStop.hidden = true;
  if (app.screen === 'result' && app.resultSource === 'batch' && !app.hooks.isSpreadActive()) {
    byId('resultProgress').hidden = true;
    ctaRow.hidden = false;
    ctaRow.classList.remove('waiting');
  }
}

function canContinueBatch(packKey: string): boolean {
  return batchStockLeft(packKey) > 0;
}

function resetBatchTracker(limit: number | null, allStock = false): void {
  app.batchAllStock = allStock;
  app.batchRemainingLimit = limit;
  app.batchHistory = [];
  app.batchHighlights = new Map();
  app.batchStartLevel = save.level.lv;
  app.batchLevelBannerSeen = false;
}

export function batchVisualFinished(cue: SoundCue, quick = false): void {
  if (app.batchCue !== cue || !app.batchOpening) return;
  cue.visualFinished = true;
  cue.quick = quick;
  if (!cue.waiting && !document.hidden) {
    const dwell = quick ? (isFastMode() ? 180 : 520) : 0;
    app.batchTimer = setTimeout(advanceBaseBatch, dwell);
  }
}

export function waitForBatchCue(cue: SoundCue): void {
  if (isFastMode()) return;
  if (app.batchCue !== cue || !app.batchOpening || !cue.finished || cue.context?.state !== 'running') return;
  const { context } = cue;
  cue.waiting = true;
  const stopWatching = () => {
    context.removeEventListener('statechange', onState);
    cue.unlisten = null;
  };
  const onState = () => {
    if (document.hidden || context.state === 'running') return;
    stopWatching();
    cue.waiting = false;
    if (cue.visualFinished) batchVisualFinished(cue, cue.quick);
  };
  cue.unlisten = stopWatching;
  context.addEventListener('statechange', onState);
  cue.finished.then(() => {
    if (app.batchCue !== cue || !cue.waiting) return;
    stopWatching();
    cue.waiting = false;
    advanceBaseBatch();
  });
}

export function presentBatchCard(person: Person): void {
  clearBatchPlayback();
  app.batchCue = { sources: [], end: 0, finished: null, visualFinished: false, waiting: false };
  renderPerson(person, 'batch', true, app.batchCue);
}

function showBatchCard(person: Person, packKey: string): void {
  app.hooks.checkTrophies();
  app.batchOpening = canContinueBatch(packKey);
  if (!app.batchOpening) {
    app.batchPackKey = null;
    app.batchRemainingLimit = null;
    setBatchEntryDisabled(false);
    if (app.batchHistory.length > 1) {
      const levelRange =
        app.batchStartLevel !== null && save.level.lv > app.batchStartLevel
          ? { from: app.batchStartLevel, to: save.level.lv }
          : null;
      app.hooks.renderSpread(app.batchHistory, packKey, app.batchHighlights, false, {
        isSummary: true,
        levelRange,
      });
      return;
    }
  }
  presentBatchCard(person);
}

function advanceBaseBatch(): void {
  app.batchTimer = 0;
  if (!app.batchOpening || app.screen !== 'result' || document.hidden) return;
  let targetPack = app.batchPackKey ?? BASIC_PACK;
  if (app.batchAllStock && canContinueBatch(targetPack)) {
    // The current kind ran out: move on to the next kind in stock.
    const next = nextBatchPack(targetPack);
    if (next) {
      targetPack = app.batchPackKey = next;
      save.currentPack = next;
    }
  }
  if (save.currentPack !== targetPack || !canContinueBatch(targetPack)) {
    stopBaseBatch();
    return;
  }
  try {
    createPending();
    if (!app.pending || save.pending?.pack !== targetPack) {
      stopBaseBatch();
      return;
    }
    const collected = collectPendingPack(true);
    app.pending = null;
    if (collected.people.length > 1 && prefs.multiCardSpread) {
      app.hooks.renderSpread(collected.people, collected.packKey, collected.highlights, true);
    } else {
      showBatchCard(collected.person, collected.packKey);
    }
  } catch (e) {
    console.warn('Batch draw interrupted', e);
    app.pending = savedPending();
    recoverPackInput();
  }
}

export function recoverPackInput(): void {
  stopBaseBatch();
  cancelTearFrame();
  app.opening = false;
  app.clickBlocked = false;
  if (app.grip) {
    try {
      clearGrip();
    } catch {
      app.grip = null;
    }
  }
  stage.classList.remove('opening');
  pack3d.flyStart = 0;
  pouch.removeAttribute('aria-busy');
  try {
    setTear(0);
  } catch (e) {
    console.warn('Pack visual recovery interrupted', e);
  }
}

function animateTear(): void {
  sfx('tear');
  app.opening = true;
  pouch.setAttribute('aria-busy', 'true');
  const from = app.progress;
  const started = performance.now();
  const duration = (motion.matches ? 200 : isFastMode() ? 210 : 760) * (1 - from);
  let sparkAt = 0;
  function animate(now: number) {
    try {
      const linear = duration > 0 ? clamp((now - started) / duration, 0, 1) : 1;
      const step = linear < 0.5 ? 2 * linear * linear : 1 - Math.pow(-2 * linear + 2, 2) / 2;
      setTear(from + (1 - from) * step);
      if (now - sparkAt > 28) {
        sparkAt = now;
        const [x, y] = tearPoint();
        emit(x, y, 2, {
          colors: TIER_COLORS[glowTier()],
          angle: -Math.PI / 2.4,
          spread: 1.9,
          speed: [50, 240],
          life: [0.3, 0.7],
          size: [0.7, 1.9],
          gravity: 380,
          drag: 2.2,
        });
      }
      if (linear < 1) {
        app.tearFrame = requestAnimationFrame(animate);
        return;
      }
      app.tearFrame = 0;
      app.opening = false;
      finishPack();
    } catch (e) {
      console.warn('Pack animation interrupted', e);
      recoverPackInput();
    }
  }
  app.tearFrame = requestAnimationFrame(animate);
}

interface CollectedPack {
  person: Person;
  people: Person[];
  packKey: string;
  highlights: Map<string, CardHighlight>;
  blessingNote?: { tier: number; text: string } | null;
}

const BATCH_SPREAD_WAVE = 5;
let batchNeedsSettle = false;

function collectPendingPack(batch = false): CollectedPack {
  const tracked = save.gallery.target;
  syncDiscoveryCache();
  let person = app.pending!;
  const queuePeople: Person[] = [];
  const packKey = save.pending?.pack ?? save.currentPack;
  const activeBlessing = blessingAppliesToPack(packKey) ? save.blessing : null;
  const blessingDef = activeBlessing ? getBlessingDef(activeBlessing.id) : null;
  const extraCards = blessingExtraCards(activeBlessing);
  const total = packCards(packKey) + extraCards;
  const pityBonus = blessingPityStepBonus(activeBlessing);
  const pityProgress = packPityProgress();
  const rest = save.pending?.rest;
  const collect = (who: Person, queue: string[]) => {
    collectCard(who, queue, pityBonus);
    advancePackPity(pityProgress, who.tier);
  };
  if (save.pending?.name && packKey.split(':')[0] === 'past') {
    (save.pastLives ??= {})[personKey(person)] = save.pending.name;
    app.pastName = '';
  }
  if (save.pending?.name && packKey.split(':')[0] === 'namesake') {
    (save.nameOverrides ??= {})[personKey(person)] = save.pending.name;
    person = { ...person, name: save.pending.name };
    app.pastName = '';
  }
  save.draws++;
  app.hooks.trophyDay();
  collect(person, save.pending?.queue ?? save.drama.queue);
  if (rest) {
    for (const cardRef of rest) {
      const who = applyWish(loadPerson(cardRef.key), cardRef.wishId);
      collect(who, cardRef.queue);
      queuePeople.push(who);
    }
    for (let n = 1 + rest.length; n < total; n++) {
      const next = drawFromPack(packKey, save.drama, pityProgress.lv, n);
      const who = availableWish(next.person, new Set(save.wishHistory));
      collect(who, next.queue);
      queuePeople.push(who);
    }
  } else {
    for (let n = 1; n < total; n++) {
      const next = drawFromPack(packKey, save.drama, pityProgress.lv, n);
      const who = availableWish(next.person, new Set(save.wishHistory));
      collect(who, next.queue);
      queuePeople.push(who);
    }
  }
  app.revealQueue = queuePeople;
  app.revealTotal = total;
  const refundChance = blessingRefundChance(activeBlessing);
  const refunded = refundChance > 0 && Math.random() < refundChance;
  if (!refunded && save.packs[packKey]) {
    save.packs[packKey]--;
    if (!save.packs[packKey]) {
      delete save.packs[packKey];
      save.currentPack = ownedPacks()[0] ?? BASIC_PACK;
    }
  }
  if (batch && app.batchRemainingLimit !== null) {
    app.batchRemainingLimit = Math.max(0, app.batchRemainingLimit - 1);
  }
  save.pending = null;
  const people = [person, ...queuePeople];
  const histInPack = new Set<number>();
  const starUps = new Map<string, number>();
  const extraRubbing = blessingExtraRubbing(activeBlessing);
  const wishBonus = blessingWishResonanceBonus(activeBlessing);
  let twinRubbingTriggered = false;
  save.rubbings ??= {};
  for (const drawn of people) {
    // A repeat within the same pack also counts as a duplicate.
    const dupHist = !!drawn.historical && (discoveryCache.histIds.has(drawn.id) || histInPack.has(drawn.id));
    if (drawn.historical) histInPack.add(drawn.id);
    let earned = chroniclesForCard(drawn.tier, dupHist) + wishBonus.perCard;
    if (dupHist) {
      const rubbing = addRubbing(save.rubbings, drawn.id);
      earned += rubbing.reward;
      let bestStar = rubbing.after > rubbing.before ? rubbing.after : 0;
      for (let rIdx = 0; rIdx < extraRubbing; rIdx++) {
        twinRubbingTriggered = true;
        const extra = addRubbing(save.rubbings, drawn.id);
        earned += extra.reward;
        if (extra.after > extra.before) bestStar = extra.after;
      }
      if (bestStar > 0) starUps.set(personKey(drawn), bestStar);
    }
    if (isBirthdayToday(drawn)) earned += BIRTHDAY_CHRONICLE_BONUS;
    if (matchesWishTheme(drawn, save.wishFocus)) {
      earned += wishBonus.wishHit;
      save.wishResonated = (save.wishResonated ?? 0) + 1;
    }
    addChronicles(blessingChronicleAmount(earned, activeBlessing));
  }
  const chestChance = blessingBonusChestChance(activeBlessing);
  const bonusChest = chestChance > 0 && Math.random() < chestChance;
  if (bonusChest) {
    save.chests = (save.chests ?? 0) + 1;
  }
  const packChance = blessingBonusPackChance(activeBlessing);
  let giftedPackName: string | null = null;
  if (packChance > 0 && Math.random() < packChance) {
    const giftKey = rollBlessingBonusPack();
    save.packs[giftKey] = (save.packs[giftKey] ?? 0) + 1;
    giftedPackName = packKind(giftKey).name;
  }
  recordDailyEvent({ type: 'pack', people, wishFocus: save.wishFocus });
  const fresh = people.filter(p=>p.historical && !discoveryCache.histIds.has(p.id));
  const highlights = computePackHighlights(people, starUps);
  if (fresh.length) {
    const ids = new Set(fresh.map(p=>p.id));
    for (const ch of computeCelebrityAtlas(save.keys).chapters) {
      const gained = ch.entries.filter(e=>ids.has(e.id));
      if (!getChapterMilestones(ch).some(m=>ch.collected>=m.target && ch.collected-gained.length<m.target)) continue;
      const key=personKey(fresh.find(p=>p.id===gained[0].id)!);
      if(highlights.get(key)?.kind!=='rubbing') highlights.set(key,{kind:'milestone',label:ch.name+' · 章节里程碑已达成'});
      break;
    }
  }
  const found = people.find(p => p.id === tracked);
  if (found) highlights.set(personKey(found), {kind:'tracked', label: '已收录追踪人物 · '+found.name});
  if (batch) {
    app.batchHistory.push(...people);
    highlights.forEach((v, k) => {
      mergePackHighlight(app.batchHighlights,k,v);
    });
  }
  const tiers = people.map((p) => p.tier);
  app.hooks.trophyOnPack(packKey, people);
  pityAfterPack(people);
  const expMult = blessingExpMultiplier(activeBlessing);
  const expTiers = expMult > 1 ? Array.from({ length: expMult }, () => tiers).flat() : tiers;
  if (batch) {
    expTiers.forEach(gainExp);
    batchNeedsSettle = true;
  } else {
    app.hooks.addCharge(expTiers);
  }
  if (activeBlessing) {
    save.blessing = consumeBlessingCharge(activeBlessing);
  }
  let blessingNote: { tier: number; text: string } | null = null;
  if (blessingDef) {
    const tags: string[] = [];
    if (refunded) tags.push('卡包未消耗');
    if (extraCards > 0) tags.push(`+${extraCards}张卡`);
    if (twinRubbingTriggered) tags.push('拓片×2');
    if (bonusChest) tags.push('宝箱+1');
    if (giftedPackName) tags.push(`赠${giftedPackName}`);
    const rem = save.blessing && save.blessing.id === blessingDef.id ? save.blessing.remaining : 0;
    const suffix = tags.length ? ` · ${tags.join(' / ')}` : rem > 0 ? ` · 剩${rem}包` : ' · 已用完';
    blessingNote = { tier: blessingDef.tier, text: `${blessingDef.name}${suffix}` };
  }
  storeSave();
  counters();
  if (bonusChest) app.hooks.renderLevel();
  if (giftedPackName) app.hooks.renderTray();
  app.hooks.renderBlessing();
  return { person, people, packKey, highlights, blessingNote };
}

function collectSpreadWave(batch: boolean): CollectedPack {
  const first = collectPendingPack(batch);
  if (!batch || !prefs.multiCardSpread || first.people.length !== 1) return first;
  const targetPack = first.packKey;
  const people = first.people.slice();
  const highlights = new Map(first.highlights);
  let blessingNote = first.blessingNote ?? null;
  while (
    people.length < BATCH_SPREAD_WAVE &&
    canContinueBatch(targetPack) &&
    save.currentPack === targetPack
  ) {
    app.pending = null;
    createPending();
    if (!app.pending || save.pending?.pack !== targetPack) break;
    const next = collectPendingPack(true);
    app.pending = null;
    people.push(...next.people);
    if (next.blessingNote) blessingNote = next.blessingNote;
    next.highlights.forEach((v, k) => {
      mergePackHighlight(highlights,k,v);
    });
  }
  app.revealQueue = [];
  app.revealTotal = people.length;
  return {
    person: people[0],
    people,
    packKey: targetPack,
    highlights,
    blessingNote,
  };
}

function finishPack(): void {
  if (app.opening || app.progress < 1 || !app.pending || !hasPack()) return;
  app.opening = true;
  pouch.setAttribute('aria-busy', 'true');
  const isBatch = app.batchOpening;
  const collected = collectSpreadWave(isBatch);
  const { person, people, packKey, highlights, blessingNote } = collected;
  const rect = pouch.getBoundingClientRect();
  stage.classList.add('opening');
  pack3d.flyStart = performance.now();
  wakePack();
  const best = Math.max(...people.map((who) => who.tier));
  const flyMs = motion.matches ? 45 : isFastMode() ? 120 : 470;
  window.setTimeout(() => {
    stage.classList.remove('opening');
    pack3d.flyStart = 0;
    app.pending = null;
    app.opening = false;
    pouch.removeAttribute('aria-busy');
    try {
      setTear(0);
    } catch (e) {
      console.warn('Pack reset interrupted', e);
    }
    try {
      const useSpread = prefs.multiCardSpread && (people.length > 1 || isBatch);
      if (useSpread) {
        if (isBatch && !canContinueBatch(packKey)) {
          app.batchOpening = false;
          app.batchPackKey = null;
          app.batchRemainingLimit = null;
          setBatchEntryDisabled(false);
        }
        app.hooks.renderSpread(people, packKey, highlights, isBatch, { blessingNote });
      } else if (isBatch) {
        showBatchCard(person, packKey);
      } else {
        app.packMessage = bestPackMessage(highlights);
        renderPerson(person, 'home', true);
      }
    } catch (e) {
      console.warn('Card presentation interrupted', e);
      recoverPackInput();
    }
  }, flyMs);
  try {
    burstFx(rect, best);
    sfx('burst', best);
  } catch (e) {
    console.warn('Pack burst interrupted', e);
  }
}

function launchBatchFromHome(limit: number | null, allStock = false): void {
  if (
    app.batchOpening ||
    app.opening ||
    app.swapping ||
    app.grip ||
    app.chestBusy ||
    app.screen !== 'home' ||
    !(allStock ? canAllStockBatch() : canBatchOpen())
  ) {
    return;
  }
  resetBatchTracker(limit, allStock);
  if (allStock) {
    const first = allStockQueue()[0];
    if (first && first !== save.currentPack) {
      save.currentPack = first;
      storeSave();
      syncCurrentPack();
    }
  }
  app.batchOpening = true;
  app.batchPackKey = save.currentPack;
  setBatchEntryDisabled(true);
  try {
    dismissGuide();
    cancelTearFrame();
    createPending();
    animateTear();
  } catch (e) {
    console.warn('Batch opening interrupted', e);
    recoverPackInput();
  }
}

let pendingBatchAction: ((limit: number | null) => void) | null = null;

function promptBatchConfirm(
  packKey: string,
  count: number,
  onConfirm: (limit: number | null) => void,
  allStockKinds = 0,
): void {
  if (prefs.skipBatchConfirm || count < 3) {
    onConfirm(null);
    return;
  }
  pendingBatchAction = onConfirm;
  const name = safe(packKind(packKey).name);
  const fiveBtn = count > 5 ? `<button type="button" class="claim batch-opt-five" data-batch-go="5">先开 5 包</button>` : '';
  const allLabel = count > 5 ? `全部连开 ×${count}` : `确认连开 ×${count}`;
  const lead =
    allStockKinds > 0
      ? `即将按稀有度从低到高连开全部库存：${allStockKinds} 种卡包，共 ×${count}。`
      : `即将连续开启「${name}」，当前库存 ×${count}。`;
  openDialog(
    '连抽确认',
    `<div class="batch-confirm">
      <p class="batch-confirm-lead">${lead}</p>
      <p class="batch-confirm-sub">连抽结束后会展示本次全部卡片汇总。</p>
      <label class="batch-confirm-check"><input type="checkbox" id="batchSkipConfirm"><span>下次不再提示</span></label>
      <div class="batch-confirm-actions">
        ${fiveBtn}
        <button type="button" class="claim batch-opt-all" data-batch-go="all">${allLabel}</button>
        <button type="button" class="batch-opt-cancel" data-batch-cancel>取消</button>
      </div>
    </div>`,
  );
  if (getLang() !== 'zh') trNode(byId('dialogBody'));
}

export function openNextFromSpread(batch = false, startFreshBatch = false): void {
  let targetPack = app.spread?.packKey ?? save.currentPack;
  if (batch && !startFreshBatch && app.batchAllStock) {
    targetPack = (canContinueBatch(targetPack) && nextBatchPack(targetPack)) || targetPack;
  }
  if (!targetPack || (save.packs[targetPack] ?? 0) < 1) {
    stopBaseBatch();
    app.hooks.prepareNext();
    return;
  }
  if (batch && startFreshBatch) {
    const count = save.packs[targetPack] ?? 0;
    promptBatchConfirm(targetPack, count, (limit) => {
      resetBatchTracker(limit);
      openNextFromSpread(true, false);
    });
    return;
  }
  if (batch && !canContinueBatch(targetPack)) {
    stopBaseBatch();
    return;
  }
  if (save.currentPack !== targetPack) {
    save.currentPack = targetPack;
    storeSave();
  }
  if (!batch) {
    app.batchAllStock = false;
    app.batchHistory = [];
    app.batchHighlights = new Map();
    app.batchStartLevel = null;
    app.batchLevelBannerSeen = false;
  }
  app.batchOpening = batch;
  app.batchPackKey = batch ? targetPack : null;
  try {
    createPending();
    if (!app.pending) {
      stopBaseBatch();
      app.hooks.prepareNext();
      return;
    }
    const collected = collectSpreadWave(batch);
    app.pending = null;
    const best = Math.max(...collected.people.map((p) => p.tier));
    sfx('burst', best);
    const useSpread = prefs.multiCardSpread && (collected.people.length > 1 || batch);
    if (useSpread) {
      if (batch && !canContinueBatch(collected.packKey)) {
        app.batchOpening = false;
        app.batchPackKey = null;
        app.batchRemainingLimit = null;
        setBatchEntryDisabled(false);
      }
      app.hooks.renderSpread(collected.people, collected.packKey, collected.highlights, batch, {
        blessingNote: collected.blessingNote,
      });
    } else if (batch) {
      showBatchCard(collected.person, collected.packKey);
    } else {
      app.packMessage=bestPackMessage(collected.highlights);
      renderPerson(collected.person, 'home', true);
    }
  } catch (e) {
    console.warn('Next spread pack interrupted', e);
    recoverPackInput();
    app.hooks.prepareNext();
  }
}

export function prepareNext(playChargeFn: () => void): void {
  if (app.opening || app.batchOpening) return;
  const fromBatch = batchNeedsSettle || (app.screen === 'result' && app.resultSource === 'batch');
  const suppressBatchModal = fromBatch && app.batchLevelBannerSeen;
  batchNeedsSettle = false;
  if (fromBatch) clearBatchPlayback();
  app.hooks.clearSpread();
  app.batchPackKey = null;
  app.batchAllStock = false;
  app.batchRemainingLimit = null;
  app.batchHistory = [];
  app.batchHighlights = new Map();
  app.batchStartLevel = null;
  app.batchLevelBannerSeen = false;
  endCeremony();
  app.revealQueue = [];
  renderCardStack(0);
  show('home');
  if (fromBatch) {
    app.hooks.settleBatchHome(suppressBatchModal);
  }
  syncCurrentPack();
  app.hooks.checkTrophies();
  if (app.trophyReady) {
    app.hooks.dockToQueue();
    app.hooks.updateMarketDot();
  }
  setTimeout(playChargeFn, isFastMode() ? 120 : 350);
  cancelTearFrame();
  setTear(0);
  if (!mobileRender) pouch.focus({ preventScroll: true });
}

export function bindPackOpenerEvents(playChargeFn: () => void): void {
  app.pastName = save.pending?.name ?? '';
  app.hooks.setTear = setTear;
  app.hooks.glowTier = glowTier;
  app.hooks.createPending = createPending;
  app.hooks.invalidatePendingForBlessing = invalidatePendingForBlessing;
  app.hooks.prepareNext = () => prepareNext(playChargeFn);
  app.hooks.updateBaseBatchButton = updateBaseBatchButton;
  app.hooks.waitForBatchCue = waitForBatchCue;
  app.hooks.batchVisualFinished = batchVisualFinished;
  app.hooks.presentBatchCard = presentBatchCard;
  app.hooks.stopBaseBatch = stopBaseBatch;
  app.hooks.openNextFromSpread = (batch = false) => openNextFromSpread(batch, batch && !app.batchOpening);

  getDialog().addEventListener('click', (event) => {
    const target = event.target as Element;
    const batchGo = target.closest<HTMLElement>('[data-batch-go]');
    if (batchGo) {
      const skip = (document.getElementById('batchSkipConfirm') as HTMLInputElement | null)?.checked;
      if (skip) savePrefs({ skipBatchConfirm: true });
      const raw = batchGo.dataset.batchGo;
      const limit = raw === 'all' ? null : Number(raw);
      const run = pendingBatchAction;
      pendingBatchAction = null;
      getDialog().close();
      sfx('tick');
      run?.(Number.isFinite(limit) ? limit : null);
      return;
    }
    if (target.closest('[data-batch-cancel]')) {
      pendingBatchAction = null;
      sfx('tick');
      getDialog().close();
      return;
    }
    if (!target.closest('[data-past]')) return;
  });

  byId('dialogBody').addEventListener('submit', (event) => {
    const form = (event.target as Element).closest<HTMLFormElement>('#pastForm');
    if (!form) return;
    event.preventDefault();
    const input = document.getElementById('pastInput') as HTMLInputElement | null;
    const name = input?.value.trim() ?? '';
    if (!name) {
      sfx('softDeny');
      const err = document.getElementById('pastError');
      if (err) err.textContent = tr('请先输入名字');
      input?.setAttribute('aria-invalid', 'true');
      input?.focus();
      return;
    }
    app.pastName = name;
    app.pending = null;
    save.pending = null;
    getDialog().close();
    requestAnimationFrame(() => pouch.click());
  });

  pouch.addEventListener('click', autoTear);
  pouch.addEventListener('pointerdown', beginGrip);
  pouch.addEventListener('pointermove', moveGrip);
  pouch.addEventListener('pointerup', endGrip);
  pouch.addEventListener('pointercancel', endGrip);
  pouch.addEventListener('lostpointercapture', endGrip);

  baseBatchButton.addEventListener('click', () => {
    if (
      app.batchOpening ||
      app.opening ||
      app.swapping ||
      app.grip ||
      app.chestBusy ||
      getDialog().open ||
      !byId('levelDialog').hidden ||
      app.screen !== 'home' ||
      !canBatchOpen()
    ) {
      return;
    }
    const count = shownCount(save.currentPack);
    promptBatchConfirm(save.currentPack, count, (limit) => launchBatchFromHome(limit));
  });

  allStockBatchButton.addEventListener('click', () => {
    if (
      app.batchOpening ||
      app.opening ||
      app.swapping ||
      app.grip ||
      app.chestBusy ||
      getDialog().open ||
      !byId('levelDialog').hidden ||
      app.screen !== 'home' ||
      !canAllStockBatch()
    ) {
      return;
    }
    const queue = allStockQueue();
    promptBatchConfirm(queue[0], allStockTotal(), (limit) => launchBatchFromHome(limit, true), queue.length);
  });

  batchStopButton.addEventListener('click', () => {
    if (!app.batchOpening) return;
    sfx('tick');
    stopBaseBatch();
  });

  document.addEventListener('visibilitychange', () => {
    if (
      !app.batchOpening ||
      app.screen !== 'result' ||
      app.resultSource !== 'batch' ||
      app.hooks.isSpreadActive() ||
      !app.viewed
    ) {
      return;
    }
    if (document.hidden) {
      clearBatchPlayback();
      endCeremony();
      return;
    }
    presentBatchCard(app.viewed);
  });

  byId('homeButton').addEventListener('click', () => {
    if (app.opening || app.batchOpening || app.chestBusy || app.screen === 'home') return;
    sfx('nav');
    prepareNext(playChargeFn);
  });
}
