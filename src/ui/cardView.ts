import type { AbilityTag, AttributeValue, Person } from '@/types/game';
import { clamp, randomFor } from '@/core/rng';
import { isFastMode } from '@/core/prefs';
import { exceededPercent, lifespanTier } from '@/core/scoring';
import {
  badge,
  birthLabel,
  birthplaceMarkup,
  calendar,
  formatAge,
  formatRemaining,
  nameOf,
  personKey,
  safe,
  serial,
} from '@/core/person';
import { getLang } from '@/core/i18n';
import { findContemporaries } from '@/core/collections';
import { getWishTheme, matchesWishTheme } from '@/core/gameplay';
import { renderPixelAvatarSvg } from '@/core/pixelAvatar';
import { isGifted, isNamesakeCard, loadCollectedPerson, save } from '@/core/store';
import { getAuthState } from '@/cloud/client';
import { getCachedRuntimeConfig } from '@/cloud/runtimeConfig';
import { ABILITIES, RARITIES } from '@/data/abilities';
import { cultureSoundIndex, panFromElement, sfx, type SoundCue } from '@/render/audio';
import { icon } from '@/render/icons';
import { portrait } from '@/render/pixelPortrait';
import { drawCardBack } from '@/render/packArt';
import { batchRarityParticles, ceremony, ctaRow, endCeremony, setupTwinkles } from '@/render/effects';
import { app, byId, mobileRender, motion, type ResultSource } from '@/ui/appContext';
import { trNode } from '@/ui/i18nDom';
import { counters, favoriteState, show, views } from '@/ui/views';
import { abilityDetails, attributeDetails, cardScoreDetails, getDialog, lifeDetails, openDialog } from '@/ui/dialog';
import { batchStockLeft } from '@/ui/batchStock';
import { cardRubbingButton, cardScoreBonusButton, rubbingFrameClass, showRubbingInfo } from '@/ui/rubbingView';

const card = byId('personCard');
const cardStage = byId('cardStage');
const cardStack = byId('cardStack');
const contemporariesBox = byId('contemporariesBox');

const radarSlope = Math.sqrt(3) / 2;
const RADAR_DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [radarSlope, -0.5],
  [radarSlope, 0.5],
  [0, 1],
  [-radarSlope, 0.5],
  [-radarSlope, -0.5],
];
const RADAR_LABELS: ReadonlyArray<readonly [number, number]> = [
  [50, 5.5],
  [87, 31],
  [87, 69],
  [50, 94.5],
  [13, 69],
  [13, 31],
];
const RADAR_ATTRIBUTE_ORDER = [0, 1, 2, 3, 5, 4];

export function radarMarkup(attributes: AttributeValue[]): string {
  const axesAttributes = RADAR_ATTRIBUTE_ORDER.map((index) => attributes[index]);
  const peak = Math.max(...axesAttributes.map((item) => item.score));
  const full = peak > 100 ? 45 : 58;
  const reach = (score: number) =>
    score <= 100 ? (full * Math.max(0, score)) / 100 : full + (58 - full) * Math.min(1, (score - 100) / 80);
  const point = (axis: number, score: number): [string, string] => {
    const [x, y] = RADAR_DIRECTIONS[axis];
    const radius = reach(score);
    return [(120 + x * radius).toFixed(2), (80 + y * radius).toFixed(2)];
  };
  const ring = (value: number) => RADAR_DIRECTIONS.map((_, i) => point(i, value).join(',')).join(' ');
  const grids = [25, 50, 75, 100]
    .map((value) => `<polygon class="radar-grid${value === 100 ? ' radar-limit' : ''}" points="${ring(value)}"/>`)
    .join('');
  const axes = RADAR_DIRECTIONS.map((_, i) => {
    const [x, y] = point(i, Math.max(100, axesAttributes[i].score));
    return `<line class="radar-axis" x1="120" y1="80" x2="${x}" y2="${y}"/>`;
  }).join('');
  const vertices = axesAttributes.map(({ score }, i) => point(i, score));
  const dots = vertices
    .map(
      ([x, y], i) =>
        `<circle class="radar-dot ${RARITIES[axesAttributes[i].tier].key}" cx="${x}" cy="${y}" r="${
          axesAttributes[i].tier ? 3.4 : 2.4
        }"/>`,
    )
    .join('');
  const buttons = axesAttributes
    .map(({ name, score, rank, tier }, i) => {
      const [x, y] = RADAR_LABELS[i];
      const rarity = RARITIES[tier].key;
      const level = tier ? `，${rarity}级` : '';
      return `<button type="button" class="radar-label ${rarity}" data-attribute="${RADAR_ATTRIBUTE_ORDER[i]}" style="--label-x:${x}%;--label-y:${y}%" aria-label="${name}，${score} 分${level}，超越了 ${exceededPercent(rank)}% 的人类，查看排名"><span>${name}</span><span class="radar-readout"><b>${score}</b>${badge(tier)}</span></button>`;
    })
    .join('');
  return `<div class="attributes"><div class="radar" role="group" aria-label="六项属性雷达图"><svg viewBox="0 0 240 160" aria-hidden="true">${grids}${axes}<polygon class="radar-shape" points="${vertices.map((vertex) => vertex.join(',')).join(' ')}"/>${dots}</svg>${buttons}</div></div>`;
}

export function fitCardText(): void {
  const content = card.querySelector<HTMLElement>('.record-content');
  if (!content?.clientHeight) return;
  const last = content.lastElementChild as HTMLElement | null;
  if (!last) return;
  const limit = content.clientHeight - (parseFloat(getComputedStyle(content).paddingBottom) || 0);
  const fits = () => last.offsetTop + last.offsetHeight <= limit + 2;
  const setScale = (step: number) => card.style.setProperty('--card-font-scale', String(Math.max(0.66, step / 25)));
  card.style.removeProperty('--card-font-scale');
  card.classList.add('measuring-text');
  if (fits()) {
    card.classList.remove('measuring-text');
    return;
  }
  let low = 16;
  let high = 25;
  while (high - low > 1) {
    const step = Math.floor((low + high) / 2);
    setScale(step);
    if (fits()) low = step;
    else high = step;
  }
  setScale(low);
  card.classList.remove('measuring-text');
}

const tagMarkup = (tag: AbilityTag) => {
  const rarity = RARITIES[tag.tier].key;
  return `<button class="ability-tag ${rarity}" data-ability="${tag.i}"><b>${rarity}</b><span>${ABILITIES[tag.i].name}</span></button>`;
};

const tagsPerRow = () => (['zh', 'zh-Hant'].includes(getLang()) ? 3 : 2);

export function allTags(): void {
  if (!app.viewed) return;
  openDialog(
    '天赋',
    `<div class="tag-row all-tags${tagsPerRow() === 2 ? ' two' : ''}">${app.viewed.tags.map(tagMarkup).join('')}</div>`,
  );
}

const UR_MOTES = Array.from({ length: 16 }, (_, i) => {
  const r = randomFor(77 + i, 0x51);
  return `<i class="${r() < 0.35 ? 'star' : ''}" style="--x:${(4 + r() * 92).toFixed(1)}%;--d:${(5 + r() * 5).toFixed(2)}s;--t:${(-r() * 10).toFixed(2)}s;--s:${(0.6 + r() * 0.9).toFixed(2)};--h:${Math.floor(r() * 360)}deg;--w:${((r() - 0.5) * 24).toFixed(1)}px"></i>`;
}).join('');

let cardBackArtStarted = false;
export function prepareCardBackArt(): void {
  if (cardBackArtStarted) return;
  cardBackArtStarted = true;
  const resultEl = byId('resultView');

  const fullTex = document.createElement('canvas');
  fullTex.width = 1440;
  fullTex.height = 2880;
  drawCardBack(fullTex, true);
  fullTex.toBlob((blob) => {
    if (!blob) {
      cardBackArtStarted = false;
      return;
    }
    resultEl.style.setProperty('--card-back-art', `url(${URL.createObjectURL(blob)})`);
  });

  // Dedicated aspect-matched frameless art for spread cards so the Earth stays a perfect circle.
  const spreadTex = document.createElement('canvas');
  spreadTex.width = 960;
  spreadTex.height = 1325;
  drawCardBack(spreadTex, false);
  spreadTex.toBlob((blob) => {
    if (!blob) return;
    resultEl.style.setProperty('--spread-back-art', `url(${URL.createObjectURL(blob)})`);
  });
}

export function renderCardStack(total: number, faceDown = false): void {
  const hasStack = total > 1;
  const behind = hasStack ? app.revealQueue.length : 0;
  cardStage.classList.toggle('with-stack', hasStack);
  cardStage.classList.toggle('stack-pending', hasStack && faceDown);
  if (!hasStack) {
    cardStage.style.removeProperty('--stack-overhang');
    cardStack.replaceChildren();
    return;
  }
  prepareCardBackArt();
  const stepX = Math.min(8, 28 / (total - 1));
  const stepY = Math.min(12, 40 / (total - 1));
  cardStage.style.setProperty('--stack-step-x', `${stepX}px`);
  cardStage.style.setProperty('--stack-step-y', `${stepY}px`);
  cardStage.style.setProperty('--stack-overhang', `${behind * stepY}px`);
  const sheets = Array.from({ length: behind }, (_, i) => {
    const sheet = document.createElement('div');
    sheet.className = 'stack-sheet';
    sheet.style.setProperty('--stack-depth', String(behind - i));
    return sheet;
  });
  cardStack.replaceChildren(...sheets);
}

export function updateAgain(source: ResultSource): void {
  const label = byId('againLabel');
  const dots = byId('againDots');
  const canReturnPrev = app.cardHistory.length > 0;
  byId('resultBack').style.visibility = !canReturnPrev && (source === 'home' || source === 'batch') ? 'hidden' : '';
  const multiCard = source === 'home' && app.revealTotal > 1;
  byId('againButton').classList.toggle('pack-progress', multiCard);
  const progressEl = byId('resultProgress');
  const stopBtn = byId('batchStopButton');
  if (stopBtn) stopBtn.hidden = !(source === 'batch' && app.batchOpening);
  if (source === 'batch') {
    const left = batchStockLeft(app.batchPackKey);
    progressEl.hidden = !app.batchOpening;
    if (app.batchOpening) progressEl.textContent = `×${left}`;
    label.textContent = '返回开包';
    dots.innerHTML = '';
    return;
  }
  progressEl.hidden = !multiCard;
  if (multiCard) {
    const shown = app.revealTotal - app.revealQueue.length;
    progressEl.textContent = `${shown} / ${app.revealTotal}`;
    label.textContent = app.revealQueue.length ? '下一张' : '下一包';
    dots.innerHTML = Array.from({ length: app.revealTotal }, (_, i) => `<i class="${i < shown ? 'on' : ''}"></i>`).join('');
    return;
  }
  label.textContent = '下一包';
  dots.innerHTML = '';
}

let contempSfxTimer: any = 0;
let eraSfxTimer: any = 0;

function renderContemporaries(p: Person): number {
  if (app.batchOpening || save.keys.length < 2) {
    contemporariesBox.hidden = true;
    contemporariesBox.innerHTML = '';
    views.result.classList.remove('has-contemporaries');
    return 0;
  }
  const matches = findContemporaries(p, save.keys, 4);
  const prevCard = app.cardHistory.length ? app.cardHistory[app.cardHistory.length - 1] : null;
  if (!matches.length && !prevCard) {
    contemporariesBox.hidden = true;
    contemporariesBox.innerHTML = '';
    views.result.classList.remove('has-contemporaries');
    return 0;
  }
  const lead = matches[0];
  const prevBanner = prevCard
    ? `<button type="button" class="contemp-back-pill" data-contemp-back><span class="contemp-back-arrow" aria-hidden="true">←</span><span>回到上一张</span><strong>${safe(nameOf(prevCard, save.nameOverrides))}</strong></button>`
    : '';
  contemporariesBox.innerHTML = `
    ${prevBanner}
    <div class="contemp-head">
      <div class="contemp-title-row">
        <span class="contemp-title">同时代相遇</span>
        ${matches.length ? `<span class="contemp-count">${matches.length} 人</span>` : ''}
      </div>
      ${
        lead
          ? `<p class="contemp-note">${calendar(lead.sampleYear)}，以下图鉴人物可能与 Ta 活在同一时代</p>`
          : ''
      }
    </div>
    ${
      matches.length
        ? `<div class="contemp-list" role="list">
            ${matches
              .map((m) => {
                const other = loadCollectedPerson(m.key);
                const grade = RARITIES[other.tier].key;
                const displayName = nameOf(other, save.nameOverrides);
                const metaParts = [safe(other.nation || other.place)];
                if (other.role) metaParts.push(safe(other.role));
                return `<button type="button" class="contemp-item rarity-frame ${grade}" data-open-contemporary="${m.key}" role="listitem">
                  <span class="contemp-thumb"><canvas width="112" height="60" data-contemp-canvas="${m.key}" aria-hidden="true"></canvas></span>
                  <span class="contemp-body">
                    <span class="contemp-name-row">
                      <span class="rarity ${grade}">${grade}</span>
                      <strong>${safe(displayName)}</strong>
                    </span>
                    <small class="contemp-sub">${metaParts.join(' · ')}</small>
                    <em class="contemp-overlap">同世约 ${m.overlapYears} 年${m.sameRegion ? ' · 同地区' : ''}</em>
                  </span>
                  <span class="contemp-chevron" aria-hidden="true">›</span>
                </button>`;
              })
              .join('')}
          </div>`
        : ''
    }
  `;
  contemporariesBox.hidden = false;
  views.result.classList.add('has-contemporaries');
  if (getLang() !== 'zh') trNode(contemporariesBox);

  contemporariesBox.querySelectorAll<HTMLCanvasElement>('canvas[data-contemp-canvas]').forEach((canvas) => {
    const key = canvas.dataset.contempCanvas;
    if (key) portrait(canvas, loadCollectedPerson(key));
  });
  return matches.length;
}

export function renderPerson(
  p: Person,
  source: ResultSource,
  animate = false,
  cue: SoundCue | null = null,
  preserveHistory = false,
): void {
  if (!preserveHistory) app.cardHistory = [];
  app.viewed = p;
  app.resultSource = source;
  {
    const owner = save.pastLives?.[personKey(p)];
    const line = byId('pastLine');
    line.hidden = !owner;
    line.textContent = owner ? owner + '的前世是：' : '';
  }
  endCeremony();
  const batch = source === 'batch';
  const quick = batch && p.tier < 3;
  const reveal = animate && !quick && !motion.matches;
  const shown = tagsPerRow();
  const tags =
    p.tags.slice(0, shown).map(tagMarkup).join('') +
    (p.tags.length > shown ? `<button class="ability-more" data-more-tags>查看更多<b>${p.tags.length}</b></button>` : '');
  const lifeKnown = p.life !== null;
  const lifeTier = lifespanTier(p.life);
  const lifeRarity = RARITIES[lifeTier].key;
  const origin = birthplaceMarkup(p) + (p.era ? ` · <span>${safe(p.era)}</span>` : '');
  const role = p.role ? ' · ' + safe(p.role) : '';
  const grade = RARITIES[p.tier].key;
  cardStage.className = 'card-stage ' + grade + (reveal ? '' : ' lit') + (quick ? ' batch-rarity' : '');
  card.className = `card rarity-frame ${grade}${rubbingFrameClass(p)}${reveal ? ' hold' : ''}${quick ? ' batch-flip' : ''}`;
  renderCardStack(source === 'home' && app.revealTotal > 1 ? app.revealTotal : 0, reveal);
  card.innerHTML = `<div class="card-body">${[1, 2, 3].map((z) => `<i class="edge" style="--z:-${z}px"></i>`).join('')}${reveal && p.tier ? '<div class="card-back" aria-hidden="true"></div>' : ''}<div class="card-inner">${reveal && p.tier === 4 ? '<div class="foil-skin" aria-hidden="true"><i></i></div>' : ''}${p.tier === 3 ? `<div class="twinkles" aria-hidden="true">${'<i></i>'.repeat(11)}</div>` : ''}${p.tier === 4 ? `<div class="ur-motes" aria-hidden="true">${UR_MOTES}</div>` : ''}<div class="portrait"><canvas width="672" height="352" aria-hidden="true"></canvas><div class="portrait-meta">${serial(p)}</div>${cardRubbingButton(p)}</div>
    <div class="record"><div class="record-content"><div class="name-row"><span class="rarity name-grade ${grade}">${grade}</span><h2 id="personName" tabindex="-1">${safe(nameOf(p, save.nameOverrides))}</h2><button type="button" class="card-score" data-score-rank title="综合评分 · 点击查看全人类排名" aria-label="综合评分 ${p.score} 分，查看卡片排名"><small class="score-cap">评分</small><b>${p.score}</b></button>${cardScoreBonusButton(p)}</div><p class="origin"><span>${birthLabel(p)}出生</span> · ${origin}<br>${calendar(p.year)} · ${p.female ? '女' : '男'}${role}</p>
    <dl class="life"><div><dt>抽到时</dt><dd>${formatAge(p.age)}</dd></div><div><dt>还能活</dt><dd>${lifeKnown ? formatRemaining(p.remaining!) : '—'}</dd></div><div class="life-span ${lifeTier ? 'rare-life ' + lifeRarity : ''}"><dt><button type="button" class="life-rank-trigger" data-life-rank aria-label="一生寿命，查看寿命排名">一生寿命${badge(lifeTier)}</button></dt><dd>${lifeKnown ? formatAge(p.life!) : '未详'}</dd></div></dl>
    ${lifeKnown ? `<div class="life-line ${lifeTier ? lifeRarity : ''}" role="progressbar" aria-label="已度过的寿命" aria-valuenow="${Math.round((100 * p.age) / p.life!)}"><i style="width:${((100 * p.age) / p.life!).toFixed(2)}%"></i></div>` : ''}
    ${
      p.wish
        ? `<p class="wish${matchesWishTheme(p, save.wishFocus) ? ' is-resonated' : ''}"><b>此时的愿望${
            matchesWishTheme(p, save.wishFocus)
              ? `<span class="wish-res-tag">心愿共鸣 · ${safe(getWishTheme(save.wishFocus)?.name ?? '')}</span>`
              : ''
          }</b>「${safe(p.wish)}」</p>`
        : ''
    }
    ${radarMarkup(p.attributes)}
    <div class="tags-heading"><strong>天赋</strong></div>${tags ? `<div class="tag-row${shown === 2 ? ' two' : ''}">${tags}</div>` : `<p class="no-rare">无</p>`}</div></div></div></div>`;
  if (getLang() !== 'zh') trNode(card);
  if (source==='home' && animate && !app.revealQueue.length && app.packMessage) {
    const message=document.createElement('strong');
    message.className='pack-discovery';
    message.textContent=app.packMessage;
    card.querySelector('.card-inner')?.append(message);
    app.packMessage='';
  }
  if (reveal && p.tier) prepareCardBackArt();
  const portraitBox = card.querySelector('.portrait')!;
  const baseCanvas = portraitBox.querySelector('canvas')!;
  portrait(baseCanvas, p);
  byId('resultBackLabel').textContent = app.cardHistory.length
    ? '返回上一张'
    : source === 'binder'
      ? '返回图鉴'
      : source === 'spread'
        ? '返回总览'
        : source === 'social'
          ? '返回对方档案'
          : source === 'gift'
            ? '返回'
            : '返回开包';
  updateAgain(source);
  const giftBanner = document.getElementById('giftFromBanner');
  if (giftBanner) {
    if (source === 'gift' && app.giftFromMeta && !app.cardHistory.length) {
      const gm = app.giftFromMeta;
      giftBanner.innerHTML = `<span class="px-avatar-frame px-avatar-frame--xs">${renderPixelAvatarSvg(gm.senderAvatarKey, gm.senderName, { alt: gm.senderName })}</span><span class="gfb-text"><strong>来自 ${safe(gm.senderName)} 的赠礼</strong>${gm.message ? `<em>「${safe(gm.message)}」</em>` : ''}</span>`;
      giftBanner.hidden = false;
      if (getLang() !== 'zh') trNode(giftBanner);
    } else {
      giftBanner.hidden = true;
      giftBanner.innerHTML = '';
      if (source !== 'gift') app.giftFromMeta = null;
    }
  }
  ctaRow.hidden =
    source === 'binder' ||
    source === 'gift' ||
    source === 'spread' ||
    source === 'social' ||
    app.batchOpening ||
    app.cardHistory.length > 0;
  card.inert = app.batchOpening;
  const favBtn = byId('favoriteButton') as HTMLButtonElement;
  favBtn.disabled = app.batchOpening || source === 'social';
  favBtn.hidden = source === 'social';
  const pKey = personKey(p);
  const showShareRow =
    (source === 'binder' || source === 'spread' || (source === 'home' && !app.batchOpening)) && !isNamesakeCard(pKey);
  byId('shareRow').hidden = !showShareRow;
  const sendFriendBtn = document.getElementById('sendFriendButton') as HTMLButtonElement | null;
  if (sendFriendBtn) {
    const canSendOnline =
      showShareRow &&
      getCachedRuntimeConfig().features.social &&
      Boolean(getAuthState().user) &&
      !isGifted(pKey);
    sendFriendBtn.hidden = !canSendOnline;
    if (canSendOnline) {
      sendFriendBtn.innerHTML = `${icon('gift')}<span>赠送给好友</span>`;
      if (getLang() !== 'zh') trNode(sendFriendBtn);
    }
  }
  clearTimeout(contempSfxTimer);
  contempSfxTimer = 0;
  clearTimeout(eraSfxTimer);
  eraSfxTimer = 0;
  const contempCount = source === 'social' ? 0 : renderContemporaries(p);
  if (source === 'social') {
    contemporariesBox.hidden = true;
    contemporariesBox.innerHTML = '';
    views.result.classList.remove('has-contemporaries');
  }
  favoriteState();
  counters();
  show('result');
  fitCardText();
  if (!app.batchOpening) byId('personName').focus({ preventScroll: true });
  setupTwinkles();
  ctaRow.classList.toggle('waiting', reveal);
  const playEraSignature = (p.historical || p.tier >= 2) && !app.batchOpening && !batch;
  if (playEraSignature) {
    const fast = isFastMode();
    const eraDelay = !reveal ? 55 : p.tier >= 3 ? 980 : p.tier === 2 ? (fast ? 340 : 620) : fast ? 180 : 320;
    const cultureIdx = cultureSoundIndex(p);
    eraSfxTimer = setTimeout(() => {
      eraSfxTimer = 0;
      if (app.screen === 'result' && app.viewed === p && !app.batchOpening) {
        sfx('eraCue', cultureIdx);
      }
    }, eraDelay);
  }
  if (contempCount > 0 && !app.batchOpening && !batch && !preserveHistory) {
    const fast = isFastMode();
    const baseDelay = !reveal ? 140 : p.tier >= 3 ? 1350 : p.tier === 2 ? (fast ? 440 : 780) : fast ? 240 : 420;
    const delay = playEraSignature ? baseDelay + 340 : baseDelay;
    contempSfxTimer = setTimeout(() => {
      contempSfxTimer = 0;
      if (app.screen === 'result' && app.viewed === p && !app.batchOpening && !contemporariesBox.hidden) {
        sfx('contemporaryEncounter', contempCount, null, { pan: panFromElement(contemporariesBox) });
      }
    }, delay);
  }
  if (reveal) ceremony(p, cue);
  else if (batch && cue) {
    if (quick) batchRarityParticles(p.tier);
    sfx('reveal', p.tier, cue);
    app.hooks.waitForBatchCue(cue);
    app.hooks.batchVisualFinished(cue, true);
  } else if (quick) {
    batchRarityParticles(p.tier);
  } else if (source === 'home' && !app.revealQueue.length) {
    app.hooks.checkTrophies();
  }
}

let lentBox: HTMLElement | null = null;
export function startLenticular(box: Element): void {
  const first = !lentBox;
  lentBox = box as HTMLElement;
  if (!first) return;
  const step = () => {
    if (!lentBox?.isConnected || app.screen !== 'result') {
      lentBox = null;
      return;
    }
    const body = lentBox.closest('.card-body');
    const mx = body ? parseFloat(getComputedStyle(body).getPropertyValue('--mx')) : NaN;
    const t = Number.isFinite(mx) ? clamp((105 - mx) / 85, 0, 1) : 0;
    lentBox.style.setProperty('--lt', t.toFixed(3));
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

let restTimer: any = 0;
let tiltRect: DOMRect | null = null;
let tiltRaf = 0;
let tiltPoint: { x: number; y: number } | null = null;

function flushTilt(): void {
  tiltRaf = 0;
  if (!tiltPoint) return;
  const bounds = tiltRect ?? (tiltRect = card.getBoundingClientRect());
  if (!bounds.width || !bounds.height) return;
  const x = clamp((tiltPoint.x - bounds.x) / bounds.width, 0, 1);
  const y = clamp((tiltPoint.y - bounds.y) / bounds.height, 0, 1);
  clearTimeout(restTimer);
  card.classList.remove('rest');
  card.classList.add('tilting');
  card.style.setProperty('--ry', ((x - 0.5) * 13).toFixed(2) + 'deg');
  card.style.setProperty('--rx', ((0.5 - y) * 8).toFixed(2) + 'deg');
  card.style.setProperty('--mx', (120 - x * 150).toFixed(1) + '%');
}

function tiltCard(event: PointerEvent): void {
  tiltPoint = { x: event.clientX, y: event.clientY };
  if (!tiltRaf) tiltRaf = requestAnimationFrame(flushTilt);
}

function resetTilt(): void {
  tiltRect = null;
  tiltPoint = null;
  if (tiltRaf) {
    cancelAnimationFrame(tiltRaf);
    tiltRaf = 0;
  }
  if (!card.classList.contains('tilting')) return;
  card.classList.remove('tilting');
  card.classList.add('rest');
  for (const name of ['--rx', '--ry', '--mx']) card.style.removeProperty(name);
  clearTimeout(restTimer);
  restTimer = setTimeout(() => card.classList.remove('rest'), 460);
}

export function canAdvanceResult(): boolean {
  return (
    app.screen === 'result' &&
    !app.hooks.isSpreadActive() &&
    app.resultSource !== 'binder' &&
    app.resultSource !== 'spread' &&
    app.resultSource !== 'social' &&
    app.resultSource !== 'gift' &&
    app.cardHistory.length === 0 &&
    !app.batchOpening &&
    !getDialog().open &&
    !ctaRow.classList.contains('waiting') &&
    !cardStage.classList.contains('advancing')
  );
}

function resetCardSwipe(settle = false): void {
  card.classList.toggle('swipe-reset', settle);
  card.classList.remove('swiping');
  for (const property of ['--swipe-x', '--swipe-y', '--swipe-angle']) card.style.removeProperty(property);
}

export async function advanceResult(direction = -1): Promise<void> {
  if (!canAdvanceResult()) return;
  if (!app.revealQueue.length && app.resultSource !== 'home') {
    sfx('tick');
    app.hooks.prepareNext();
    return;
  }
  cardStage.classList.add('advancing');
  sfx(app.revealQueue.length ? 'flip' : 'tick');
  try {
    if (!motion.matches && typeof card.animate === 'function') {
      const start = getComputedStyle(card).transform;
      const exit = (direction * (innerWidth + card.offsetWidth)) / 2;
      const slide = card.animate(
        [
          { transform: start, opacity: 1 },
          { transform: `translate3d(${exit}px,16px,0) rotate(${direction * 13}deg)`, opacity: 0 },
        ],
        { duration: isFastMode() ? 110 : 220, easing: 'cubic-bezier(.18,.65,.37,1)', fill: 'forwards' },
      );
      try {
        await slide.finished;
      } catch {
      } finally {
        slide.cancel();
      }
    }
  } finally {
    resetCardSwipe();
    cardStage.classList.remove('advancing');
    if (app.screen === 'result') {
      if (app.revealQueue.length) {
        const nextPerson = app.revealQueue.shift() as any as Person;
        renderPerson(nextPerson, 'home', true);
      } else {
        app.hooks.prepareNext();
      }
    }
  }
}

function cardTarget(event: MouseEvent): Element {
  const el = event.target as Element;
  if (el.closest('button')) return el;
  const x = event.clientX;
  const y = event.clientY;
  let best: Element | null = null;
  let area = Infinity;
  for (const button of Array.from(card.querySelectorAll('button'))) {
    const r = button.getBoundingClientRect();
    if (x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 3 && y <= r.bottom + 3 && r.width * r.height < area) {
      best = button;
      area = r.width * r.height;
    }
  }
  return best ?? el;
}

export function bindCardViewEvents(showBinderFn: () => void): void {
  app.hooks.renderPerson = renderPerson;
  app.hooks.startLenticular = startLenticular;

  if (typeof ResizeObserver === 'function')
    new ResizeObserver(() => {
      tiltRect = null;
      fitCardText();
    }).observe(card);
  else addEventListener('resize', () => {
    tiltRect = null;
    fitCardText();
  });
  document.fonts?.addEventListener('loadingdone', fitCardText);

  card.addEventListener('pointerenter', () => {
    if (!mobileRender && !motion.matches) tiltRect = card.getBoundingClientRect();
  });
  card.addEventListener('pointermove', (event) => {
    if (!mobileRender && !motion.matches && app.screen === 'result' && !event.buttons && !cardStage.classList.contains('advancing')) {
      tiltCard(event);
    }
  });
  for (const type of ['pointerleave', 'pointerup', 'pointercancel']) card.addEventListener(type, resetTilt);

  card.addEventListener('click', (event) => {
    if (app.batchOpening) return;
    const target = cardTarget(event);
    if (target.closest('[data-more-tags]')) {
      allTags();
      return;
    }
    if (target.closest('[data-score-rank]') && app.viewed) {
      cardScoreDetails(app.viewed);
      return;
    }
    if (target.closest('[data-life-rank]') && app.viewed) {
      lifeDetails(app.viewed);
      return;
    }
    if (target.closest('[data-rubbing-info]') && app.viewed) {
      showRubbingInfo(app.viewed);
      return;
    }
    const tag = target.closest<HTMLElement>('[data-ability]');
    if (tag) abilityDetails(Number(tag.dataset.ability));
    const attribute = target.closest<HTMLElement>('[data-attribute]');
    if (attribute) attributeDetails(Number(attribute.dataset.attribute));
  });

  byId('againButton').addEventListener('click', () => advanceResult());
  contemporariesBox.addEventListener('click', (event) => {
    const target = event.target as Element;
    if (target.closest('[data-contemp-back]')) {
      const prev = app.cardHistory.pop();
      if (prev) {
        sfx('timeJump', -1);
        renderPerson(prev, app.resultSource, false, null, true);
      }
      return;
    }
    const item = target.closest<HTMLButtonElement>('[data-open-contemporary]');
    if (!item || app.batchOpening) return;
    const key = item.dataset.openContemporary!;
    if (app.viewed) app.cardHistory.push(app.viewed);
    sfx('timeJump', 1, null, { pan: panFromElement(item) });
    const keepSource =
      app.resultSource === 'binder' || app.resultSource === 'spread' || app.resultSource === 'gift'
        ? app.resultSource
        : 'home';
    renderPerson(loadCollectedPerson(key), keepSource, false, null, true);
  });
  byId('sendFriendButton')?.addEventListener('click', () => {
    if (!app.viewed) return;
    app.hooks.openSendCardToFriend(personKey(app.viewed));
  });

  byId('resultBack').addEventListener('click', () => {
    if (app.cardHistory.length) {
      sfx('timeJump', -1);
      const prev = app.cardHistory.pop()!;
      renderPerson(prev, app.resultSource, false, null, true);
      return;
    }
    sfx('nav');
    if (app.resultSource === 'social') {
      const ret = app.socialPreviewReturn;
      app.socialPreviewReturn = null;
      if (getCachedRuntimeConfig().features.leaderboard) {
        app.hooks.showLeaderboard();
      } else {
        app.hooks.prepareNext();
      }
      ret?.();
      return;
    }
    if (app.resultSource === 'binder') showBinderFn();
    else if (app.resultSource === 'spread') app.hooks.restoreSpread();
    else {
      app.giftFromMeta = null;
      app.hooks.prepareNext();
    }
  });

  // Horizontal card swipe
  const view = views.result;
  let gesture: { id: number; x: number; y: number; horizontal: boolean } | null = null;
  let blockClickUntil = 0;
  view.addEventListener(
    'pointerdown',
    (e) => {
      if (!e.isPrimary || e.button !== 0 || !canAdvanceResult()) return;
      if ((e.target as Element).closest('#contemporariesBox')) return;
      blockClickUntil = 0;
      resetCardSwipe();
      gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, horizontal: false };
    },
    { passive: true },
  );
  window.addEventListener(
    'pointermove',
    (e) => {
      if (gesture?.id !== e.pointerId) return;
      const dx = e.clientX - gesture.x;
      const dy = e.clientY - gesture.y;
      if (!gesture.horizontal) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 9) return;
        if (Math.abs(dx) <= Math.abs(dy) * 1.25) {
          gesture = null;
          return;
        }
        gesture.horizontal = true;
      }
      if (motion.matches) return;
      card.classList.add('swiping');
      card.style.setProperty('--swipe-x', `${dx}px`);
      card.style.setProperty('--swipe-y', `${dy * 0.25}px`);
      card.style.setProperty('--swipe-angle', `${clamp(dx * 0.075, -12, 12)}deg`);
    },
    { passive: true },
  );
  const endSwipe = (e: PointerEvent) => {
    if (gesture?.id !== e.pointerId) return;
    const { x, y, horizontal } = gesture;
    const dx = e.clientX - x;
    const dy = e.clientY - y;
    gesture = null;
    const horizontalRelease = e.type === 'pointerup' && Math.abs(dx) > Math.abs(dy) * 1.5;
    if (horizontal || (horizontalRelease && Math.abs(dx) > 50)) blockClickUntil = performance.now() + 400;
    if (horizontalRelease && Math.abs(dx) > 50 && canAdvanceResult()) advanceResult(Math.sign(dx));
    else resetCardSwipe(horizontal);
  };
  window.addEventListener('pointerup', endSwipe, { passive: true });
  window.addEventListener('pointercancel', endSwipe, { passive: true });
  view.addEventListener(
    'click',
    (e) => {
      if (e.detail && performance.now() < blockClickUntil) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true,
  );
}
