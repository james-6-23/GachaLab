import { getLang } from '@/core/i18n';
import { number } from '@/core/rng';
import { calendar, nameOf, safe } from '@/core/person';
import {
  ERA_DEFS,
  computeCelebrityAtlas,
  computeThemeAlbums,
  computeTimeline,
  getChapterMilestones,
  getThemeReward,
  type CollectionReward,
  type EraId,
} from '@/core/collections';
import { computeWorldMap } from '@/core/gameplay';
import { RARITIES } from '@/data/abilities';
import { addChronicles, loadCollectedPerson, save, storeSave } from '@/core/store';
import { icon } from '@/render/icons';
import { panFromElement, sfx } from '@/render/audio';
import { floatDots, ripples } from '@/render/effects';
import { portrait } from '@/render/pixelPortrait';
import { app, byId } from '@/ui/appContext';
import { renderEmptyState } from '@/ui/components';
import { trNode } from '@/ui/i18nDom';
import { flyPacksToOpen, packVisualTier } from '@/ui/packTransfer';
import { renderPerson } from '@/ui/cardView';

export type BinderMode = 'cards' | 'famous' | 'themes' | 'timeline' | 'map';

const FAMOUS_PAGE_SIZE = 36;
const TIMELINE_BATCH_SIZE = 40;

const atlasState = {
  chapterId: null as string | null,
  famousFilter: 'all' as 'all' | 'owned' | 'missing',
  famousPage: 0,
  timelineEra: 'all' as EraId,
  timelineLimit: TIMELINE_BATCH_SIZE,
  mapRegion: '东亚' as string,
};

let atlasPaintEpoch = 0;

function formatYearShort(year: number): string {
  return year < 1 ? `公元前${1 - year}年` : `公元${year}年`;
}

function formatLifeSpan(birthYear: number, deathYear: number | null): string {
  const b = formatYearShort(birthYear);
  if (deathYear === null) return `${b} – 至今`;
  return `${b} – ${formatYearShort(deathYear)}`;
}

async function paintAtlasPortraits(container: HTMLElement, epoch: number): Promise<void> {
  const canvases = Array.from(container.querySelectorAll<HTMLCanvasElement>('canvas[data-atlas-key]'));
  const immediate = Math.min(8, canvases.length);
  for (let i = 0; i < immediate; i++) {
    const key = canvases[i].dataset.atlasKey;
    if (key) portrait(canvases[i], loadCollectedPerson(key));
  }
  for (let i = immediate; i < canvases.length; i++) {
    if (i % 6 === 0) await new Promise((r) => setTimeout(r, 0));
    if (epoch !== atlasPaintEpoch || !canvases[i].isConnected) return;
    const key = canvases[i].dataset.atlasKey;
    if (key) portrait(canvases[i], loadCollectedPerson(key));
  }
}

function renderFamousAtlas(container: HTMLElement, epoch: number): void {
  const { chapters, collectedUnique, totalUnique } = computeCelebrityAtlas(save.keys);
  const lang = getLang();
  const claimedSet = new Set(save.claimedRewards ?? []);

  if (!atlasState.chapterId) {
    const pct = totalUnique ? Math.round((collectedUnique / totalUnique) * 100) : 0;
    container.innerHTML = `
      <div class="atlas-hero">
        <div class="atlas-hero-top">
          <div>
            <h3 class="atlas-hero-title">人类群星名人录</h3>
            <p class="atlas-hero-sub">按专题与领域收录载入史册的真实人物，达成阶段目标可领卡包与史料</p>
          </div>
          <div class="atlas-hero-stat"><strong>${number(collectedUnique)}</strong> / ${number(totalUnique)}<span> (${pct}%)</span></div>
        </div>
        <progress class="atlas-progress" value="${collectedUnique}" max="${Math.max(1, totalUnique)}" aria-label="名人录总进度"></progress>
      </div>
      <div class="chapter-grid" role="list">
        ${chapters
          .map((ch) => {
            const done = ch.total > 0 && ch.collected >= ch.total;
            const milestones = getChapterMilestones(ch);
            const claimable = milestones.find((m) => ch.collected >= m.target && !claimedSet.has(m.id));
            const nextMilestone = milestones.find((m) => ch.collected < m.target);
            const rewardFoot = claimable
              ? `<button type="button" class="reward-claim-btn" data-claim-reward="${claimable.id}"><span aria-hidden="true">${icon('sparkle')}</span><span>领取阶段奖励（${claimable.target}人）：${safe(claimable.label)}</span></button>`
              : nextMilestone
                ? `<div class="chapter-reward-next">满 ${nextMilestone.target} 人可领：${safe(nextMilestone.label)}</div>`
                : `<div class="chapter-reward-done">全部阶段奖励已领取 ✓</div>`;
            return `<article class="chapter-card${done ? ' is-done' : ''}${claimable ? ' has-reward' : ''}" role="listitem">
              <button type="button" class="chapter-card-main" data-chapter="${ch.id}">
                <div class="chapter-head">
                  <strong class="chapter-name">${safe(ch.name)}</strong>
                  <span class="chapter-count">${done ? '已集齐 ✓' : `${ch.collected} / ${ch.total}`}</span>
                </div>
                <p class="chapter-sub">${safe(ch.subtitle)}</p>
                <progress class="atlas-progress atlas-progress--sm" value="${ch.collected}" max="${Math.max(1, ch.total)}" aria-label="${safe(ch.name)}进度"></progress>
                <div class="chapter-hint"><span class="chapter-hint-label">常见来源：</span><span>${safe(ch.packHint)}</span></div>
              </button>
              ${rewardFoot}
            </article>`;
          })
          .join('')}
      </div>
    `;
    if (lang !== 'zh') trNode(container);
    return;
  }

  const chapter = chapters.find((c) => c.id === atlasState.chapterId);
  if (!chapter) {
    atlasState.chapterId = null;
    renderFamousAtlas(container, epoch);
    return;
  }

  let entries = chapter.entries;
  if (atlasState.famousFilter === 'owned') entries = entries.filter((e) => !!e.collectedKey);
  else if (atlasState.famousFilter === 'missing') entries = entries.filter((e) => !e.collectedKey);

  // Collected entries first, then chronological
  const sorted = entries
    .slice()
    .sort((a, b) => Number(!!b.collectedKey) - Number(!!a.collectedKey) || a.birthYear - b.birthYear);

  const pages = Math.max(1, Math.ceil(sorted.length / FAMOUS_PAGE_SIZE));
  atlasState.famousPage = Math.min(atlasState.famousPage, pages - 1);
  const slice = sorted.slice(
    atlasState.famousPage * FAMOUS_PAGE_SIZE,
    (atlasState.famousPage + 1) * FAMOUS_PAGE_SIZE,
  );
  const chapterMilestones = getChapterMilestones(chapter);

  container.innerHTML = `
    <div class="atlas-chapter-bar">
      <button type="button" class="back atlas-back-btn" data-atlas-back><span aria-hidden="true">${icon('back')}</span><span>返回名人录</span></button>
      <div class="atlas-chapter-info">
        <h3>${safe(chapter.name)} <small>${chapter.collected} / ${chapter.total}</small></h3>
        <p>常见来源：${safe(chapter.packHint)}</p>
      </div>
      <div class="atlas-filter-group" role="group" aria-label="名人筛选">
        <button type="button" data-famous-filter="all" aria-pressed="${atlasState.famousFilter === 'all'}">全部</button>
        <button type="button" data-famous-filter="owned" aria-pressed="${atlasState.famousFilter === 'owned'}">已收录</button>
        <button type="button" data-famous-filter="missing" aria-pressed="${atlasState.famousFilter === 'missing'}">未收录</button>
      </div>
    </div>
    <div class="chapter-milestones" role="list" aria-label="章节阶段奖励">
      ${chapterMilestones
        .map((m) => {
          const unlocked = chapter.collected >= m.target;
          const claimed = claimedSet.has(m.id);
          return `<div class="chapter-ms-pill${claimed ? ' is-claimed' : unlocked ? ' is-ready' : ''}" role="listitem">
            <span class="chapter-ms-goal">${m.target} 人</span>
            <span class="chapter-ms-reward">${safe(m.label)}</span>
            ${
              claimed
                ? '<span class="chapter-ms-state">已领取 ✓</span>'
                : unlocked
                  ? `<button type="button" class="reward-claim-btn reward-claim-btn--sm" data-claim-reward="${m.id}">领取</button>`
                  : `<span class="chapter-ms-state">${chapter.collected}/${m.target}</span>`
            }
          </div>`;
        })
        .join('')}
    </div>
    ${
      slice.length === 0
        ? renderEmptyState({
            icon: 'emptyPack',
            title: atlasState.famousFilter === 'owned' ? '该分册尚未收录名人' : '已全部收录完毕！',
            subtitle:
              atlasState.famousFilter === 'owned'
                ? `可留意市场中的「${chapter.packHint}」`
                : '恭喜集齐这一历史分册',
          })
        : `<div class="famous-grid" role="list">
            ${slice
              .map((entry) => {
                const displayName = !lang.startsWith('zh') ? entry.originalName : entry.name;
                if (entry.collectedKey) {
                  const p = loadCollectedPerson(entry.collectedKey);
                  const grade = RARITIES[p.tier].key;
                  return `<button type="button" class="famous-tile is-owned rarity-frame ${grade}" data-open-card="${entry.collectedKey}" role="listitem">
                    <span class="famous-thumb"><canvas width="224" height="118" data-atlas-key="${entry.collectedKey}" aria-hidden="true"></canvas><span class="rarity ${grade}">${grade}</span></span>
                    <span class="famous-meta">
                      <strong>${safe(displayName)}</strong>
                      <small>${safe(entry.place)} · ${safe(entry.title)}</small>
                      <em>${formatLifeSpan(entry.birthYear, entry.deathYear)}</em>
                    </span>
                  </button>`;
                }
                return `<div class="famous-tile is-locked" role="listitem">
                  <span class="famous-thumb famous-thumb--locked" aria-hidden="true"><span>?</span></span>
                  <span class="famous-meta">
                    <strong>${safe(displayName)}</strong>
                    <small>${safe(entry.place)} · ${safe(entry.title)}</small>
                    <em>${formatLifeSpan(entry.birthYear, entry.deathYear)}</em>
                  </span>
                </div>`;
              })
              .join('')}
          </div>`
    }
    ${
      pages > 1
        ? `<nav class="pager" aria-label="名人翻页">
            <button type="button" data-famous-page="-1" aria-label="上一页" ${atlasState.famousPage ? '' : 'disabled'}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
            <span><b>${atlasState.famousPage + 1}</b> / ${pages}</span>
            <button type="button" data-famous-page="1" aria-label="下一页" ${atlasState.famousPage < pages - 1 ? '' : 'disabled'}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
          </nav>`
        : ''
    }
  `;
  if (lang !== 'zh') trNode(container);
  void paintAtlasPortraits(container, epoch);
}

function renderThemeAlbums(container: HTMLElement): void {
  const albums = computeThemeAlbums(save.keys);
  const completed = albums.filter((a) => a.done).length;
  const claimedSet = new Set(save.claimedRewards ?? []);
  const lang = getLang();

  container.innerHTML = `
    <div class="atlas-hero">
      <div class="atlas-hero-top">
        <div>
          <h3 class="atlas-hero-title">主题收集册</h3>
          <p class="atlas-hero-sub">每个卡槽都可逐个填满，达成整册可领取限定卡包、宝箱与史料奖励</p>
        </div>
        <div class="atlas-hero-stat"><strong>${completed}</strong> / ${albums.length}<span> 已达成</span></div>
      </div>
      <progress class="atlas-progress" value="${completed}" max="${albums.length}" aria-label="主题册总进度"></progress>
    </div>
    <div class="theme-grid" role="list">
      ${albums
        .map((album) => {
          const reward = getThemeReward(album.id);
          const claimed = claimedSet.has(reward.id);
          const canClaim = album.done && !claimed;
          return `<article class="theme-card${album.done ? ' is-done' : ''}${canClaim ? ' has-reward' : ''}" role="listitem">
            <div class="theme-head">
              <div>
                <h4>${safe(album.name)}</h4>
                <p>${safe(album.description)}</p>
              </div>
              <span class="theme-status">${claimed ? '已领奖励 ✓' : album.done ? '可领奖励 ★' : `${album.current} / ${album.target}`}</span>
            </div>
            <progress class="atlas-progress atlas-progress--sm" value="${album.current}" max="${album.target}" aria-label="${safe(album.name)}进度"></progress>
            <div class="theme-slots">
              ${album.slots
                .map((slot) => {
                  if (slot.filled && slot.cardKey) {
                    const grade = RARITIES[slot.tier ?? 0].key;
                    const p = loadCollectedPerson(slot.cardKey);
                    const personName = nameOf(p, save.nameOverrides);
                    return `<button type="button" class="theme-slot is-filled tier-${grade}" data-open-card="${slot.cardKey}" title="${safe(personName)}">
                      <span class="theme-slot-label">${safe(slot.label)}</span>
                      <strong class="theme-slot-name">${safe(personName)}</strong>
                    </button>`;
                  }
                  return `<span class="theme-slot is-empty"><span class="theme-slot-label">${safe(slot.label)}</span></span>`;
                })
                .join('')}
            </div>
            <div class="theme-reward-bar">
              <span class="theme-reward-label">达成奖励：${safe(reward.label)}</span>
              ${
                canClaim
                  ? `<button type="button" class="reward-claim-btn reward-claim-btn--sm" data-claim-reward="${reward.id}"><span aria-hidden="true">${icon('sparkle')}</span><span>领取奖励</span></button>`
                  : claimed
                    ? '<span class="theme-reward-done">已领取 ✓</span>'
                    : ''
              }
            </div>
          </article>`;
        })
        .join('')}
    </div>
  `;
  if (lang !== 'zh') trNode(container);
}

function renderTimelineView(container: HTMLElement, epoch: number): void {
  const { items, eraCounts } = computeTimeline(save.keys, atlasState.timelineEra);
  const visible = items.slice(0, atlasState.timelineLimit);
  const lang = getLang();

  const eraButtons: Array<{ id: EraId; label: string }> = [
    { id: 'all', label: '全部时代' },
    ...ERA_DEFS.map((e) => ({ id: e.id as EraId, label: e.label })),
  ];

  container.innerHTML = `
    <div class="timeline-bar" role="group" aria-label="按时代筛选时间轴">
      ${eraButtons
        .map(
          (e) =>
            `<button type="button" class="timeline-era-btn" data-tl-era="${e.id}" aria-pressed="${atlasState.timelineEra === e.id}"><span>${e.label}</span><b>${eraCounts[e.id]}</b></button>`,
        )
        .join('')}
    </div>
    ${
      visible.length === 0
        ? renderEmptyState({
            icon: 'emptyPack',
            title: '该时代暂无记录',
            subtitle: '拆开更多卡包，让历史长河丰盈起来吧！',
          })
        : `<ol class="timeline-list">
            ${visible
              .map((meta) => {
                const p = loadCollectedPerson(meta.key);
                const grade = RARITIES[p.tier].key;
                const displayName = nameOf(p, save.nameOverrides);
                const ageText = p.age >= 12 ? `${Math.floor(p.age / 12)}岁` : `${p.age}个月`;
                return `<li class="timeline-item tier-${grade}${p.historical ? ' is-famous' : ''}">
                  <div class="timeline-axis" aria-hidden="true">
                    <span class="timeline-year">${calendar(p.birth)}</span>
                    <i class="timeline-dot"></i>
                  </div>
                  <button type="button" class="timeline-card rarity-frame ${grade}" data-open-card="${meta.key}">
                    <span class="timeline-thumb"><canvas width="168" height="88" data-atlas-key="${meta.key}" aria-hidden="true"></canvas></span>
                    <span class="timeline-body">
                      <span class="timeline-row">
                        <span class="rarity ${grade}">${grade}</span>
                        <strong>${safe(displayName)}</strong>
                        ${p.historical ? '<span class="timeline-famous-tag">历史名人</span>' : ''}
                        <b class="timeline-score">${p.score}</b>
                      </span>
                      <small class="timeline-meta">${safe(p.nation || p.place)}${p.era ? ` · ${safe(p.era)}` : ''} · ${ageText}${p.role ? ` · ${safe(p.role)}` : ''}</small>
                      ${p.wish ? `<span class="timeline-wish">「${safe(p.wish)}」</span>` : ''}
                    </span>
                  </button>
                </li>`;
              })
              .join('')}
          </ol>
          ${
            items.length > visible.length
              ? `<div class="timeline-more-wrap"><button type="button" class="esg-sub-btn" data-tl-more>加载更多（剩余 ${items.length - visible.length} 人）</button></div>`
              : ''
          }`
    }
  `;
  if (lang !== 'zh') trNode(container);
  void paintAtlasPortraits(container, epoch);
}

/* ---------- World Civilization SVG Heatmap ("文明地图") ---------- */

interface MapPlateSpec {
  region: string;
  path: string;
  lx: number;
  ly: number;
}

const WORLD_MAP_PLATES: readonly MapPlateSpec[] = [
  {
    region: '美洲',
    path: 'M72 78 C96 52 178 46 218 68 C246 84 252 126 226 154 C202 178 192 198 206 216 C228 232 274 246 286 278 C298 312 266 376 232 388 C206 394 192 348 184 310 C176 272 162 246 146 226 C126 206 96 184 82 146 C68 118 60 92 72 78 Z',
    lx: 175,
    ly: 140,
  },
  {
    region: '欧洲',
    path: 'M402 82 C428 54 510 50 554 70 C574 82 572 124 552 144 C526 164 468 164 422 154 C394 146 388 106 402 82 Z',
    lx: 482,
    ly: 108,
  },
  {
    region: '北非',
    path: 'M386 176 C418 164 494 166 530 178 C542 194 536 226 516 236 C474 244 414 242 382 224 C372 208 374 184 386 176 Z',
    lx: 458,
    ly: 204,
  },
  {
    region: '西非',
    path: 'M378 242 C406 238 456 240 474 252 C484 274 474 316 446 322 C412 324 382 296 374 268 C370 256 372 246 378 242 Z',
    lx: 426,
    ly: 280,
  },
  {
    region: '东非',
    path: 'M482 246 C508 240 546 246 558 268 C568 298 548 358 518 370 C494 374 478 338 478 302 C478 274 476 254 482 246 Z',
    lx: 520,
    ly: 304,
  },
  {
    region: '西亚',
    path: 'M542 156 C574 146 626 154 644 176 C654 198 640 236 610 244 C578 250 548 234 538 206 C532 186 532 166 542 156 Z',
    lx: 592,
    ly: 196,
  },
  {
    region: '南亚',
    path: 'M644 186 C672 178 708 188 716 212 C720 242 698 286 676 292 C656 294 640 258 638 226 C636 206 638 192 644 186 Z',
    lx: 678,
    ly: 234,
  },
  {
    region: '东亚',
    path: 'M654 96 C696 76 792 80 834 114 C856 138 846 184 812 204 C770 218 702 212 666 186 C642 162 634 112 654 96 Z',
    lx: 748,
    ly: 146,
  },
  {
    region: '东南亚',
    path: 'M722 222 C754 214 810 226 828 254 C838 274 816 298 784 298 C748 296 720 274 716 248 C714 234 716 226 722 222 Z',
    lx: 772,
    ly: 258,
  },
  {
    region: '大洋洲',
    path: 'M756 318 C794 304 862 310 882 340 C896 364 872 394 832 396 C790 398 750 378 746 348 C744 334 748 324 756 318 Z',
    lx: 816,
    ly: 356,
  },
];

function heatFillFor(heat: number): string {
  if (heat <= 0) return '#efe5d2';
  if (heat < 0.28) return '#cfe8ff';
  if (heat < 0.55) return '#9ae3c4';
  if (heat < 0.8) return '#ffd76e';
  return '#ff9f43';
}

function renderWorldMapView(container: HTMLElement, epoch: number): void {
  const mapData = computeWorldMap(save.keys);
  const lang = getLang();
  if (!mapData.byRegion[atlasState.mapRegion]) {
    atlasState.mapRegion = mapData.regions.slice().sort((a, b) => b.count - a.count)[0]?.region ?? '东亚';
  }
  const active = mapData.byRegion[atlasState.mapRegion] ?? mapData.regions[0];
  const pct = Math.round((mapData.litRegions / mapData.totalRegions) * 100);

  container.innerHTML = `
    <div class="atlas-hero">
      <div class="atlas-hero-top">
        <div>
          <h3 class="atlas-hero-title">世界文明地图</h3>
          <p class="atlas-hero-sub">点击地图上的任意文明板块，探索已点亮的地区与代表人物</p>
        </div>
        <div class="atlas-hero-stat"><strong>${mapData.litRegions}</strong> / ${mapData.totalRegions}<span> 大区已点亮 (${pct}%)</span></div>
      </div>
      <progress class="atlas-progress" value="${mapData.litRegions}" max="${mapData.totalRegions}" aria-label="世界大区点亮进度"></progress>
    </div>

    <div class="wmap-card">
      <svg class="wmap-svg" viewBox="0 0 920 420" role="img" aria-label="世界十大文明区域收录热力图">
        <defs>
          <pattern id="wmapGrid" width="46" height="46" patternUnits="userSpaceOnUse">
            <path d="M 46 0 L 0 0 0 46" fill="none" stroke="#31214414" stroke-width="1"/>
          </pattern>
        </defs>
        <rect x="0" y="0" width="920" height="420" rx="18" fill="#eaf4fc"/>
        <rect x="0" y="0" width="920" height="420" rx="18" fill="url(#wmapGrid)"/>
        <g class="wmap-compass" opacity="0.22" transform="translate(66,356)" aria-hidden="true">
          <circle r="24" fill="none" stroke="#312144" stroke-width="1.6"/>
          <path d="M0-20 L5-5 L20 0 L5 5 L0 20 L-5 5 L-20 0 L-5-5 Z" fill="#312144"/>
        </g>
        ${WORLD_MAP_PLATES.map((plate) => {
          const stat = mapData.byRegion[plate.region];
          const count = stat?.count ?? 0;
          const fill = heatFillFor(stat?.heat ?? 0);
          const selected = plate.region === active.region;
          return `<g class="wmap-region${selected ? ' is-selected' : ''}${count > 0 ? ' is-lit' : ''}" data-map-region="${plate.region}" role="button" tabindex="0" aria-label="${plate.region}：已收录 ${count} 人">
            <path class="wmap-land" d="${plate.path}" fill="${fill}"/>
            <g class="wmap-pin" transform="translate(${plate.lx},${plate.ly})">
              <rect x="-36" y="-14" width="72" height="28" rx="14" class="wmap-pin-bg"/>
              <text y="-1" text-anchor="middle" class="wmap-pin-name">${plate.region}</text>
              <text y="10" text-anchor="middle" class="wmap-pin-count">${count}</text>
            </g>
          </g>`;
        }).join('')}
      </svg>
      <div class="wmap-legend" aria-hidden="true">
        <span>未探索</span>
        <i style="background:#efe5d2"></i>
        <i style="background:#cfe8ff"></i>
        <i style="background:#9ae3c4"></i>
        <i style="background:#ffd76e"></i>
        <i style="background:#ff9f43"></i>
        <span>星火璀璨</span>
      </div>
    </div>

    <div class="wmap-dossier">
      <div class="wmap-dossier-head">
        <div>
          <h4>${safe(active.region)} <small>已收录 ${number(active.count)} 人 · 历史名人 ${number(active.famousCount)} 位</small></h4>
          ${
            active.topNations.length
              ? `<div class="wmap-nations">${active.topNations.map((n) => `<span class="wmap-nation-chip">${safe(n.nation)} <b>${n.count}</b></span>`).join('')}</div>`
              : '<p class="wmap-empty-hint">该大区尚未点亮，可在市场领取对应区域包或史料工坊定向兑换</p>'
          }
        </div>
        ${
          active.count > 0
            ? `<button type="button" class="esg-sub-btn" data-map-jump="${active.region}">在图鉴中筛选该大区 →</button>`
            : ''
        }
      </div>
      ${
        active.sampleKeys.length
          ? `<div class="famous-grid wmap-sample-grid" role="list">
              ${active.sampleKeys
                .map((key) => {
                  const p = loadCollectedPerson(key);
                  const grade = RARITIES[p.tier].key;
                  const displayName = nameOf(p, save.nameOverrides);
                  return `<button type="button" class="famous-tile is-owned rarity-frame ${grade}" data-open-card="${key}" role="listitem">
                    <span class="famous-thumb"><canvas width="224" height="118" data-atlas-key="${key}" aria-hidden="true"></canvas><span class="rarity ${grade}">${grade}</span></span>
                    <span class="famous-meta">
                      <strong>${safe(displayName)}</strong>
                      <small>${safe(p.nation || p.place)}${p.role ? ` · ${safe(p.role)}` : ''}</small>
                      <em>${calendar(p.birth)}</em>
                    </span>
                  </button>`;
                })
                .join('')}
            </div>`
          : ''
      }
    </div>
  `;

  if (lang !== 'zh') trNode(container);
  void paintAtlasPortraits(container, epoch);
}

export function renderBinderAtlas(mode: Exclude<BinderMode, 'cards'>): void {
  const container = byId('binderAtlas');
  const epoch = ++atlasPaintEpoch;
  if (mode === 'famous') renderFamousAtlas(container, epoch);
  else if (mode === 'themes') renderThemeAlbums(container);
  else if (mode === 'map') renderWorldMapView(container, epoch);
  else renderTimelineView(container, epoch);
}

function resolveClaimableReward(rewardId: string): CollectionReward | null {
  save.claimedRewards ??= [];
  if (save.claimedRewards.includes(rewardId)) return null;
  if (rewardId.startsWith('theme:')) {
    const albumId = rewardId.slice('theme:'.length);
    const album = computeThemeAlbums(save.keys).find((a) => a.id === albumId);
    if (!album || !album.done) return null;
    return getThemeReward(albumId);
  }
  if (rewardId.startsWith('atlas:')) {
    const [, chapterId] = rewardId.split(':');
    const chapter = computeCelebrityAtlas(save.keys).chapters.find((c) => c.id === chapterId);
    if (!chapter) return null;
    const ms = getChapterMilestones(chapter).find((m) => m.id === rewardId);
    if (!ms || chapter.collected < ms.target) return null;
    return ms;
  }
  return null;
}

function claimCollectionReward(rewardId: string, trigger: HTMLElement): boolean {
  const reward = resolveClaimableReward(rewardId);
  if (!reward) return false;
  save.claimedRewards ??= [];
  save.claimedRewards.push(reward.id);
  save.packs[reward.packKey] = (save.packs[reward.packKey] ?? 0) + reward.packCount;
  if (reward.chests > 0) save.chests = (save.chests ?? 0) + reward.chests;
  if (reward.chronicles > 0) addChronicles(reward.chronicles);
  storeSave();
  sfx('trophyUnlock', 3, null, { pan: panFromElement(trigger) });
  flyPacksToOpen([
    {
      packKey: reward.packKey,
      sourceEl: trigger,
      count: reward.packCount,
      tier: packVisualTier(reward.packKey),
    },
  ]);
  const r = trigger.getBoundingClientRect();
  if (r.width) {
    floatDots(r.x + r.width / 2, r.y + r.height / 2, 3, 28, 70);
    ripples(r.x + r.width / 2, r.y + r.height / 2, '#f5b726', 2, 110, 0.75, 0.09);
  }
  app.hooks.renderTray();
  app.hooks.renderLevel();
  app.hooks.updateMarketDot();
  return true;
}

export function bindBinderAtlasEvents(rerenderBinder: () => void): void {
  const container = byId('binderAtlas');
  container.addEventListener('click', (event) => {
    const target = event.target as Element;

    const claimBtn = target.closest<HTMLButtonElement>('[data-claim-reward]');
    if (claimBtn) {
      event.stopPropagation();
      if (claimCollectionReward(claimBtn.dataset.claimReward!, claimBtn)) {
        rerenderBinder();
      }
      return;
    }

    const chapterBtn = target.closest<HTMLElement>('[data-chapter]');
    if (chapterBtn) {
      sfx('tick');
      atlasState.chapterId = chapterBtn.dataset.chapter!;
      atlasState.famousFilter = 'all';
      atlasState.famousPage = 0;
      rerenderBinder();
      return;
    }

    if (target.closest('[data-atlas-back]')) {
      sfx('nav');
      atlasState.chapterId = null;
      rerenderBinder();
      return;
    }

    const fFilter = target.closest<HTMLElement>('[data-famous-filter]');
    if (fFilter) {
      sfx('tick');
      atlasState.famousFilter = fFilter.dataset.famousFilter as 'all' | 'owned' | 'missing';
      atlasState.famousPage = 0;
      rerenderBinder();
      return;
    }

    const fPage = target.closest<HTMLButtonElement>('[data-famous-page]');
    if (fPage && !fPage.disabled) {
      sfx('tick');
      atlasState.famousPage = Math.max(0, atlasState.famousPage + Number(fPage.dataset.famousPage));
      rerenderBinder();
      return;
    }

    const eraBtn = target.closest<HTMLElement>('[data-tl-era]');
    if (eraBtn) {
      sfx('tick');
      atlasState.timelineEra = eraBtn.dataset.tlEra as EraId;
      atlasState.timelineLimit = TIMELINE_BATCH_SIZE;
      rerenderBinder();
      return;
    }

    if (target.closest('[data-tl-more]')) {
      sfx('tick');
      atlasState.timelineLimit += TIMELINE_BATCH_SIZE;
      rerenderBinder();
      return;
    }

    const mapRegionEl = target.closest<HTMLElement>('[data-map-region]');
    if (mapRegionEl) {
      const nextRegion = mapRegionEl.dataset.mapRegion!;
      if (atlasState.mapRegion !== nextRegion) {
        sfx('tick', 0, null, { pan: panFromElement(mapRegionEl) });
        atlasState.mapRegion = nextRegion;
        rerenderBinder();
      }
      return;
    }

    const mapJumpBtn = target.closest<HTMLButtonElement>('[data-map-jump]');
    if (mapJumpBtn) {
      sfx('nav');
      app.binderRegion = mapJumpBtn.dataset.mapJump!;
      app.binderMode = 'cards';
      app.binderPage = 0;
      rerenderBinder();
      return;
    }

    const openCard = target.closest<HTMLElement>('[data-open-card]');
    if (openCard) {
      const key = openCard.dataset.openCard!;
      sfx('flip');
      renderPerson(loadCollectedPerson(key), 'binder');
    }
  });

  container.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const regionEl = (event.target as Element).closest<HTMLElement>('[data-map-region]');
    if (!regionEl) return;
    event.preventDefault();
    const nextRegion = regionEl.dataset.mapRegion!;
    if (atlasState.mapRegion !== nextRegion) {
      sfx('tick', 0, null, { pan: panFromElement(regionEl) });
      atlasState.mapRegion = nextRegion;
      rerenderBinder();
    }
  });
}

export function resetBinderAtlasChapter(): void {
  atlasState.chapterId = null;
  atlasState.famousPage = 0;
  atlasState.timelineLimit = TIMELINE_BATCH_SIZE;
}
