import type { LocaleCode } from '@/types/game';
import { number } from '@/core/rng';
import { birthplaceMarkup, cardGrade, nameOf, personKey, safe, serial } from '@/core/person';
import { getLang, tr } from '@/core/i18n';
import { countClaimableCollectionRewards, getCardMeta, matchesCardSearch } from '@/core/collections';
import { RARITIES } from '@/data/abilities';
import { REGIONS } from '@/data/world';
import { loadCollectedPerson, save } from '@/core/store';
import { icon } from '@/render/icons';
import { sfx } from '@/render/audio';
import { portrait } from '@/render/pixelPortrait';
import { app, byId } from '@/ui/appContext';
import { trNode } from '@/ui/i18nDom';
import { renderEmptyState, renderStatPill, setRegionHtml } from '@/ui/components';
import { mainViewport, show, tabScroll, toggleFavorite, updateFavoriteButton } from '@/ui/views';
import { cardScoreDetails } from '@/ui/dialog';
import { showArchiveProfile } from '@/ui/archiveProfile';
import { renderPerson } from '@/ui/cardView';
import { binderRubbingStars } from '@/ui/rubbingView';
import {
  bindBinderAtlasEvents,
  renderBinderAtlas,
  resetBinderAtlasChapter,
  type BinderMode,
} from '@/ui/binderAtlas';

const BINDER_PAGE = 20;
const tierFilter = byId('tierFilter');
const binderSortSelect = byId<HTMLSelectElement>('binderSort');
const binderRegionSelect = byId<HTMLSelectElement>('binderRegionSelect');
const binderSearchInput = byId<HTMLInputElement>('binderSearch');
const binderSearchClear = byId<HTMLButtonElement>('binderSearchClear');
const binderFamousBtn = byId<HTMLButtonElement>('binderFamousBtn');
const binderSearchCount = byId('binderSearchCount');
const binderModes = byId('binderModes');
const binderControls = byId('binderControls');
const binderAtlas = byId('binderAtlas');

const BINDER_SORT_LABELS: Record<LocaleCode, string[]> = {
  zh: ['图鉴排序', '从高到低排序', '最新收录', '体质', '智力', '幸福', '名气', '相貌', '运气', '一生寿命'],
  en: ['Sort collection', 'Sort highest first', 'Newest', 'Physique', 'Intellect', 'Happiness', 'Fame', 'Looks', 'Luck', 'Lifespan'],
  'zh-Hant': ['圖鑑排序', '從高到低排序', '最新收錄', '體質', '智力', '幸福', '名氣', '相貌', '運氣', '一生壽命'],
};

function yieldToMain(): Promise<void> {
  const sched = (globalThis as any).scheduler;
  if (sched && typeof sched.yield === 'function') {
    return sched.yield();
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function paintBinderSort(): void {
  const selection = binderSortSelect.value || '0';
  const [label, hint, ...options] = BINDER_SORT_LABELS[getLang()] ?? BINDER_SORT_LABELS.zh;
  binderSortSelect.setAttribute('aria-label', label);
  binderSortSelect.title = hint;
  binderSortSelect.replaceChildren(...options.map((name, i) => new Option(name, String(i))));
  binderSortSelect.value = selection;

  const regionVal = app.binderRegion || '';
  const allLabel = tr('全部大区');
  binderRegionSelect.setAttribute('aria-label', tr('按大区筛选'));
  binderRegionSelect.replaceChildren(
    new Option(allLabel, ''),
    ...REGIONS.map((r) => new Option(tr(r), r)),
  );
  binderRegionSelect.value = regionVal;
}

function keyTier(key: string): number {
  return getCardMeta(key)?.tier ?? 0;
}

function updateModeRewardDots(): void {
  const counts = countClaimableCollectionRewards(save.keys, save.claimedRewards);
  const setBadge = (mode: 'famous' | 'themes', count: number) => {
    const btn = binderModes.querySelector<HTMLButtonElement>(`[data-binder-mode="${mode}"]`);
    if (!btn) return;
    let badge = btn.querySelector<HTMLElement>('.mode-reward-dot');
    if (count > 0) {
      if (!badge) {
        badge = document.createElement('i');
        badge.className = 'mode-reward-dot';
        badge.setAttribute('aria-hidden', 'true');
        btn.appendChild(badge);
      }
      badge.textContent = String(count);
    } else {
      badge?.remove();
    }
  };
  setBadge('famous', counts.famous);
  setBadge('themes', counts.themes);
}

export function updateBinderCount(): void {
  byId('binderCount').textContent = `已收录 ${number(save.keys.length)} 张卡 · ${number(save.favorites.length)} 张已收藏`;
  const tiers = new Set<number>();
  for (const key of save.keys) {
    tiers.add(keyTier(key));
    if (tiers.size >= RARITIES.length) break;
  }
  const pills =
    renderStatPill({ icon: 'cards', label: '已收录', value: number(save.keys.length), tone: 'sky', compact: true }) +
    renderStatPill({ icon: 'heart', label: '已收藏', value: number(save.favorites.length), tone: 'coral', compact: true }) +
    renderStatPill({ icon: 'sparkle', label: '稀有度', value: `${tiers.size}/${RARITIES.length}`, tone: 'gold', compact: true }) +
    `<button type="button" class="archive-open-pill" data-open-archive><span aria-hidden="true">${icon('star')}</span><span>我的档案</span></button>`;
  setRegionHtml(document.getElementById('binderStats'), pills);
}

let binderRenderEpoch = 0;

export function renderBinder(): void {
  const epoch = ++binderRenderEpoch;
  const list = byId('binderList');
  const pager = byId('binderPager');
  const mode = app.binderMode;
  binderModes.querySelectorAll<HTMLButtonElement>('[data-binder-mode]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.binderMode === mode));
  });
  updateBinderCount();
  updateModeRewardDots();
  if (mode !== 'cards') {
    binderControls.hidden = true;
    list.hidden = true;
    pager.hidden = true;
    binderAtlas.hidden = false;
    renderBinderAtlas(mode);
    return;
  }
  binderControls.hidden = false;
  list.hidden = false;
  binderAtlas.hidden = true;

  const favored = new Set(save.favorites);
  const query = app.binderSearch.trim();
  const hasFilters = !!(
    app.binderFilter ||
    app.binderTier !== null ||
    app.binderFamousOnly ||
    app.binderRegion ||
    query
  );
  if (binderSearchInput.value !== app.binderSearch) binderSearchInput.value = app.binderSearch;
  binderSearchClear.hidden = !app.binderSearch;
  binderFamousBtn.setAttribute('aria-pressed', String(app.binderFamousOnly));
  binderRegionSelect.value = app.binderRegion || '';

  let keys = app.binderFilter ? save.keys.filter((key) => favored.has(key)) : save.keys;
  if (app.binderTier !== null) keys = keys.filter((key) => keyTier(key) === app.binderTier);
  if (app.binderFamousOnly) keys = keys.filter((key) => !!getCardMeta(key)?.historical);
  if (app.binderRegion) keys = keys.filter((key) => getCardMeta(key)?.region === app.binderRegion);
  if (query) {
    keys = keys.filter((key) => {
      const m = getCardMeta(key);
      return m ? matchesCardSearch(m, query, save.nameOverrides?.[key]) : false;
    });
  }

  binderSearchCount.hidden = !hasFilters;
  if (hasFilters) {
    binderSearchCount.textContent = tr(`匹配 ${number(keys.length)} 张`);
  }

  const sortIndex = Number(binderSortSelect.value) - 1;
  const ordered = keys.slice().reverse();
  if (sortIndex >= 0) {
    ordered.sort((a, b) => (getCardMeta(b)?.sortValues[sortIndex] ?? -1) - (getCardMeta(a)?.sortValues[sortIndex] ?? -1));
  }
  tierFilter.classList.toggle('active', app.binderTier !== null);
  tierFilter.querySelectorAll<HTMLElement>('button').forEach((button) =>
    button.setAttribute('aria-pressed', String(Number(button.dataset.tier) === app.binderTier)),
  );
  byId('allTab').setAttribute('aria-pressed', String(!app.binderFilter));
  byId('favoritesTab').setAttribute('aria-pressed', String(app.binderFilter));
  const pages = Math.max(1, Math.ceil(keys.length / BINDER_PAGE));
  app.binderPage = Math.min(app.binderPage, pages - 1);
  pager.hidden = pages <= 1;
  pager.innerHTML = `<button type="button" data-page-to="0" aria-label="首页" title="首页" ${app.binderPage ? '' : 'disabled'}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11 3 6 8l5 5M4 3v10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button type="button" data-page="-1" aria-label="上一页" ${app.binderPage ? '' : 'disabled'}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button><span><b>${app.binderPage + 1}</b> / ${pages}</span><button type="button" data-page="1" aria-label="下一页" ${app.binderPage < pages - 1 ? '' : 'disabled'}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button type="button" data-page-to="${pages - 1}" aria-label="末页" title="末页" ${app.binderPage < pages - 1 ? '' : 'disabled'}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m5 3 5 5-5 5M12 3v10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
  if (keys.length === 0) {
    const onlyFavEmpty = app.binderFilter && !query && !app.binderFamousOnly && !app.binderRegion && app.binderTier === null;
    list.innerHTML = hasFilters && save.keys.length > 0
      ? renderEmptyState({
          icon: app.binderFilter ? 'emptyHeart' : 'emptyPack',
          title: onlyFavEmpty ? '暂无收藏' : '没有匹配的卡片',
          subtitle: onlyFavEmpty
            ? '点击卡片上的爱心即可加入收藏'
            : '试试清空关键词或放宽筛选条件',
          action: onlyFavEmpty ? undefined : { label: '重置筛选', attr: 'data-binder-reset' },
        })
      : renderEmptyState({
          icon: 'emptyPack',
          title: '暂无卡片',
          subtitle: '拆开你的第一包，收集历史人物吧！',
        });
    if (getLang() !== 'zh') trNode(list);
    return;
  }
  const start = app.binderPage * BINDER_PAGE;
  const people = ordered.slice(start, start + BINDER_PAGE).map(loadCollectedPerson);
  list.innerHTML = people
    .map((p, i) => {
      const key = personKey(p);
      const active = favored.has(key);
      const label = active ? '取消收藏' : '收藏此卡';
      return `<article class="binder-card rarity-frame ${RARITIES[p.tier].key}" style="--i:${Math.min(i, 12)}">
      <button type="button" class="binder-open" data-person="${key}">
        <span class="thumb"><canvas width="336" height="176" aria-hidden="true"></canvas>${binderRubbingStars(p)}</span>
        <span class="binder-meta"><strong>${safe(nameOf(p, save.nameOverrides))}</strong><small>${birthplaceMarkup(p)} · <span>${Math.floor(p.age / 12) || p.age}${p.age >= 12 ? '岁' : '个月'}</span></small></span>
      </button>
      <div class="portrait-meta binder-portrait-meta">${serial(p)}${cardGrade(p, key)}</div>
      <button type="button" class="binder-favorite favorite" data-favorite="${key}" aria-pressed="${active}" aria-label="${label}" title="${label}">${icon('heart')}</button>
    </article>`;
    })
    .join('');

  // Paint the first visible batch synchronously, then yield to keep INP snappy on slower devices.
  const canvases = Array.from(list.querySelectorAll('canvas'));
  const SYNC_BATCH = 6;
  const immediate = Math.min(SYNC_BATCH, canvases.length);
  for (let i = 0; i < immediate; i++) {
    portrait(canvases[i], people[i]);
  }
  if (canvases.length > immediate) {
    (async () => {
      for (let i = immediate; i < canvases.length; i++) {
        if (i % 4 === 0) await yieldToMain();
        if (epoch !== binderRenderEpoch || !canvases[i].isConnected) return;
        portrait(canvases[i], people[i]);
      }
    })();
  }
}

export function showBinder(): void {
  renderBinder();
  show('binder');
}

export function bindBinderEvents(): void {
  app.hooks.renderBinder = renderBinder;
  app.hooks.paintBinderSort = paintBinderSort;

  paintBinderSort();
  bindBinderAtlasEvents(renderBinder);
  tierFilter.innerHTML = RARITIES.map(
    (rarity, tier) => `<button type="button" class="rarity ${rarity.key}" data-tier="${tier}" aria-pressed="false">${rarity.key}</button>`,
  ).join('');

  document.getElementById('binderStats')?.addEventListener('click', (event) => {
    if ((event.target as Element).closest('[data-open-archive]')) showArchiveProfile();
  });

  binderModes.addEventListener('click', (event) => {
    const btn = (event.target as Element).closest<HTMLButtonElement>('[data-binder-mode]');
    if (!btn) return;
    const next = btn.dataset.binderMode as BinderMode;
    if (app.binderMode === next) {
      if (next === 'famous') {
        resetBinderAtlasChapter();
        renderBinder();
      }
      return;
    }
    sfx('tick');
    app.binderMode = next;
    mainViewport.scrollTop = 0;
    tabScroll.binder = 0;
    renderBinder();
  });

  byId('binderButton').addEventListener('click', () => {
    if (app.opening || app.batchOpening || app.chestBusy || app.screen === 'binder') return;
    sfx('nav');
    showBinder();
  });
  byId('allTab').addEventListener('click', () => {
    sfx('tick');
    app.binderFilter = false;
    app.binderPage = 0;
    renderBinder();
  });
  byId('favoritesTab').addEventListener('click', () => {
    sfx('tick');
    app.binderFilter = true;
    app.binderPage = 0;
    renderBinder();
  });
  tierFilter.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLElement>('[data-tier]');
    if (!button) return;
    const tier = Number(button.dataset.tier);
    sfx('tick');
    app.binderTier = app.binderTier === tier ? null : tier;
    app.binderPage = 0;
    renderBinder();
  });
  let searchTimer: any = 0;
  binderSearchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    app.binderSearch = binderSearchInput.value;
    binderSearchClear.hidden = !app.binderSearch;
    searchTimer = setTimeout(() => {
      app.binderPage = 0;
      renderBinder();
    }, 110);
  });
  binderSearchClear.addEventListener('click', () => {
    clearTimeout(searchTimer);
    sfx('tick');
    app.binderSearch = '';
    binderSearchInput.value = '';
    app.binderPage = 0;
    renderBinder();
    binderSearchInput.focus({ preventScroll: true });
  });
  binderFamousBtn.addEventListener('click', () => {
    sfx('tick');
    app.binderFamousOnly = !app.binderFamousOnly;
    app.binderPage = 0;
    renderBinder();
  });
  binderRegionSelect.addEventListener('change', () => {
    sfx('tick');
    app.binderRegion = binderRegionSelect.value;
    app.binderPage = 0;
    renderBinder();
  });
  binderSortSelect.addEventListener('change', () => {
    sfx('tick');
    app.binderPage = 0;
    binderSortSelect.toggleAttribute('data-sorted', binderSortSelect.value !== '0');
    renderBinder();
    mainViewport.scrollTop = 0;
    tabScroll.binder = 0;
  });
  byId('binderPager').addEventListener('click', (event) => {
    const pager = byId('binderPager');
    const jump = (event.target as Element).closest<HTMLButtonElement>('[data-page-to]');
    if (jump && !jump.disabled) {
      sfx('tick');
      app.binderPage = Math.max(0, Number(jump.dataset.pageTo));
      renderBinder();
      mainViewport.scrollTop = 0;
      tabScroll.binder = 0;
      const nextFocus = pager.querySelector<HTMLButtonElement>('button:not([disabled])');
      nextFocus?.focus({ preventScroll: true });
      return;
    }
    const b = (event.target as Element).closest<HTMLButtonElement>('[data-page]');
    if (!b || b.disabled) return;
    const dir = b.dataset.page!;
    sfx('tick');
    app.binderPage += Number(dir);
    renderBinder();
    mainViewport.scrollTop = 0;
    tabScroll.binder = 0;
    const nextBtn =
      pager.querySelector<HTMLButtonElement>(`button[data-page="${dir}"]:not([disabled])`) ??
      pager.querySelector<HTMLButtonElement>('button:not([disabled])');
    nextBtn?.focus({ preventScroll: true });
  });
  byId('binderList').addEventListener('click', (event) => {
    const target = event.target as Element;
    if (target.closest('[data-binder-reset]')) {
      sfx('tick');
      app.binderFilter = false;
      app.binderTier = null;
      app.binderSearch = '';
      app.binderFamousOnly = false;
      app.binderRegion = '';
      app.binderPage = 0;
      const searchEl = document.getElementById('binderSearch') as HTMLInputElement | null;
      if (searchEl) searchEl.value = '';
      const clearBtn = document.getElementById('binderSearchClear');
      if (clearBtn) clearBtn.hidden = true;
      binderRegionSelect.value = '';
      renderBinder();
      return;
    }
    const scoreBtn = target.closest<HTMLElement>('[data-score-rank]');
    if (scoreBtn) {
      const key = scoreBtn.dataset.scoreRank;
      if (key) cardScoreDetails(loadCollectedPerson(key));
      return;
    }
    const favorite = (event.target as Element).closest<HTMLElement>('[data-favorite]');
    if (favorite) {
      const active = toggleFavorite(favorite.dataset.favorite!, favorite);
      if (app.binderFilter && !active) {
        renderBinder();
        byId('favoritesTab').focus({ preventScroll: true });
      } else {
        updateFavoriteButton(favorite, active);
        updateBinderCount();
      }
      return;
    }
    const entry = (event.target as Element).closest<HTMLElement>('[data-person]');
    if (entry) {
      sfx('flip');
      renderPerson(loadCollectedPerson(entry.dataset.person!), 'binder');
    }
  });
}
