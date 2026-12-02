import type { MarketState } from '@/types/game';
import {
  BASE_GIFT,
  BASE_GIFT_N,
  MARKET_FREE,
  SHELF_INTERVAL,
  SHELF_TIER,
  packKind,
  shelfOf,
} from '@/data/packs';
import { baseLeft, goldNeed, goldTaken, shelfSlot } from '@/core/progression';
import { marketState, save, storeSave } from '@/core/store';
import { sfx } from '@/render/audio';
import { mountMiniPack, unmountMiniPack } from '@/render/pack3d';
import { floatDots } from '@/render/effects';
import { app, byId } from '@/ui/appContext';
import { show } from '@/ui/views';

const FREE_CLAIM_LABEL = '免费领取<i class="entry-badge" aria-hidden="true">1</i>';
let marketTimer: any = 0;

export function updateMarketDot(): void {
  const m = marketState();
  const free = (goldTaken(m, save.level.lv) ? 0 : 1) + (baseLeft(m) ? 0 : 1) + m.offers.length - m.claimed.length;
  const button = byId('marketButton');
  let badge = button.querySelector<HTMLElement>('.entry-badge');
  if (!badge) {
    badge = document.createElement('i');
    badge.className = 'entry-badge';
    button.querySelector('.entry-icon')!.appendChild(badge);
  }
  badge.textContent = String(free);
  badge.hidden = !free;
  button.classList.toggle('nudge', free > 0);
}

function renderBaseOffer(): void {
  const left = baseLeft(marketState());
  let box = byId('baseOffer');
  if (!box) {
    box = document.createElement('div');
    box.id = 'baseOffer';
    byId('marketFree').after(box);
  }
  const oldCanvas = box.querySelector('canvas');
  if (oldCanvas) unmountMiniPack(oldCanvas);
  box.className = 'offer free base' + (left ? ' taken' : '');
  box.innerHTML = `<div class="offer-pack"><canvas data-mini="${BASE_GIFT}" aria-hidden="true"></canvas></div><div class="free-side"><div class="offer-name">${packKind(BASE_GIFT).name}<span> ×${BASE_GIFT_N}</span></div><p class="market-timer free-timer" id="baseTimer">${left ? '' : '&nbsp;'}</p><button type="button" class="claim" data-base ${left ? 'disabled' : ''}>${left ? '已领取' : FREE_CLAIM_LABEL}</button></div>`;
  mountMiniPack(box.querySelector('canvas'), BASE_GIFT, 1.1, 0.05);
}

function tickMarket(): void {
  const now = Date.now();
  const m = marketState(now);
  if (byId('marketGrid').dataset.slot !== m.slot) {
    renderMarket(m);
    return;
  }
  const shelfEnd = (shelfSlot(now) + 1) * SHELF_INTERVAL;
  const pad = (s: number) => [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((v) => String(v).padStart(2, '0')).join(':');
  byId('marketTimer').innerHTML = `货架重置 <b>${pad(Math.ceil((shelfEnd - now) / 1000))}</b>`;
  const left = baseLeft(m);
  const box = byId('baseOffer');
  if (box && box.classList.contains('taken') !== left > 0) renderBaseOffer();
  else if (left) byId('baseTimer').innerHTML = `重置 <b>${pad(Math.ceil(left / 1000))}</b>`;
}

export function renderMarket(state: MarketState = marketState()): void {
  const gold = goldTaken(state, save.level.lv);
  const free = byId('marketFree');
  const grid = byId('marketGrid');
  free.querySelectorAll('canvas').forEach(unmountMiniPack);
  grid.querySelectorAll('canvas').forEach(unmountMiniPack);
  free.innerHTML = `<div class="offer free famous-offer${gold ? ' locked' : ''}"><div class="offer-pack"><canvas data-mini="${MARKET_FREE}" aria-hidden="true"></canvas></div><div class="free-side"><div class="offer-name">${packKind(MARKET_FREE).name}</div><p class="market-timer free-timer" id="freeTimer">${goldNeed(state)}级可免费领取</p><button type="button" class="claim" data-free ${gold ? 'disabled' : ''}>${FREE_CLAIM_LABEL}</button></div></div>`;
  mountMiniPack(free.querySelector('canvas'), MARKET_FREE, 0.4, -0.05);
  renderBaseOffer();
  grid.dataset.slot = state.slot;
  grid.innerHTML = state.offers
    .map((key, i) => {
      const taken = state.claimed.includes(i);
      const kind = packKind(key);
      return `<div class="offer shelf-${shelfOf(key)}${kind.famous ? ' famous-offer' : ''}${taken ? ' taken' : ''}" style="--i:${i}"><div class="offer-pack"><canvas data-mini="${key}" aria-hidden="true"></canvas></div><div class="offer-name">${kind.name}</div><button type="button" class="claim" data-claim="${i}" ${taken ? 'disabled' : ''}>${taken ? '已领取' : '领取'}</button></div>`;
    })
    .join('');
  grid.querySelectorAll<HTMLCanvasElement>('[data-mini]').forEach((c, i) => mountMiniPack(c, c.dataset.mini, i * 1.3, i % 2 ? 0.06 : -0.06));
  tickMarket();
  updateMarketDot();
}

function animateMarketClaim(button: Element, tier: number): Element {
  const offer = button.closest('.offer')!;
  offer.classList.add('claiming');
  const r = offer.querySelector('.offer-pack')!.getBoundingClientRect();
  floatDots(r.x + r.width / 2, r.y + r.height / 2, tier, 26, r.width * 0.4);
  return offer;
}

function claimGoldPack(button: HTMLButtonElement, state: MarketState): void {
  if (goldTaken(state, save.level.lv)) return;
  state.goldClaimLevel = goldNeed(state);
  save.packs[MARKET_FREE] = (save.packs[MARKET_FREE] ?? 0) + 1;
  storeSave();
  sfx('claim');
  app.hooks.trophyBump('market');
  const offer = animateMarketClaim(button, SHELF_TIER.gold);
  button.disabled = true;
  byId('freeTimer').textContent = goldNeed(state) + '级可免费领取';
  setTimeout(() => {
    offer.classList.remove('claiming');
    const locked = goldTaken(state, save.level.lv);
    offer.classList.toggle('locked', locked);
    button.disabled = locked;
  }, 520);
  updateMarketDot();
}

export function showMarket(): void {
  if (app.opening || app.batchOpening || app.chestBusy || app.screen === 'market') return;
  sfx('nav');
  renderMarket();
  show('market');
  clearInterval(marketTimer);
  marketTimer = setInterval(() => {
    if (app.screen === 'market') tickMarket();
    else clearInterval(marketTimer);
  }, 1000);
}

export function bindMarketEvents(): void {
  app.hooks.renderMarket = () => renderMarket();
  app.hooks.updateMarketDot = updateMarketDot;

  setInterval(() => {
    if (app.screen === 'home') updateMarketDot();
  }, 60000);

  byId('marketButton').addEventListener('click', showMarket);
  byId('marketView').addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('[data-claim],[data-free],[data-base]');
    if (!button || button.disabled) return;
    const state = marketState();
    if ('free' in button.dataset) {
      claimGoldPack(button, state);
      return;
    }
    if ('base' in button.dataset) {
      if (baseLeft(state)) return;
      state.baseAt = Date.now();
      save.packs[BASE_GIFT] = (save.packs[BASE_GIFT] ?? 0) + BASE_GIFT_N;
      storeSave();
      sfx('claim');
      app.hooks.trophyBump('market');
      const offer = animateMarketClaim(button, 0);
      button.disabled = true;
      button.textContent = '已领取';
      setTimeout(() => {
        offer.classList.add('taken');
        tickMarket();
      }, 520);
      updateMarketDot();
      return;
    }
    if (button.closest<HTMLElement>('#marketGrid')?.dataset.slot !== state.slot) {
      renderMarket(state);
      return;
    }
    const i = Number(button.dataset.claim);
    const key = state.offers[i];
    if (!key || state.claimed.includes(i)) return;
    state.claimed.push(i);
    const k = key.split(':')[0];
    if ((k === 'past' || k === 'namesake') && !save.freeUsed.includes(k)) save.freeUsed.push(k);
    save.packs[key] = (save.packs[key] ?? 0) + 1;
    storeSave();
    sfx('claim');
    app.hooks.trophyBump('market');
    const offer = animateMarketClaim(button, SHELF_TIER[shelfOf(key)] ?? 0);
    button.disabled = true;
    button.textContent = '已领取';
    setTimeout(() => offer.classList.add('taken'), 520);
    updateMarketDot();
  });
}
