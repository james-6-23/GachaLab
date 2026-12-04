import {
  CHRONICLE_WORKSHOP,
  WISH_THEMES,
  getWishTheme,
  packDisplayName,
  packTierOfKey,
} from '@/core/gameplay';
import { getLang } from '@/core/i18n';
import {workshopSources} from '@/core/packSources';
import { identityOf, safe } from '@/core/person';
import { number } from '@/core/rng';
import { save, storeSave } from '@/core/store';
import { shelfOf } from '@/data/packs';
import { panFromElement, sfx } from '@/render/audio';
import { VIVID_TIER_COLORS, floatDots, ripples } from '@/render/effects';
import { kickMini, mountMiniPack, unmountMiniPack } from '@/render/pack3d';
import { app, byId } from '@/ui/appContext';
import { renderStatPill, setRegionHtml } from '@/ui/components';
import { trNode } from '@/ui/i18nDom';
import { flyPacksToOpen } from '@/ui/packTransfer';
import { show } from '@/ui/views';

let workshopFilter: 'all' | 'era' | 'culture' = 'all';
let armedWorkshopPack: string | null = null;
let armedWorkshopTimer: ReturnType<typeof setTimeout> | 0 = 0;
/** Selected batch quantity per pack key (defaults to 1). */
const workshopQty = new Map<string, number>();
const WORKSHOP_MAX_BATCH = 99;
/** Batches whose total cost reaches this threshold require an inline confirm tap. */
const WORKSHOP_CONFIRM_TOTAL = 40;

function maxAffordable(cost: number): number {
  if (!(cost > 0)) return 0;
  return Math.min(WORKSHOP_MAX_BATCH, Math.floor((save.chronicles ?? 0) / cost));
}

/** Current quantity for a pack, clamped to [1, affordable]. */
function qtyOf(key: string, cost: number): number {
  const max = Math.max(1, maxAffordable(cost));
  const raw = workshopQty.get(key) ?? 1;
  return Math.min(max, Math.max(1, Math.floor(raw)));
}

function buyLabel(key: string, cost: number): string {
  const qty = qtyOf(key, cost);
  const total = cost * qty;
  if (armedWorkshopPack === key) return `确认消耗 ${total} 史料`;
  return qty > 1 ? `兑换 ×${qty} · ${total} 史料` : `${cost} 史料兑换`;
}

function renderQtyStepper(key: string, cost: number): string {
  const max = maxAffordable(cost);
  const qty = qtyOf(key, cost);
  const off = (cond: boolean): string => (cond ? ' disabled' : '');
  return `<div class="ws-qty" role="group" aria-label="兑换数量">
    <button type="button" class="ws-qty-btn" data-ws-step="-1" data-ws-key="${key}" data-ws-cost="${cost}" aria-label="减少数量"${off(qty <= 1)}>−</button>
    <output class="ws-qty-val" data-ws-qty="${key}" aria-live="polite">${qty}</output>
    <button type="button" class="ws-qty-btn" data-ws-step="1" data-ws-key="${key}" data-ws-cost="${cost}" aria-label="增加数量"${off(qty >= max)}>+</button>
    <button type="button" class="ws-qty-max" data-ws-max="${key}" data-ws-cost="${cost}"${off(max <= 1 || qty >= max)}>最大</button>
  </div>`;
}

function buildWorkshopSummaryHtml(): string {
  const chronicles = save.chronicles ?? 0;
  const activeTheme = getWishTheme(save.wishFocus ?? null);
  return (
    renderStatPill({
      icon: 'sparkle',
      label: '史料',
      value: number(chronicles),
      tone: 'gold',
      compact: true,
    }) +
    renderStatPill({
      icon: 'star',
      label: activeTheme ? `共鸣：${activeTheme.name}` : '心愿共鸣',
      value: activeTheme ? `${save.wishResonated ?? 0}` : '未开启',
      tone: activeTheme ? 'mint' : 'sky',
      compact: true,
    })
  );
}

function patchWorkshopInPlace(): void {
  const hint = document.getElementById('trackedPackSources');
  if(hint) hint.innerHTML = trackingHint();
  const host = document.getElementById('workshopBody');
  if (!host) return;
  const chronicles = save.chronicles ?? 0;
  const activeWish = save.wishFocus ?? null;
  setRegionHtml(document.getElementById('workshopSummary'), buildWorkshopSummaryHtml());
  const summaryEl = document.getElementById('workshopSummary');
  if (summaryEl && getLang() !== 'zh') trNode(summaryEl);

  const clearBtn = document.getElementById('wsWishClear');
  if (clearBtn) clearBtn.hidden = !activeWish;
  host.querySelectorAll<HTMLElement>('.wish-theme-pill[data-wish-focus]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.wishFocus === activeWish));
  });

  const affordableCount = CHRONICLE_WORKSHOP.filter((w) => chronicles >= w.cost).length;
  const badge = document.getElementById('wsAffordBadge');
  if (badge) {
    badge.classList.toggle('is-ready', affordableCount > 0);
    badge.textContent = affordableCount > 0 ? `可兑换 ${affordableCount} 种` : '开包即可积累史料';
    if (getLang() !== 'zh') trNode(badge);
  }

  host.querySelectorAll<HTMLButtonElement>('[data-ws-buy]').forEach((btn) => {
    const cost = Number(btn.dataset.wsCost);
    const key = btn.dataset.wsBuy ?? '';
    const afford = chronicles >= cost;
    btn.disabled = !afford;
    btn.setAttribute('aria-disabled', String(!afford));
    btn.classList.toggle('is-armed', armedWorkshopPack === key);
    const card = btn.closest('.ws-card');
    card?.classList.toggle('is-short', !afford);
    const span = btn.querySelector('span');
    if (span) {
      span.textContent = buyLabel(key, cost);
      if (getLang() !== 'zh') trNode(span);
    }
    const max = maxAffordable(cost);
    const qty = qtyOf(key, cost);
    const val = card?.querySelector<HTMLOutputElement>('[data-ws-qty]');
    if (val) val.textContent = String(qty);
    card?.querySelectorAll<HTMLButtonElement>('[data-ws-step]').forEach((step) => {
      step.disabled = Number(step.dataset.wsStep) < 0 ? qty <= 1 : qty >= max;
    });
    const maxBtn = card?.querySelector<HTMLButtonElement>('[data-ws-max]');
    if (maxBtn) maxBtn.disabled = max <= 1 || qty >= max;
  });
}

function disarmWorkshopConfirm(): void {
  if (armedWorkshopTimer) {
    clearTimeout(armedWorkshopTimer);
    armedWorkshopTimer = 0;
  }
  if (armedWorkshopPack !== null) {
    armedWorkshopPack = null;
    patchWorkshopInPlace();
  }
}

function trackingHint(): string {
  if (!save.gallery.target) return '';
  const who = identityOf(save.gallery.target);
  if (!who.historical) return '';
  const offers = workshopSources(who.id);
  return `<p>追踪 · ${safe(who.name)}</p>`+offers.map(o=>`<button class="tf-pill" data-ws-source="${o.packKey}">${safe(packDisplayName(o.packKey))} · ${o.cost} 史料 · 尚缺 ${Math.max(0,o.cost-save.chronicles)}</button>`).join(' ／ ');
}
export function renderWorkshop(): void {
  const host = document.getElementById('workshopBody');
  if (!host) return;
  armedWorkshopPack = null;
  if (armedWorkshopTimer) {
    clearTimeout(armedWorkshopTimer);
    armedWorkshopTimer = 0;
  }
  host.querySelectorAll('canvas').forEach(unmountMiniPack);

  const chronicles = save.chronicles ?? 0;
  const activeWish = save.wishFocus ?? null;
  const filteredWorkshop =
    workshopFilter === 'all'
      ? CHRONICLE_WORKSHOP
      : CHRONICLE_WORKSHOP.filter((w) => w.category === workshopFilter);

  const summaryHtml = buildWorkshopSummaryHtml();
  setRegionHtml(document.getElementById('workshopSummary'), summaryHtml);

  const affordableCount = CHRONICLE_WORKSHOP.filter((w) => chronicles >= w.cost).length;

  host.innerHTML = `
    <div class="market-extra-block market-wish-block">
      <div class="meb-head">
        <div>
          <h3 class="meb-title">心愿共鸣 <span class="meb-badge meb-badge--soft" id="wsWishCount">已共鸣 ${save.wishResonated ?? 0} 次</span></h3>
          <p class="meb-sub">选定一类人生心愿后，开包更易遇见怀揣同类愿望的人物，命中时额外获赠 +2 史料</p>
        </div>
        <button type="button" class="meb-clear-btn" id="wsWishClear" data-wish-focus=""${activeWish ? '' : ' hidden'}>关闭共鸣</button>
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
          <h3 class="meb-title">史料工坊 · 定向兑换 <span class="meb-badge${affordableCount > 0 ? ' is-ready' : ''}" id="wsAffordBadge">${affordableCount > 0 ? `可兑换 ${affordableCount} 种` : '开包即可积累史料'}</span></h3>
          <p class="meb-sub">每次开包、重复名人拓片与收集里程碑均会沉淀史料，可随时定向兑换所需主题包</p>
        </div>
      </div>
      <div id="trackedPackSources">${trackingHint()}</div><div class="workshop-tabs" role="group" aria-label="史料工坊分类">
        <button type="button" class="tf-pill" data-ws-filter="all" aria-pressed="${workshopFilter === 'all'}">全部定向</button>
        <button type="button" class="tf-pill" data-ws-filter="era" aria-pressed="${workshopFilter === 'era'}">时代定向</button>
        <button type="button" class="tf-pill" data-ws-filter="culture" aria-pressed="${workshopFilter === 'culture'}">文明与名人</button>
      </div>
      <div class="workshop-grid" role="list">
        ${filteredWorkshop
          .map((item) => {
            const afford = chronicles >= item.cost;
            const shelf = shelfOf(item.packKey);
            return `<div id="ws-${item.packKey}" class="ws-card shelf-${shelf}${afford ? '' : ' is-short'}" role="listitem">
              <div class="ws-pack"><canvas data-mini="${item.packKey}" aria-hidden="true"></canvas></div>
              <div class="ws-body">
                <span class="ws-tag">${item.tag}</span>
                <strong class="ws-name">${safe(packDisplayName(item.packKey))}</strong>
                ${renderQtyStepper(item.packKey, item.cost)}
                <button type="button" class="ws-buy-btn" data-ws-buy="${item.packKey}" data-ws-cost="${item.cost}" aria-disabled="${!afford}"${afford ? '' : ' disabled'}>
                  <span>${buyLabel(item.packKey, item.cost)}</span>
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
  kickMini();
}

export function showWorkshop(): void {
  if (app.opening || app.batchOpening || app.chestBusy || app.screen === 'workshop') return;
  sfx('nav');
  show('workshop');
  renderWorkshop();
}

export function bindWorkshopEvents(): void {
  app.hooks.renderWorkshop = renderWorkshop;
  app.hooks.showWorkshop = showWorkshop;

  byId('workshopButton').addEventListener('click', showWorkshop);

  byId('workshopView').addEventListener('click', (event) => {
    const target = event.target as Element;

    const wishBtn = target.closest<HTMLButtonElement>('[data-wish-focus]');
    if (wishBtn) {
      const next = wishBtn.dataset.wishFocus || null;
      save.wishFocus = save.wishFocus === next ? null : next;
      storeSave();
      sfx(save.wishFocus ? 'contemporaryEncounter' : 'tick', 1, null, { pan: panFromElement(wishBtn) });
      patchWorkshopInPlace();
      return;
    }

    const source = target.closest<HTMLElement>('[data-ws-source]')?.dataset.wsSource;
    if(source) {
      workshopFilter='all';
      renderWorkshop();
      document.getElementById('ws-'+source)?.scrollIntoView({block:'center'});
      return;
    }
    const wsFilter = target.closest<HTMLButtonElement>('[data-ws-filter]');
    if (wsFilter) {
      const next = wsFilter.dataset.wsFilter as 'all' | 'era' | 'culture';
      if (workshopFilter !== next) {
        sfx('tick');
        workshopFilter = next;
        renderWorkshop();
        document
          .querySelector<HTMLButtonElement>(`#workshopBody [data-ws-filter="${next}"]`)
          ?.focus({ preventScroll: true });
      }
      return;
    }

    const wsStep = target.closest<HTMLButtonElement>('[data-ws-step], [data-ws-max]');
    if (wsStep) {
      const key = (wsStep.dataset.wsKey ?? wsStep.dataset.wsMax) || '';
      const cost = Number(wsStep.dataset.wsCost);
      const max = maxAffordable(cost);
      const current = qtyOf(key, cost);
      const next =
        wsStep.dataset.wsMax !== undefined
          ? Math.max(1, max)
          : Math.min(Math.max(1, max), Math.max(1, current + Number(wsStep.dataset.wsStep)));
      if (wsStep.disabled || next === current) {
        sfx('softDeny', 0, null, { pan: panFromElement(wsStep) });
        return;
      }
      workshopQty.set(key, next);
      if (armedWorkshopPack === key) {
        if (armedWorkshopTimer) clearTimeout(armedWorkshopTimer);
        armedWorkshopTimer = 0;
        armedWorkshopPack = null;
      }
      sfx('tick', 0, null, { pan: panFromElement(wsStep) });
      patchWorkshopInPlace();
      return;
    }

    const wsBuy = target.closest<HTMLButtonElement>('[data-ws-buy]');
    if (wsBuy) {
      const key = wsBuy.dataset.wsBuy!;
      const cost = Number(wsBuy.dataset.wsCost);
      const qty = qtyOf(key, cost);
      const total = cost * qty;
      if (wsBuy.disabled || !(cost > 0) || (save.chronicles ?? 0) < total) {
        sfx('softDeny', 0, null, { pan: panFromElement(wsBuy) });
        return;
      }
      // Require quick inline confirmation for high-cost exchanges (total >= 40 Chronicles)
      if (total >= WORKSHOP_CONFIRM_TOTAL && armedWorkshopPack !== key) {
        armedWorkshopPack = key;
        if (armedWorkshopTimer) clearTimeout(armedWorkshopTimer);
        armedWorkshopTimer = setTimeout(disarmWorkshopConfirm, 4000);
        sfx('tick', 0, null, { pan: panFromElement(wsBuy) });
        patchWorkshopInPlace();
        return;
      }
      if (armedWorkshopTimer) {
        clearTimeout(armedWorkshopTimer);
        armedWorkshopTimer = 0;
      }
      armedWorkshopPack = null;
      save.chronicles = Math.max(0, (save.chronicles ?? 0) - total);
      save.packs[key] = (save.packs[key] ?? 0) + qty;
      workshopQty.delete(key);
      storeSave();
      const tier = packTierOfKey(key);
      sfx('claim', tier, null, { pan: panFromElement(wsBuy) });
      flyPacksToOpen([{ packKey: key, sourceEl: wsBuy, count: qty, tier }]);
      const rect = wsBuy.closest('.ws-card')?.getBoundingClientRect();
      if (rect && rect.width) {
        floatDots(rect.x + rect.width / 2, rect.y + rect.height / 2, tier, 24, 52);
        ripples(
          rect.x + rect.width / 2,
          rect.y + rect.height / 2,
          VIVID_TIER_COLORS[tier] ?? VIVID_TIER_COLORS[0],
          2,
          95,
          0.7,
          0.08,
        );
      }
      app.hooks.trophyBump('market', qty);
      app.hooks.renderTray();
      patchWorkshopInPlace();
      return;
    }

    const shortCard = target.closest<HTMLElement>('.ws-card.is-short');
    if (shortCard) {
      sfx('softDeny', 0, null, { pan: panFromElement(shortCard) });
    }
  });
}
