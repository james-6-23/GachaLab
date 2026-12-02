import {
  CHRONICLE_WORKSHOP,
  WISH_THEMES,
  getWishTheme,
  packDisplayName,
  packTierOfKey,
} from '@/core/gameplay';
import { getLang } from '@/core/i18n';
import { safe } from '@/core/person';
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

export function renderWorkshop(): void {
  const host = document.getElementById('workshopBody');
  if (!host) return;
  host.querySelectorAll('canvas').forEach(unmountMiniPack);

  const chronicles = save.chronicles ?? 0;
  const activeWish = save.wishFocus ?? null;
  const activeTheme = getWishTheme(activeWish);
  const filteredWorkshop =
    workshopFilter === 'all'
      ? CHRONICLE_WORKSHOP
      : CHRONICLE_WORKSHOP.filter((w) => w.category === workshopFilter);

  const summaryHtml =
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
    });
  setRegionHtml(document.getElementById('workshopSummary'), summaryHtml);

  const affordableCount = CHRONICLE_WORKSHOP.filter((w) => chronicles >= w.cost).length;

  host.innerHTML = `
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
          <h3 class="meb-title">史料工坊 · 定向兑换 <span class="meb-badge${affordableCount > 0 ? ' is-ready' : ''}">${affordableCount > 0 ? `可兑换 ${affordableCount} 种` : '开包即可积累史料'}</span></h3>
          <p class="meb-sub">每次开包、重复名人拓片与收集里程碑均会沉淀史料，可随时定向兑换所需主题包</p>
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
      renderWorkshop();
      return;
    }

    const wsFilter = target.closest<HTMLButtonElement>('[data-ws-filter]');
    if (wsFilter) {
      const next = wsFilter.dataset.wsFilter as 'all' | 'era' | 'culture';
      if (workshopFilter !== next) {
        sfx('tick');
        workshopFilter = next;
        renderWorkshop();
      }
      return;
    }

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
      flyPacksToOpen([{ packKey: key, sourceEl: wsBuy, count: 1, tier }]);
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
      app.hooks.trophyBump('market');
      app.hooks.renderTray();
      renderWorkshop();
    }
  });
}
