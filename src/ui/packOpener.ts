import type { Person } from '@/types/game';
import { clamp } from '@/core/rng';
import { isFastMode, prefs } from '@/core/prefs';
import { loadPerson, personKey } from '@/core/person';
import { BASIC_PACK, BATCH_UNLOCK_LEVEL, NAME_PACKS, packCards } from '@/data/packs';
import { applyWish, availableWish } from '@/data/wishes';
import {
  advancePackPity,
  collectCard,
  drawFromPack,
  drawPackRest,
  namesake,
  packPityProgress,
  pastLife,
  pityAfterPack,
} from '@/core/gacha';
import { gainExp, save, savedPending, storeSave } from '@/core/store';
import { audio, sfx, tearDrive, tearStart, tearStop, type SoundCue } from '@/render/audio';
import { pack3d, wakePack } from '@/render/pack3d';
import { TIER_COLORS, burstFx, ctaRow, emit, endCeremony } from '@/render/effects';
import { app, byId, mobileRender, motion } from '@/ui/appContext';
import { getLang } from '@/core/i18n';
import { trNode } from '@/ui/i18nDom';
import { counters, show } from '@/ui/views';
import { getDialog, openDialog } from '@/ui/dialog';
import { renderCardStack, renderPerson } from '@/ui/cardView';
import { hasPack, ownedPacks, shownCount, syncCurrentPack } from '@/ui/tray';

const stage = byId('stage');
const pouch = byId('pouch');
const packWrap = byId('packWrap');
const card = byId('personCard');
const baseBatchButton = byId<HTMLButtonElement>('baseBatchButton');
const batchStopButton = byId<HTMLButtonElement>('batchStopButton');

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

export function updateBaseBatchButton(): void {
  const eligible = canBatchOpen();
  baseBatchButton.hidden = !eligible;
  if (!eligible) return;
  const count = shownCount(save.currentPack);
  if (save.currentPack === BASIC_PACK) {
    baseBatchButton.innerHTML = '<span>基础包连抽</span>';
  } else {
    baseBatchButton.innerHTML = `<span>连开全部</span><b class="batch-btn-count">×${count}</b>`;
  }
  if (getLang() !== 'zh') trNode(baseBatchButton);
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
    `<p class="gift-lead">${NAME_PACKS[kind][1]}</p><input class="gift-input" id="pastInput" maxlength="20" autocomplete="off" placeholder="你的名字"><div class="share-actions"><button type="button" class="claim" data-past>确定</button></div>`,
  );
  return true;
}

export function parkPending(): void {
  if (!app.pending || !save.pending) return;
  (save.parked ??= {})[save.pending.pack ?? BASIC_PACK] = save.pending;
  app.pending = null;
  save.pending = null;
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
  if (!hasPack()) return;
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
  if (!hasPack()) return;
  if (needsPastName()) return;
  dismissGuide();
  cancelTearFrame();
  createPending();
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
  baseBatchButton.disabled = false;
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
  app.batchOpening = (save.packs[packKey] ?? 0) > 0;
  if (!app.batchOpening) app.batchPackKey = null;
  presentBatchCard(person);
  if (!app.batchOpening) baseBatchButton.disabled = false;
}

function advanceBaseBatch(): void {
  app.batchTimer = 0;
  if (!app.batchOpening || app.screen !== 'result' || document.hidden) return;
  const targetPack = app.batchPackKey ?? BASIC_PACK;
  if (save.currentPack !== targetPack || !hasPack()) {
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
      app.hooks.renderSpread(collected.people, collected.packKey, collected.newKeys, true);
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
  newKeys: Set<string>;
}

const BATCH_SPREAD_WAVE = 5;
let batchNeedsSettle = false;

function collectPendingPack(batch = false): CollectedPack {
  const prevKeys = new Set(save.keys);
  let person = app.pending!;
  const queuePeople: Person[] = [];
  const packKey = save.pending?.pack ?? save.currentPack;
  const total = packCards(packKey);
  const pityProgress = packPityProgress();
  const rest = save.pending?.rest;
  const collect = (who: Person, queue: string[]) => {
    collectCard(who, queue);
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
  } else {
    for (let n = 1; n < total; n++) {
      const next = drawFromPack(packKey, save.drama, pityProgress.lv);
      const who = availableWish(next.person, new Set(save.wishHistory));
      collect(who, next.queue);
      queuePeople.push(who);
    }
  }
  app.revealQueue = queuePeople;
  app.revealTotal = total;
  if (save.packs[packKey]) {
    save.packs[packKey]--;
    if (!save.packs[packKey]) {
      delete save.packs[packKey];
      save.currentPack = ownedPacks()[0] ?? BASIC_PACK;
    }
  }
  save.pending = null;
  const people = [person, ...queuePeople];
  const newKeys = new Set(people.map((p) => personKey(p)).filter((k) => !prevKeys.has(k)));
  const tiers = people.map((p) => p.tier);
  app.hooks.trophyOnPack(packKey, people);
  pityAfterPack(people);
  if (batch) {
    tiers.forEach(gainExp);
    batchNeedsSettle = true;
  } else {
    app.hooks.addCharge(tiers);
  }
  storeSave();
  counters();
  return { person, people, packKey, newKeys };
}

function collectSpreadWave(batch: boolean): CollectedPack {
  const first = collectPendingPack(batch);
  if (!batch || !prefs.multiCardSpread || first.people.length !== 1) return first;
  const targetPack = first.packKey;
  const people = first.people.slice();
  const newKeys = new Set(first.newKeys);
  while (
    people.length < BATCH_SPREAD_WAVE &&
    (save.packs[targetPack] ?? 0) > 0 &&
    save.currentPack === targetPack
  ) {
    app.pending = null;
    createPending();
    if (!app.pending || save.pending?.pack !== targetPack) break;
    const next = collectPendingPack(true);
    app.pending = null;
    people.push(...next.people);
    next.newKeys.forEach((k) => newKeys.add(k));
  }
  app.revealQueue = [];
  app.revealTotal = people.length;
  return {
    person: people[0],
    people,
    packKey: targetPack,
    newKeys,
  };
}

function finishPack(): void {
  if (app.opening || app.progress < 1 || !app.pending || !hasPack()) return;
  app.opening = true;
  pouch.setAttribute('aria-busy', 'true');
  const isBatch = app.batchOpening;
  const collected = collectSpreadWave(isBatch);
  const { person, people, packKey, newKeys } = collected;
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
        if (isBatch && (save.packs[packKey] ?? 0) < 1) {
          app.batchOpening = false;
          app.batchPackKey = null;
          baseBatchButton.disabled = false;
        }
        app.hooks.renderSpread(people, packKey, newKeys, isBatch);
      } else if (isBatch) {
        showBatchCard(person, packKey);
      } else {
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

export function openNextFromSpread(batch = false): void {
  const targetPack = app.spread?.packKey ?? save.currentPack;
  if (!targetPack || (save.packs[targetPack] ?? 0) < 1) {
    stopBaseBatch();
    app.hooks.prepareNext();
    return;
  }
  if (save.currentPack !== targetPack) {
    save.currentPack = targetPack;
    storeSave();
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
      if (batch && (save.packs[collected.packKey] ?? 0) < 1) {
        app.batchOpening = false;
        app.batchPackKey = null;
        baseBatchButton.disabled = false;
      }
      app.hooks.renderSpread(collected.people, collected.packKey, collected.newKeys, batch);
    } else if (batch) {
      showBatchCard(collected.person, collected.packKey);
    } else {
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
  batchNeedsSettle = false;
  if (fromBatch) clearBatchPlayback();
  app.hooks.clearSpread();
  app.batchPackKey = null;
  endCeremony();
  app.revealQueue = [];
  renderCardStack(0);
  show('home');
  if (fromBatch) {
    app.hooks.settleBatchHome();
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
  app.hooks.prepareNext = () => prepareNext(playChargeFn);
  app.hooks.updateBaseBatchButton = updateBaseBatchButton;
  app.hooks.waitForBatchCue = waitForBatchCue;
  app.hooks.batchVisualFinished = batchVisualFinished;
  app.hooks.presentBatchCard = presentBatchCard;
  app.hooks.stopBaseBatch = stopBaseBatch;
  app.hooks.openNextFromSpread = openNextFromSpread;

  getDialog().addEventListener('click', (event) => {
    if (!(event.target as Element).closest('[data-past]')) return;
    const name = (byId('pastInput') as HTMLInputElement).value.trim();
    if (!name) return;
    app.pastName = name;
    app.pending = null;
    save.pending = null;
    getDialog().close();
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
    app.batchOpening = true;
    app.batchPackKey = save.currentPack;
    baseBatchButton.disabled = true;
    try {
      dismissGuide();
      cancelTearFrame();
      createPending();
      animateTear();
    } catch (e) {
      console.warn('Batch opening interrupted', e);
      recoverPackInput();
    }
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
