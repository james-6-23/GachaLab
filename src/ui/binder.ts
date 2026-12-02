import type { LocaleCode } from '@/types/game';
import { number } from '@/core/rng';
import { birthplaceMarkup, cardGrade, loadPerson, nameOf, personKey, safe, serial } from '@/core/person';
import { getLang } from '@/core/i18n';
import { RARITIES } from '@/data/abilities';
import { loadCollectedPerson, save } from '@/core/store';
import { icon } from '@/render/icons';
import { sfx } from '@/render/audio';
import { portrait } from '@/render/pixelPortrait';
import { app, byId } from '@/ui/appContext';
import { renderEmptyState, renderStatPill, setRegionHtml } from '@/ui/components';
import { mainViewport, show, tabScroll, toggleFavorite, updateFavoriteButton } from '@/ui/views';
import { cardScoreDetails } from '@/ui/dialog';
import { renderPerson } from '@/ui/cardView';
import {
  bindBinderAtlasEvents,
  renderBinderAtlas,
  resetBinderAtlasChapter,
  type BinderMode,
} from '@/ui/binderAtlas';

const BINDER_PAGE = 20;
const tierFilter = byId('tierFilter');
const binderSortSelect = byId<HTMLSelectElement>('binderSort');
const binderModes = byId('binderModes');
const binderControls = byId('binderControls');
const binderAtlas = byId('binderAtlas');
const binderStats = new Map<string, { tier: number; values: number[] }>();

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
}

function collectionStats(key: string): { tier: number; values: number[] } {
  let cached = binderStats.get(key);
  if (!cached) {
    const p = loadPerson(key);
    cached = { tier: p.tier, values: [...p.attributes.map((stat) => stat.score), p.life ?? -1] };
    binderStats.set(key, cached);
  }
  return cached;
}

function keyTier(key: string): number {
  return collectionStats(key).tier;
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
    renderStatPill({ icon: 'sparkle', label: '稀有度', value: `${tiers.size}/${RARITIES.length}`, tone: 'gold', compact: true });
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
  let keys = app.binderFilter ? save.keys.filter((key) => favored.has(key)) : save.keys;
  if (app.binderTier !== null) keys = keys.filter((key) => keyTier(key) === app.binderTier);
  const sortIndex = Number(binderSortSelect.value) - 1;
  const ordered = keys.slice().reverse();
  if (sortIndex >= 0) {
    ordered.sort((a, b) => collectionStats(b).values[sortIndex] - collectionStats(a).values[sortIndex]);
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
  pager.innerHTML = `<button type="button" data-page="-1" aria-label="上一页" ${app.binderPage ? '' : 'disabled'}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button><span><b>${app.binderPage + 1}</b> / ${pages}</span><button type="button" data-page="1" aria-label="下一页" ${app.binderPage < pages - 1 ? '' : 'disabled'}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
  if (keys.length === 0) {
    list.innerHTML = app.binderFilter
      ? renderEmptyState({
          icon: 'emptyHeart',
          title: '暂无收藏',
          subtitle: '点击卡片上的爱心即可加入收藏',
        })
      : renderEmptyState({
          icon: 'emptyPack',
          title: '暂无卡片',
          subtitle: '拆开你的第一包，收集历史人物吧！',
        });
    return;
  }
  const start = app.binderPage * BINDER_PAGE;
  const people = ordered.slice(start, start + BINDER_PAGE).map(loadCollectedPerson);
  list.innerHTML = people
    .map((p, i) => {
      const key = personKey(p);
      const active = favored.has(key);
      const label = active ? '取消收藏' : '收藏档案';
      return `<article class="binder-card rarity-frame ${RARITIES[p.tier].key}" style="--i:${Math.min(i, 12)}">
      <button type="button" class="binder-open" data-person="${key}">
        <span class="thumb"><canvas width="336" height="176" aria-hidden="true"></canvas></span>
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
  binderSortSelect.addEventListener('change', () => {
    sfx('tick');
    app.binderPage = 0;
    binderSortSelect.toggleAttribute('data-sorted', binderSortSelect.value !== '0');
    renderBinder();
    mainViewport.scrollTop = 0;
    tabScroll.binder = 0;
  });
  byId('binderPager').addEventListener('click', (event) => {
    const b = (event.target as Element).closest<HTMLButtonElement>('[data-page]');
    if (!b || b.disabled) return;
    sfx('tick');
    app.binderPage += Number(b.dataset.page);
    renderBinder();
    mainViewport.scrollTop = 0;
    tabScroll.binder = 0;
  });
  byId('binderList').addEventListener('click', (event) => {
    const scoreBtn = (event.target as Element).closest<HTMLElement>('[data-score-rank]');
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
