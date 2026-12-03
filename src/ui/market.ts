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
import {
  PICK3_SLOT_TAGS,
  packDisplayName,
  packTierOfKey,
} from '@/core/gameplay';
import { getLang } from '@/core/i18n';
import { safe } from '@/core/person';
import { marketChoiceState, marketState, save, storeSave } from '@/core/store';
import { panFromElement, sfx } from '@/render/audio';
import { icon } from '@/render/icons';
import { mountMiniPack, unmountMiniPack } from '@/render/pack3d';
import { VIVID_TIER_COLORS, floatDots, ripples } from '@/render/effects';
import { app, byId } from '@/ui/appContext';
import { renderStatPill, setRegionHtml } from '@/ui/components';
import { trNode } from '@/ui/i18nDom';
import { flyPacksToOpen, type PackFlightItem } from '@/ui/packTransfer';
import { show } from '@/ui/views';

const FREE_CLAIM_LABEL = '免费领取<i class="entry-badge" aria-hidden="true">1</i>';
let marketTimer: any = 0;

function goldClaimableCount(m: MarketState, lv: number): number {
  if (goldTaken(m, lv)) return 0;
  return Math.floor((lv - goldNeed(m)) / 10) + 1;
}

function autoClaimableCount(): number {
  const m = marketState();
  return goldClaimableCount(m, save.level.lv) + (baseLeft(m) ? 0 : 1) + m.offers.length - m.claimed.length;
}

export function marketFreeCount(): number {
  const choice = marketChoiceState();
  return autoClaimableCount() + (choice.picked === null ? 1 : 0);
}

export function updateMarketDot(): void {
  const free = marketFreeCount();
  const autoFree = autoClaimableCount();
  const button = byId('marketButton');
  let badge = button.querySelector<HTMLElement>('.entry-badge');
  if (!badge) {
    badge = document.createElement('i');
    badge.className = 'entry-badge';
    badge.setAttribute('aria-hidden', 'true');
    button.querySelector('.entry-icon')!.appendChild(badge);
  }
  badge.setAttribute('aria-hidden', 'true');
  badge.textContent = String(free);
  badge.hidden = !free;
  button.classList.toggle('nudge', free > 0);
  button.setAttribute('aria-label', free > 0 ? `市场（${free} 项可领取）` : '市场');
  const summaryEl = document.getElementById('marketSummary');
  setRegionHtml(
    summaryEl,
    autoFree > 0
      ? `<button type="button" class="market-claim-all" id="marketClaimAll" data-claim-all><span class="market-claim-all-icon" aria-hidden="true">${icon('sparkle')}</span><span>一键领取</span><b>${autoFree}</b></button>`
      : free > 0
        ? `<button type="button" class="market-claim-all market-claim-all--pick3" data-scroll-pick3><span class="market-claim-all-icon" aria-hidden="true">${icon('star')}</span><span>三选一待选</span><b>1</b></button>`
        : renderStatPill({ icon: 'star', label: '全部已领', value: '✓', tone: 'mint' }),
  );
  if (app.screen === 'home') app.hooks.updateEmptyStockGuide();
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

function formatHms(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
}

function tickMarket(): void {
  const now = Date.now();
  const m = marketState(now);
  if (byId('marketGrid').dataset.slot !== m.slot) {
    renderMarket(m);
    return;
  }
  const shelfEnd = (shelfSlot(now) + 1) * SHELF_INTERVAL;
  const shelfLeftStr = formatHms((shelfEnd - now) / 1000);
  byId('marketTimer').innerHTML = `货架重置 <b>${shelfLeftStr}</b>`;
  const pick3Timer = document.getElementById('pick3Timer');
  if (pick3Timer && pick3Timer.textContent !== shelfLeftStr) {
    pick3Timer.textContent = shelfLeftStr;
  }
  const left = baseLeft(m);
  const box = byId('baseOffer');
  if (box && box.classList.contains('taken') !== left > 0) renderBaseOffer();
  else if (left) byId('baseTimer').innerHTML = `重置 <b>${formatHms(left / 1000)}</b>`;
}

function renderMarketExtras(): void {
  const host = document.getElementById('marketExtras');
  if (!host) return;
  host.querySelectorAll('canvas').forEach(unmountMiniPack);

  const now = Date.now();
  const choice = marketChoiceState(now);
  const picked = choice.picked;
  const shelfEnd = (shelfSlot(now) + 1) * SHELF_INTERVAL;
  const countdown = formatHms((shelfEnd - now) / 1000);

  host.innerHTML = `
    <div class="market-extra-block market-pick3-block">
      <div class="meb-head">
        <div>
          <h3 class="meb-title">精选三选一 <span class="meb-badge${picked === null ? ' is-ready' : ''}">${picked === null ? '本轮可选 1 包' : '本轮已选择 ✓'}</span></h3>
          <p class="meb-sub">每 15 分钟随货架同步刷新，在国家稀有、时代主题与高阶名人之间权衡其一</p>
        </div>
        <span class="pick3-timer" aria-live="off"><span class="pick3-timer-icon" aria-hidden="true">${icon('clock')}</span><span>下轮刷新</span><b id="pick3Timer">${countdown}</b></span>
      </div>
      <div class="pick3-grid" role="list">
        ${choice.options
          .map((key, idx) => {
            const isPicked = picked === idx;
            const lockedOut = picked !== null && !isPicked;
            const shelf = shelfOf(key);
            const name = packDisplayName(key);
            return `<div class="offer pick3-card shelf-${shelf}${isPicked ? ' is-picked' : ''}${lockedOut ? ' taken is-passed' : ''}" role="listitem">
              <span class="pick3-tag">${PICK3_SLOT_TAGS[idx]}</span>
              <div class="offer-pack"><canvas data-mini="${key}" aria-hidden="true"></canvas></div>
              <div class="offer-name">${safe(name)}</div>
              <button type="button" class="claim" data-pick3="${idx}" ${picked !== null ? 'disabled' : ''}>${isPicked ? '已选择 ✓' : lockedOut ? '已错过' : '选这一包'}</button>
            </div>`;
          })
          .join('')}
      </div>
    </div>
  `;

  if (getLang() !== 'zh') trNode(host);
  host.querySelectorAll<HTMLCanvasElement>('[data-mini]').forEach((c, i) => {
    mountMiniPack(c, c.dataset.mini, 0.7 + i * 1.1, i % 2 ? 0.05 : -0.05);
  });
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
  renderMarketExtras();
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
  sfx('claim', SHELF_TIER.gold, null, { pan: panFromElement(button) });
  app.hooks.trophyBump('market');
  const offer = animateMarketClaim(button, SHELF_TIER.gold);
  flyPacksToOpen([{ packKey: MARKET_FREE, sourceEl: button, count: 1, tier: SHELF_TIER.gold }]);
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

function claimAllMarket(trigger: HTMLButtonElement): void {
  const state = marketState();
  const grid = byId('marketGrid');
  if (grid.dataset.slot !== state.slot) {
    renderMarket(state);
    return;
  }

  const fxQueue: Array<{ button: HTMLButtonElement; tier: number; kind: 'gold' | 'base' | 'shelf' }> = [];
  const flightItems: PackFlightItem[] = [];
  let totalClaimed = 0;

  // 1. Claim all unlocked Golden Celebrity Pack level milestones
  let goldClaimed = 0;
  while (!goldTaken(state, save.level.lv)) {
    state.goldClaimLevel = goldNeed(state);
    save.packs[MARKET_FREE] = (save.packs[MARKET_FREE] ?? 0) + 1;
    goldClaimed++;
    totalClaimed++;
  }
  if (goldClaimed > 0) {
    const goldBtn = byId('marketFree').querySelector<HTMLButtonElement>('[data-free]');
    if (goldBtn) {
      goldBtn.disabled = true;
      byId('freeTimer').textContent = goldNeed(state) + '级可免费领取';
      fxQueue.push({ button: goldBtn, tier: SHELF_TIER.gold, kind: 'gold' });
      flightItems.push({ packKey: MARKET_FREE, sourceEl: goldBtn, count: goldClaimed, tier: SHELF_TIER.gold });
    }
  }

  // 2. Claim free Basic Pack bundle if ready
  if (!baseLeft(state)) {
    state.baseAt = Date.now();
    save.packs[BASE_GIFT] = (save.packs[BASE_GIFT] ?? 0) + BASE_GIFT_N;
    totalClaimed++;
    const baseBtn = document.querySelector<HTMLButtonElement>('#baseOffer [data-base]');
    if (baseBtn) {
      baseBtn.disabled = true;
      baseBtn.textContent = '已领取';
      fxQueue.push({ button: baseBtn, tier: 0, kind: 'base' });
      flightItems.push({ packKey: BASE_GIFT, sourceEl: baseBtn, count: BASE_GIFT_N, tier: 0 });
    }
  }

  // 3. Claim all remaining regular shelf offers
  state.offers.forEach((key, i) => {
    if (!key || state.claimed.includes(i)) return;
    state.claimed.push(i);
    const k = key.split(':')[0];
    if ((k === 'past' || k === 'namesake') && !save.freeUsed.includes(k)) save.freeUsed.push(k);
    save.packs[key] = (save.packs[key] ?? 0) + 1;
    totalClaimed++;
    const btn = grid.querySelector<HTMLButtonElement>(`[data-claim="${i}"]`);
    if (btn) {
      const shelfTier = SHELF_TIER[shelfOf(key)] ?? 0;
      btn.disabled = true;
      btn.textContent = '已领取';
      fxQueue.push({ button: btn, tier: shelfTier, kind: 'shelf' });
      flightItems.push({ packKey: key, sourceEl: btn, count: 1, tier: shelfTier });
    }
  });

  if (!totalClaimed) {
    updateMarketDot();
    return;
  }

  trigger.disabled = true;
  storeSave();
  const maxTier = Math.max(0, ...fxQueue.map((item) => item.tier));
  sfx('claim', maxTier, null, { pan: panFromElement(fxQueue[0]?.button) });
  for (let i = 0; i < totalClaimed; i++) {
    app.hooks.trophyBump('market');
  }

  flyPacksToOpen(flightItems);

  fxQueue.forEach(({ button, tier, kind }, idx) => {
    const delay = idx * 45;
    setTimeout(() => {
      if (!button.isConnected || app.screen !== 'market') return;
      const offer = animateMarketClaim(button, tier);
      const rect = offer.querySelector('.offer-pack')?.getBoundingClientRect();
      if (rect && rect.width) {
        ripples(
          rect.x + rect.width / 2,
          rect.y + rect.height / 2,
          VIVID_TIER_COLORS[tier] ?? VIVID_TIER_COLORS[0],
          tier >= 2 ? 2 : 1,
          rect.width * 1.15,
          0.75,
          0.1,
          2.6,
        );
      }
      setTimeout(() => {
        if (!offer.isConnected || app.screen !== 'market') return;
        if (kind === 'gold') {
          offer.classList.remove('claiming');
          const locked = goldTaken(state, save.level.lv);
          offer.classList.toggle('locked', locked);
          button.disabled = locked;
        } else if (kind === 'base') {
          offer.classList.add('taken');
          tickMarket();
        } else {
          offer.classList.add('taken');
        }
      }, 480);
    }, delay);
  });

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
  app.hooks.showMarket = showMarket;
  app.hooks.marketFreeCount = marketFreeCount;

  setInterval(() => {
    if (!document.hidden && !document.body.classList.contains('auth-gated')) updateMarketDot();
  }, 60000);

  byId('marketButton').addEventListener('click', showMarket);
  byId('marketView').addEventListener('click', (event) => {
    const target = event.target as Element;

    if (target.closest('[data-scroll-pick3]')) {
      sfx('nav');
      document.querySelector('.market-pick3-block')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    // Pick-1-of-3 strategic choice
    const pick3Btn = target.closest<HTMLButtonElement>('[data-pick3]');
    if (pick3Btn && !pick3Btn.disabled) {
      const choice = marketChoiceState();
      const idx = Number(pick3Btn.dataset.pick3);
      const key = choice.options[idx];
      if (choice.picked !== null || !key) return;
      choice.picked = idx;
      save.packs[key] = (save.packs[key] ?? 0) + 1;
      storeSave();
      const tier = packTierOfKey(key);
      sfx('claim', tier, null, { pan: panFromElement(pick3Btn) });
      app.hooks.trophyBump('market');
      animateMarketClaim(pick3Btn, tier);
      flyPacksToOpen([{ packKey: key, sourceEl: pick3Btn, count: 1, tier }]);
      document.querySelectorAll<HTMLButtonElement>('[data-pick3]').forEach((b) => {
        b.disabled = true;
        b.textContent = b === pick3Btn ? '已选择 ✓' : '已错过';
      });
      updateMarketDot();
      setTimeout(() => {
        if (app.screen === 'market') renderMarketExtras();
      }, 360);
      return;
    }

    const claimAllBtn = target.closest<HTMLButtonElement>('[data-claim-all]');
    if (claimAllBtn && !claimAllBtn.disabled) {
      claimAllMarket(claimAllBtn);
      return;
    }
    const button = (event.target as Element).closest<HTMLButtonElement>('[data-claim],[data-free],[data-base]');
    if (!button || button.disabled) {
      const lockedOffer = (event.target as Element).closest('.offer.free.locked');
      if (lockedOffer) sfx('softDeny', 0, null, { pan: panFromElement(lockedOffer) });
      return;
    }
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
      sfx('claim', 0, null, { pan: panFromElement(button) });
      app.hooks.trophyBump('market');
      const offer = animateMarketClaim(button, 0);
      flyPacksToOpen([{ packKey: BASE_GIFT, sourceEl: button, count: BASE_GIFT_N, tier: 0 }]);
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
    const shelfTier = SHELF_TIER[shelfOf(key)] ?? 0;
    sfx('claim', shelfTier, null, { pan: panFromElement(button) });
    app.hooks.trophyBump('market');
    const offer = animateMarketClaim(button, shelfTier);
    flyPacksToOpen([{ packKey: key, sourceEl: button, count: 1, tier: shelfTier }]);
    button.disabled = true;
    button.textContent = '已领取';
    setTimeout(() => offer.classList.add('taken'), 520);
    updateMarketDot();
  });
}
