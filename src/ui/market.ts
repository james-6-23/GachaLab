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
  CHRONICLE_WORKSHOP,
  PICK3_SLOT_TAGS,
  WISH_THEMES,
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
import { show } from '@/ui/views';

const FREE_CLAIM_LABEL = '免费领取<i class="entry-badge" aria-hidden="true">1</i>';
let marketTimer: any = 0;
let workshopFilter: 'all' | 'era' | 'culture' = 'all';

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

function renderMarketExtras(): void {
  const host = document.getElementById('marketExtras');
  if (!host) return;
  host.querySelectorAll('canvas').forEach(unmountMiniPack);

  const choice = marketChoiceState();
  const picked = choice.picked;
  const chronicles = save.chronicles ?? 0;
  const activeWish = save.wishFocus ?? null;
  const filteredWorkshop =
    workshopFilter === 'all'
      ? CHRONICLE_WORKSHOP
      : CHRONICLE_WORKSHOP.filter((w) => w.category === workshopFilter);

  host.innerHTML = `
    <div class="market-extra-block market-pick3-block">
      <div class="meb-head">
        <div>
          <h3 class="meb-title">精选三选一 <span class="meb-badge${picked === null ? ' is-ready' : ''}">${picked === null ? '本轮可选 1 包' : '本轮已选择 ✓'}</span></h3>
          <p class="meb-sub">每 15 分钟随货架同步刷新，在国家稀有、时代主题与高阶名人之间权衡其一</p>
        </div>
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

    <div class="market-extra-block market-wish-block">
      <div class="meb-head">
        <div>
          <h3 class="meb-title">心愿共鸣 <span class="meb-badge meb-badge--soft">已共鸣 ${save.wishResonated ?? 0} 次</span></h3>
          <p class="meb-sub">选定一类人生心愿后，开包更易遇见怀揣同类愿望的人物，命中时额外获赠 +2 史料</p>
        </div>
        ${activeWish ? '<button type="button" class="meb-clear-btn" data-wish-focus="">关闭共鸣</button>' : ''}
      </div>
      <div class="wish-theme-grid" role="group" aria-label="心愿共鸣主题">
        ${WISH_THEMES.map(
          (w) => `<button type="button" class="wish-theme-pill" data-wish-focus="${w.id}" aria-pressed="${activeWish === w.id}">
            <strong>${w.name}</strong>
            <small>${w.subtitle}</small>
          </button>`,
        ).join('')}
      </div>
    </div>

    <div class="market-extra-block market-workshop-block">
      <div class="meb-head">
        <div>
          <h3 class="meb-title">史料工坊 · 定向兑换</h3>
          <p class="meb-sub">每次开包、重复名人拓片与收集里程碑均会沉淀史料，可随时定向兑换所需主题包</p>
        </div>
        <div class="workshop-balance" aria-label="当前史料余额">
          <span class="wb-icon" aria-hidden="true">${icon('sparkle')}</span>
          <span>史料</span>
          <strong id="chronicleBalance">${chronicles}</strong>
        </div>
      </div>
      <div class="workshop-tabs" role="group" aria-label="史料工坊分类">
        <button type="button" class="tf-pill" data-ws-filter="all" aria-pressed="${workshopFilter === 'all'}">全部定向</button>
        <button type="button" class="tf-pill" data-ws-filter="era" aria-pressed="${workshopFilter === 'era'}">时代定向</button>
        <button type="button" class="tf-pill" data-ws-filter="culture" aria-pressed="${workshopFilter === 'culture'}">文明与名人</button>
      </div>
      <div class="workshop-grid" role="list">
        ${filteredWorkshop
          .map((item) => {
            const afford = chronicles >= item.cost;
            const shelf = shelfOf(item.packKey);
            return `<div class="ws-card shelf-${shelf}${afford ? '' : ' is-short'}" role="listitem">
              <div class="ws-pack"><canvas data-mini="${item.packKey}" aria-hidden="true"></canvas></div>
              <div class="ws-body">
                <span class="ws-tag">${item.tag}</span>
                <strong class="ws-name">${safe(packDisplayName(item.packKey))}</strong>
                <button type="button" class="ws-buy-btn" data-ws-buy="${item.packKey}" data-ws-cost="${item.cost}" ${afford ? '' : 'disabled'}>
                  <span>${item.cost} 史料兑换</span>
                </button>
              </div>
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
      btn.disabled = true;
      btn.textContent = '已领取';
      fxQueue.push({ button: btn, tier: SHELF_TIER[shelfOf(key)] ?? 0, kind: 'shelf' });
    }
  });

  if (!totalClaimed) {
    updateMarketDot();
    return;
  }

  trigger.disabled = true;
  storeSave();
  const maxTier = Math.max(0, ...fxQueue.map((item) => item.tier));
  if (fxQueue.length <= 1) {
    sfx('claim', maxTier, null, { pan: panFromElement(fxQueue[0]?.button) });
  }
  for (let i = 0; i < totalClaimed; i++) {
    app.hooks.trophyBump('market');
  }

  fxQueue.forEach(({ button, tier, kind }, idx) => {
    const delay = idx * 45;
    setTimeout(() => {
      const offer = animateMarketClaim(button, tier);
      if (fxQueue.length > 1) {
        sfx('chestPop', idx, null, { pan: panFromElement(offer), intensity: tier });
      }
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

  if (totalClaimed >= 3) {
    setTimeout(() => sfx('spreadFinale', Math.max(2, maxTier)), Math.max(180, fxQueue.length * 45 + 30));
  }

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
    if (app.screen === 'home') updateMarketDot();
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
      document.querySelectorAll<HTMLButtonElement>('[data-pick3]').forEach((b) => {
        b.disabled = true;
        b.textContent = b === pick3Btn ? '已选择 ✓' : '已错过';
      });
      updateMarketDot();
      setTimeout(() => {
        renderMarketExtras();
      }, 360);
      return;
    }

    // Wish Resonance toggle
    const wishBtn = target.closest<HTMLButtonElement>('[data-wish-focus]');
    if (wishBtn) {
      const next = wishBtn.dataset.wishFocus || null;
      save.wishFocus = save.wishFocus === next ? null : next;
      storeSave();
      sfx(save.wishFocus ? 'contemporaryEncounter' : 'tick', 1, null, { pan: panFromElement(wishBtn) });
      renderMarketExtras();
      return;
    }

    // Workshop category filter
    const wsFilter = target.closest<HTMLButtonElement>('[data-ws-filter]');
    if (wsFilter) {
      const next = wsFilter.dataset.wsFilter as 'all' | 'era' | 'culture';
      if (workshopFilter !== next) {
        sfx('tick');
        workshopFilter = next;
        renderMarketExtras();
      }
      return;
    }

    // Chronicle Workshop exchange
    const wsBuy = target.closest<HTMLButtonElement>('[data-ws-buy]');
    if (wsBuy) {
      const key = wsBuy.dataset.wsBuy!;
      const cost = Number(wsBuy.dataset.wsCost);
      if (wsBuy.disabled || (save.chronicles ?? 0) < cost) {
        sfx('softDeny', 0, null, { pan: panFromElement(wsBuy) });
        return;
      }
      save.chronicles = Math.max(0, (save.chronicles ?? 0) - cost);
      save.packs[key] = (save.packs[key] ?? 0) + 1;
      storeSave();
      const tier = packTierOfKey(key);
      sfx('claim', tier, null, { pan: panFromElement(wsBuy) });
      const rect = wsBuy.closest('.ws-card')?.getBoundingClientRect();
      if (rect && rect.width) {
        floatDots(rect.x + rect.width / 2, rect.y + rect.height / 2, tier, 24, 52);
        ripples(rect.x + rect.width / 2, rect.y + rect.height / 2, VIVID_TIER_COLORS[tier] ?? VIVID_TIER_COLORS[0], 2, 95, 0.7, 0.08);
      }
      app.hooks.trophyBump('market');
      app.hooks.renderTray();
      renderMarketExtras();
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
    sfx('claim', SHELF_TIER[shelfOf(key)] ?? 0, null, { pan: panFromElement(button) });
    app.hooks.trophyBump('market');
    const offer = animateMarketClaim(button, SHELF_TIER[shelfOf(key)] ?? 0);
    button.disabled = true;
    button.textContent = '已领取';
    setTimeout(() => offer.classList.add('taken'), 520);
    updateMarketDot();
  });
}
