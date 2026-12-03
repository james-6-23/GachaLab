import { getLang, tr } from '@/core/i18n';
import {
  LUCK_MIN_CARDS,
  formatLuckBp,
  type LeaderboardBoardId,
} from '@/core/leaderboardMetrics';
import { loadPerson, safe, validKey } from '@/core/person';
import { renderPixelAvatarSvg } from '@/core/pixelAvatar';
import { number } from '@/core/rng';
import { RARITIES } from '@/data/abilities';
import { getAuthState } from '@/cloud/client';
import {
  fetchLeaderboard,
  fetchMyRank,
  type LeaderboardRow,
  type MyRankResult,
} from '@/cloud/leaderboardApi';
import { getCachedRuntimeConfig } from '@/cloud/runtimeConfig';
import { searchPlayers, type PublicPlayerSummary } from '@/cloud/socialApi';
import { pushCloudStateNow } from '@/cloud/sync';
import { icon } from '@/render/icons';
import { sfx } from '@/render/audio';
import { app, byId } from '@/ui/appContext';
import { renderPerson } from '@/ui/cardView';
import { renderStatPill, setRegionHtml } from '@/ui/components';
import { trNode } from '@/ui/i18nDom';
import { show } from '@/ui/views';

interface BoardMeta {
  id: LeaderboardBoardId;
  label: string;
  subtitle: string;
  metricName: string;
}

const BOARDS: readonly BoardMeta[] = [
  {
    id: 'composite',
    label: '综合档案榜',
    subtitle: '综合等级、收藏规模、历史名人、UR/SSR 稀有度与世界大区进度加权计分',
    metricName: '综合档案分',
  },
  {
    id: 'cards',
    label: '图鉴收藏榜',
    subtitle: '按已收录人物卡片总数排名，记录最庞大的人类群像档案',
    metricName: '收录卡片',
  },
  {
    id: 'famous',
    label: '历史名人榜',
    subtitle: '按收录的不重复历史名人数量排名，群星闪耀跨越大洲与纪元',
    metricName: '历史名人',
  },
  {
    id: 'topCard',
    label: '单卡欧皇榜',
    subtitle: '按玩家馆藏单张最高综合评分排名，点击卡面徽章可瞻仰人物档案',
    metricName: '单卡最高分',
  },
  {
    id: 'luck',
    label: '欧气指数榜',
    subtitle: `满 ${LUCK_MIN_CARDS} 张卡即可入榜，按 SR+ 实测出率排名`,
    metricName: 'SR+ 实测出率',
  },
];

const PAGE_SIZE = 50;

let activeBoard: LeaderboardBoardId = 'composite';
let rows: LeaderboardRow[] = [];
let totalCount = 0;
let myRank: MyRankResult | null = null;
let loading = false;
let loadError: string | null = null;
let lastFetchAt = 0;
let requestSeq = 0;
let playerQuery = '';
let searchResults: PublicPlayerSummary[] | null = null;
let searchTimer: ReturnType<typeof setTimeout> | null = null;

function boardMeta(id: LeaderboardBoardId): BoardMeta {
  return BOARDS.find((b) => b.id === id) ?? BOARDS[0];
}

function formatPrimaryValue(row: LeaderboardRow, board: LeaderboardBoardId): string {
  if (board === 'composite') return `${number(row.compositeScore)}`;
  if (board === 'cards') return `${number(row.totalCards)} 张`;
  if (board === 'famous') return `${number(row.historicalUnique)} 位`;
  if (board === 'topCard') return `${number(row.topCardScore)} 分`;
  return formatLuckBp(row.luckRateBp);
}

function renderTaskBadges(row: LeaderboardRow, compact = false): string {
  const t = row.tasks;
  if (!t) return '';
  const pills: string[] = [];

  if (t.birthdayTotal > 0) {
    const done = t.birthdayComplete;
    const cls = done ? 'is-done' : t.birthdayDone > 0 ? 'is-partial' : 'is-todo';
    const tip = done
      ? `今日寿星已完成（${t.birthdayDone}/${t.birthdayTotal}）`
      : `今日寿星未完成（${t.birthdayDone}/${t.birthdayTotal}）`;
    pills.push(
      `<span class="lb-task-pill lb-task-pill--bday ${cls}" title="${safe(tip)}" aria-label="${safe(tip)}">${icon('calendar')}<span>${compact ? '寿星' : '今日寿星'}</span><b>${t.birthdayDone}/${t.birthdayTotal}</b>${done ? '<i class="lb-task-ok" aria-hidden="true">✓</i>' : ''}</span>`,
    );
  }

  const dailyDone = t.dailyComplete;
  const dailyCls = dailyDone ? 'is-done' : t.dailyDone > 0 ? 'is-partial' : 'is-todo';
  const dailyTip = dailyDone
    ? `每日委托已完成（${t.dailyDone}/${t.dailyTotal}）`
    : t.dailyDone > 0
      ? `每日委托进行中（${t.dailyDone}/${t.dailyTotal}）`
      : `每日委托未完成（0/${t.dailyTotal}）`;
  pills.push(
    `<span class="lb-task-pill lb-task-pill--daily ${dailyCls}" title="${safe(dailyTip)}" aria-label="${safe(dailyTip)}">${icon('check')}<span>${compact ? '委托' : '每日委托'}</span><b>${t.dailyDone}/${t.dailyTotal}</b>${dailyDone ? '<i class="lb-task-ok" aria-hidden="true">✓</i>' : ''}</span>`,
  );

  return `<div class="lb-task-badges">${pills.join('')}</div>`;
}

function renderCardChip(row: LeaderboardRow): string {
  if (!row.topCardName) return '';
  const tier = Math.max(0, Math.min(4, row.topCardTier));
  const grade = RARITIES[tier]?.key ?? 'N';
  const clickable = row.topCardKey && validKey(row.topCardKey);
  if (clickable) {
    return `<button type="button" class="lb-card-chip ${grade}" data-lb-card="${safe(row.topCardKey!)}" title="点击查看此卡片档案">
      <span class="rarity ${grade}">${grade}</span>
      <span>${safe(row.topCardName)}</span>
      <b>${number(row.topCardScore)}</b>
    </button>`;
  }
  return `<span class="lb-card-chip ${grade}">
    <span class="rarity ${grade}">${grade}</span>
    <span>${safe(row.topCardName)}</span>
    <b>${number(row.topCardScore)}</b>
  </span>`;
}

function renderSecondaryDetail(row: LeaderboardRow, board: LeaderboardBoardId): string {
  if (board === 'composite') {
    return `Lv.${number(row.level)} · ${number(row.totalCards)} 卡 · ${number(row.historicalUnique)} 名人${row.urCount > 0 ? ` · UR×${number(row.urCount)}` : ''}`;
  }
  if (board === 'cards') {
    return `Lv.${number(row.level)} · ${number(row.nationsCount)} 国家 · 跨度 ${number(row.timeSpanYears)} 年`;
  }
  if (board === 'famous') {
    return `UR×${number(row.urCount)} · SSR×${number(row.ssrCount)} · 共 ${number(row.totalCards)} 卡`;
  }
  if (board === 'topCard') {
    return renderCardChip(row) || `Lv.${number(row.level)}`;
  }
  return `${safe(row.luckTitle)} · UR×${number(row.urCount)} / SSR×${number(row.ssrCount)} / SR×${number(row.srCount)} · 共 ${number(row.totalCards)} 卡`;
}

function renderPodium(topThree: LeaderboardRow[], currentUserId: string | null): string {
  if (!topThree.length) return '';
  // Always keep balanced 3-slot visual podium (#2 left, #1 center elevated, #3 right)
  const slots: Array<{ place: 1 | 2 | 3; row: LeaderboardRow | null }> = [
    { place: 2, row: topThree[1] ?? null },
    { place: 1, row: topThree[0] ?? null },
    { place: 3, row: topThree[2] ?? null },
  ];
  const canGift = getCachedRuntimeConfig().features.social && Boolean(currentUserId);

  return `<div class="lb-podium" role="list" aria-label="荣耀前三甲">
    ${slots
      .map(({ place, row }) => {
        if (!row) {
          return `<article class="lb-podium-card place-${place} is-vacant" role="listitem" aria-label="第 ${place} 名虚位以待">
            <div class="lb-podium-top">
              <span class="lb-medal place-${place}">#${place}</span>
              <span class="lb-vacant-tag">虚位以待</span>
            </div>
            <div class="lb-vacant-body">
              <strong>等待史官登榜</strong>
              <small>抽卡同步后自动角逐席位</small>
            </div>
          </article>`;
        }
        const isMe = !!currentUserId && row.userId === currentUserId;
        return `<article class="lb-podium-card place-${place}${isMe ? ' is-me' : ''} is-clickable" role="listitem" data-lb-player="${safe(row.userId)}" tabindex="0" title="点击查看 ${safe(row.displayName)} 的档案与图鉴">
          <div class="lb-podium-top">
            <span class="lb-medal place-${place}">${place === 1 ? `<span class="lb-crown" aria-hidden="true">${icon('crown')}</span>` : ''}<b>#${place}</b></span>
            <div class="lb-podium-score">${safe(formatPrimaryValue(row, activeBoard))}</div>
          </div>
          <div class="lb-podium-main">
            <div class="px-avatar-frame px-avatar-frame--podium">${renderPixelAvatarSvg(row.avatarCardKey, row.username, { alt: row.displayName })}</div>
            <div class="lb-podium-ident">
              <strong class="lb-podium-name">${safe(row.displayName)}${isMe ? '<i class="lb-me-tag">我</i>' : ''}</strong>
              <small class="lb-podium-handle">@${safe(row.username)}</small>
            </div>
          </div>
          ${renderTaskBadges(row, true)}
          <div class="lb-podium-foot">
            <div class="lb-podium-sub">${activeBoard === 'topCard' ? renderCardChip(row) : safe(renderSecondaryDetail(row, activeBoard))}</div>
            <div class="lb-podium-actions">
              ${
                canGift && !isMe
                  ? `<button type="button" class="lb-mini-gift" data-lb-gift-to="${safe(row.userId)}" title="赠送图鉴给 ${safe(row.displayName)}">${icon('gift')}<span>赠卡</span></button>`
                  : ''
              }
              <span class="lb-inspect-hint">档案 ›</span>
            </div>
          </div>
        </article>`;
      })
      .join('')}
  </div>`;
}

function renderListRows(list: LeaderboardRow[], startRank: number, currentUserId: string | null): string {
  if (!list.length) return '';
  const canGift = getCachedRuntimeConfig().features.social && Boolean(currentUserId);
  const meta = boardMeta(activeBoard);

  return `<div class="lb-table-card">
    <div class="lb-table-head">
      <span>全服榜单明细 · 共 ${number(totalCount)} 位史官</span>
      <small>${safe(meta.metricName)}</small>
    </div>
    <div class="lb-list" role="list">
      ${list
        .map((row, idx) => {
          const rank = startRank + idx;
          const isMe = !!currentUserId && row.userId === currentUserId;
          const rankClass = rank <= 3 ? ` is-top-${rank}` : '';
          const detailHtml =
            activeBoard === 'topCard'
              ? renderCardChip(row)
              : `<span class="lb-row-meta">${safe(renderSecondaryDetail(row, activeBoard))}</span>`;
          return `<div class="lb-row${isMe ? ' is-me' : ''} is-clickable" role="listitem" data-lb-player="${safe(row.userId)}" tabindex="0" title="点击查看 ${safe(row.displayName)} 的档案与图鉴">
            <span class="lb-rank-num${rankClass}">#${number(rank)}</span>
            <div class="px-avatar-frame px-avatar-frame--row">${renderPixelAvatarSvg(row.avatarCardKey, row.username, { alt: row.displayName })}</div>
            <div class="lb-row-player">
              <div class="lb-row-title">
                <strong>${safe(row.displayName)}</strong>
                <small>@${safe(row.username)}</small>
                ${isMe ? '<i class="lb-me-tag">我</i>' : ''}
                ${renderTaskBadges(row, false)}
              </div>
              <div class="lb-row-sub">${detailHtml}</div>
            </div>
            <div class="lb-row-val">
              <b>${safe(formatPrimaryValue(row, activeBoard))}</b>
              ${activeBoard !== 'composite' ? `<small>Lv.${number(row.level)}</small>` : ''}
            </div>
            <div class="lb-row-actions">
              ${
                canGift && !isMe
                  ? `<button type="button" class="lb-row-gift-btn" data-lb-gift-to="${safe(row.userId)}" title="赠送图鉴给 ${safe(row.displayName)}">${icon('gift')}<span>赠卡</span></button>`
                  : ''
              }
              <span class="lb-row-arrow" aria-hidden="true">›</span>
            </div>
          </div>`;
        })
        .join('')}
    </div>
  </div>`;
}

function renderMyBar(): string {
  const auth = getAuthState();
  if (!auth.user || !auth.profile) {
    return `<div class="lb-my-bar is-guest">
      <div class="lb-my-copy">
        <strong>还没有登上全服排行榜？</strong>
        <span>登录或注册账号后自动同步云端存档并参与五维排行</span>
      </div>
      <button type="button" class="lb-cta-btn" data-lb-open-auth>登录 / 注册</button>
    </div>`;
  }

  if (auth.profile.leaderboardHidden) {
    return `<div class="lb-my-bar">
      <div class="lb-my-rank-pill">我的排名 · 已隐藏</div>
      <div class="lb-my-copy">
        <strong>${safe(auth.profile.displayName)}</strong>
        <span>你的账号当前处于隐藏榜单状态</span>
      </div>
    </div>`;
  }

  if (!myRank?.entry) {
    return `<div class="lb-my-bar">
      <div class="lb-my-rank-pill">我的排名 · 未上榜</div>
      <div class="lb-my-copy">
        <strong>${safe(auth.profile.displayName)} · 尚未同步成绩</strong>
        <span>点击右侧按钮立即将当前档案上传至排行榜</span>
      </div>
      <button type="button" class="lb-cta-btn" data-lb-sync-now>立即上榜</button>
    </div>`;
  }

  if (activeBoard === 'luck' && !myRank.eligible) {
    const need = Math.max(1, LUCK_MIN_CARDS - myRank.entry.totalCards);
    return `<div class="lb-my-bar">
      <div class="lb-my-rank-pill">我的排名 · 未入榜</div>
      <div class="lb-my-copy">
        <strong>${safe(auth.profile.displayName)} · 暂未满足欧气榜门槛</strong>
        <span>还差 ${number(need)} 张卡片即可入榜（当前 ${number(myRank.entry.totalCards)}/${LUCK_MIN_CARDS}）</span>
      </div>
    </div>`;
  }

  const rankLabel = myRank.rank ? `我的排名 · 第 ${number(myRank.rank)} 名` : '我的排名 · 未上榜';
  return `<div class="lb-my-bar is-ranked">
    <div class="lb-my-rank-pill">${rankLabel}</div>
    <div class="px-avatar-frame px-avatar-frame--sm">${renderPixelAvatarSvg(myRank.entry.avatarCardKey, myRank.entry.username, { alt: myRank.entry.displayName })}</div>
    <div class="lb-my-copy">
      <strong>${safe(myRank.entry.displayName)} <small>@${safe(myRank.entry.username)}</small></strong>
      <span>${activeBoard === 'topCard' ? `${safe(myRank.entry.topCardName ?? '暂无卡牌')}` : safe(renderSecondaryDetail(myRank.entry, activeBoard))}</span>
      ${renderTaskBadges(myRank.entry, true)}
    </div>
    <div class="lb-my-right">
      <div class="lb-my-score">${safe(formatPrimaryValue(myRank.entry, activeBoard))}</div>
      <button type="button" class="lb-my-archive-btn" data-lb-open-my-archive>我的档案 ›</button>
    </div>
  </div>`;
}

let searchError: string | null = null;
let searchLoading = false;
let searchSeq = 0;

function renderSearchDropdownHtml(): string {
  if (searchLoading) {
    return `<div class="lb-search-results"><p class="lb-search-empty">正在搜索玩家…</p></div>`;
  }
  if (searchError) {
    return `<div class="lb-search-results"><p class="lb-search-empty is-error">${safe(searchError)}</p></div>`;
  }
  if (searchResults === null) return '';
  return `<div class="lb-search-results">
    ${
      searchResults.length === 0
        ? `<p class="lb-search-empty">未找到匹配「${safe(playerQuery)}」的玩家</p>`
        : searchResults
            .map(
              (p) => `<button type="button" class="lb-search-item" data-lb-player="${safe(p.userId)}">
                <span class="px-avatar-frame px-avatar-frame--sm">${renderPixelAvatarSvg(p.avatarCardKey, p.username, { alt: p.displayName })}</span>
                <span class="lb-search-copy">
                  <strong>${safe(p.displayName)} <small>@${safe(p.username)}</small></strong>
                  <span>Lv.${number(p.level)} · ${number(p.totalCards)} 卡 · ${safe(p.luckTitle)}${p.bio ? ` · ${safe(p.bio)}` : ''}</span>
                </span>
                <span class="lb-search-cta">看档案 ›</span>
              </button>`,
            )
            .join('')
    }
  </div>`;
}

function patchSearchDropdown(): void {
  const host = document.getElementById('lbSearchDropdown');
  if (!host) return;
  host.innerHTML = renderSearchDropdownHtml();
  const clearBtn = document.getElementById('lbSearchClearBtn');
  if (clearBtn) clearBtn.hidden = !playerQuery;
  if (getLang() !== 'zh') trNode(host);
}

export function renderLeaderboard(): void {
  const host = document.getElementById('leaderboardBody');
  const summaryEl = document.getElementById('leaderboardSummary');
  if (!host) return;

  const meta = boardMeta(activeBoard);
  const auth = getAuthState();

  setRegionHtml(
    summaryEl,
    renderStatPill({
      icon: 'crown',
      label: meta.label,
      value: `${number(totalCount)} 人`,
      tone: 'gold',
      compact: true,
    }),
  );

  const searchBarHtml = getCachedRuntimeConfig().features.social
    ? `<div class="lb-search-bar" id="lbSearchBar">
        <div class="lb-search-input-wrap">
          ${icon('search')}
          <input type="search" id="lbPlayerSearch" value="${safe(playerQuery)}" aria-label="搜索玩家" placeholder="搜索玩家昵称 / @用户名…" autocomplete="off">
          <button type="button" class="lb-search-clear" id="lbSearchClearBtn" data-lb-clear-search aria-label="清除搜索"${playerQuery ? '' : ' hidden'}>×</button>
        </div>
        <div id="lbSearchDropdown">${renderSearchDropdownHtml()}</div>
      </div>`
    : '';

  const tabsHtml = `<div class="lb-toolbar">
    <div class="lb-tabs" role="tablist" aria-label="排行榜维度">
      ${BOARDS.map(
        (b) => `<button type="button" role="tab" class="tf-pill lb-tab-btn" data-lb-board="${b.id}" aria-selected="${activeBoard === b.id}" aria-pressed="${activeBoard === b.id}">${b.label}</button>`,
      ).join('')}
    </div>
    <div class="lb-toolbar-right">
      ${searchBarHtml}
      <button type="button" class="lb-refresh-btn" data-lb-refresh ${loading ? 'disabled' : ''} aria-label="刷新排行榜" title="刷新排行榜">
        ${icon('refresh')}<span>${loading && rows.length ? '刷新中…' : '刷新'}</span>
      </button>
    </div>
  </div>
  <p class="lb-board-sub">${safe(meta.subtitle)} · 点击任意玩家可查看档案与图鉴</p>`;

  let contentHtml = '';
  if (loading && !rows.length) {
    contentHtml = `<div class="lb-skeleton" aria-busy="true">
      <div class="lb-skel-card"></div>
      <div class="lb-skel-card"></div>
      <div class="lb-skel-card"></div>
    </div>`;
  } else if (loadError) {
    contentHtml = `<div class="lb-empty is-error">
      <strong>无法获取排行榜数据</strong>
      <p>${safe(loadError)}</p>
      <button type="button" class="lb-cta-btn" data-lb-refresh>重新加载</button>
    </div>`;
  } else if (!rows.length) {
    contentHtml = `<div class="lb-empty">
      <strong>虚位以待</strong>
      <p>${activeBoard === 'luck' ? `尚无满 ${LUCK_MIN_CARDS} 张卡的玩家入榜，快来抢占榜首！` : '还没有玩家登上当前榜单，成为第一位史官吧！'}</p>
    </div>`;
  } else {
    const podiumRows = rows.slice(0, 3);
    const listRows = rows.slice(3);
    contentHtml =
      renderPodium(podiumRows, auth.user?.id ?? null) +
      (listRows.length ? renderListRows(listRows, 4, auth.user?.id ?? null) : '') +
      (rows.length < totalCount
        ? `<div class="lb-more-wrap"><button type="button" class="lb-more-btn" data-lb-more ${loading ? 'disabled' : ''}>${loading ? '正在加载更多…' : `加载更多（已显示 ${number(rows.length)} / ${number(totalCount)}）`}</button></div>`
        : '');
  }

  host.innerHTML = `${tabsHtml}<div class="lb-stage">${contentHtml}</div>${renderMyBar()}`;
  if (getLang() !== 'zh') trNode(host);
}

async function loadBoardData(opts?: { append?: boolean; force?: boolean }): Promise<void> {
  const cfg = getCachedRuntimeConfig();
  if (!cfg.features.leaderboard) return;

  const append = opts?.append === true;
  const now = Date.now();
  if (!append && !opts?.force && rows.length > 0 && now - lastFetchAt < 5000) {
    renderLeaderboard();
    return;
  }

  const seq = ++requestSeq;
  loading = true;
  loadError = null;
  renderLeaderboard();

  const offset = append ? rows.length : 0;
  const auth = getAuthState();
  const [boardRes, rankRes] = await Promise.all([
    fetchLeaderboard(activeBoard, PAGE_SIZE, offset),
    !append && auth.user ? fetchMyRank(activeBoard, auth.user.id) : Promise.resolve(myRank),
  ]);

  if (seq !== requestSeq) return;
  loading = false;
  lastFetchAt = Date.now();

  if (boardRes.error) {
    loadError = boardRes.error;
  } else {
    rows = append ? [...rows, ...boardRes.rows] : boardRes.rows;
    totalCount = boardRes.total;
    if (!append) myRank = auth.user ? rankRes : null;
  }
  renderLeaderboard();
}

export function resetLeaderboardState(): void {
  rows = [];
  totalCount = 0;
  myRank = null;
  lastFetchAt = 0;
  playerQuery = '';
  searchResults = null;
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
}

export function showLeaderboard(): void {
  const cfg = getCachedRuntimeConfig();
  if (!cfg.features.leaderboard) return;
  if (app.opening || app.batchOpening || app.chestBusy || app.screen === 'leaderboard') return;
  sfx('nav');
  show('leaderboard');
  void loadBoardData({ force: !rows.length });
}

export function bindLeaderboardEvents(): void {
  app.hooks.showLeaderboard = showLeaderboard;
  app.hooks.renderLeaderboard = renderLeaderboard;

  document.getElementById('leaderboardButton')?.addEventListener('click', showLeaderboard);

  document.getElementById('leaderboardView')?.addEventListener('click', async (event) => {
    const target = event.target as Element;

    const boardBtn = target.closest<HTMLButtonElement>('[data-lb-board]');
    if (boardBtn) {
      const next = boardBtn.dataset.lbBoard as LeaderboardBoardId;
      if (next !== activeBoard) {
        sfx('tick');
        activeBoard = next;
        rows = [];
        totalCount = 0;
        myRank = null;
        void loadBoardData({ force: true });
      }
      return;
    }

    if (target.closest('[data-lb-refresh]')) {
      if (loading) return;
      sfx('tick');
      void loadBoardData({ force: true });
      return;
    }

    if (target.closest('[data-lb-more]')) {
      if (loading) return;
      sfx('tick');
      void loadBoardData({ append: true, force: true });
      return;
    }

    if (target.closest('[data-lb-open-auth]')) {
      app.hooks.openAccountDialog('login');
      return;
    }

    const syncNowBtn = target.closest<HTMLButtonElement>('[data-lb-sync-now]');
    if (syncNowBtn) {
      if (syncNowBtn.disabled) return;
      syncNowBtn.disabled = true;
      const prevLabel = syncNowBtn.textContent ?? '立即上榜';
      syncNowBtn.textContent = tr('同步中…');
      sfx('tick');
      const ok = await pushCloudStateNow();
      if (ok) {
        void loadBoardData({ force: true });
      } else {
        sfx('softDeny');
        if (syncNowBtn.isConnected) {
          syncNowBtn.disabled = false;
          syncNowBtn.textContent = tr('同步失败，点击重试');
          setTimeout(() => {
            if (syncNowBtn.isConnected) syncNowBtn.textContent = prevLabel;
          }, 2400);
        }
      }
      return;
    }

    if (target.closest('[data-lb-open-my-archive]')) {
      app.hooks.showArchiveProfile();
      return;
    }

    const giftBtn = target.closest<HTMLElement>('[data-lb-gift-to]');
    if (giftBtn?.dataset.lbGiftTo) {
      app.hooks.openPlayerProfile(giftBtn.dataset.lbGiftTo, 'gift');
      return;
    }

    const cardChip = target.closest<HTMLButtonElement>('[data-lb-card]');
    if (cardChip) {
      const key = cardChip.dataset.lbCard;
      if (key && validKey(key)) {
        sfx('flip');
        renderPerson(loadPerson(key), 'binder');
      }
      return;
    }

    if (target.closest('[data-lb-clear-search]')) {
      sfx('tick');
      playerQuery = '';
      searchResults = null;
      searchError = null;
      searchLoading = false;
      const input = document.getElementById('lbPlayerSearch') as HTMLInputElement | null;
      if (input) {
        input.value = '';
        input.focus();
      }
      patchSearchDropdown();
      return;
    }

    const playerEl = target.closest<HTMLElement>('[data-lb-player]');
    if (playerEl?.dataset.lbPlayer) {
      searchResults = null;
      searchError = null;
      patchSearchDropdown();
      app.hooks.openPlayerProfile(playerEl.dataset.lbPlayer);
    }
  });

  document.addEventListener('pointerdown', (event) => {
    if (searchResults === null && !searchError && !searchLoading) return;
    if (!(event.target as Element)?.closest?.('#lbSearchBar')) {
      searchResults = null;
      searchError = null;
      searchLoading = false;
      patchSearchDropdown();
    }
  });

  document.getElementById('leaderboardView')?.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && (searchResults !== null || searchError || searchLoading)) {
      event.preventDefault();
      searchResults = null;
      searchError = null;
      searchLoading = false;
      patchSearchDropdown();
      return;
    }
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const targetEl = event.target as Element;
    const playerEl = targetEl.closest<HTMLElement>('[data-lb-player]');
    if (playerEl?.dataset.lbPlayer && !targetEl.closest('[data-lb-card], [data-lb-gift-to]')) {
      event.preventDefault();
      app.hooks.openPlayerProfile(playerEl.dataset.lbPlayer);
    }
  });

  let lbComposing = false;
  const triggerLbSearch = () => {
    if (searchTimer) clearTimeout(searchTimer);
    const trimmed = playerQuery.trim();
    if (!trimmed) {
      searchResults = null;
      searchError = null;
      searchLoading = false;
      patchSearchDropdown();
      return;
    }
    searchLoading = true;
    searchError = null;
    patchSearchDropdown();
    searchTimer = setTimeout(async () => {
      const seq = ++searchSeq;
      const res = await searchPlayers(trimmed, 12);
      if (seq !== searchSeq || playerQuery.trim() !== trimmed) return;
      searchLoading = false;
      if (res.error) {
        searchError = res.error;
        searchResults = null;
      } else {
        searchError = null;
        searchResults = res.players;
      }
      patchSearchDropdown();
    }, 220);
  };

  document.getElementById('leaderboardView')?.addEventListener('compositionstart', (event) => {
    if ((event.target as HTMLElement)?.id === 'lbPlayerSearch') lbComposing = true;
  });
  document.getElementById('leaderboardView')?.addEventListener('compositionend', (event) => {
    if ((event.target as HTMLElement)?.id === 'lbPlayerSearch') {
      lbComposing = false;
      playerQuery = (event.target as HTMLInputElement).value;
      triggerLbSearch();
    }
  });

  document.getElementById('leaderboardView')?.addEventListener('input', (event) => {
    const input = event.target as HTMLElement;
    if (input.id !== 'lbPlayerSearch') return;
    if (lbComposing) return;
    playerQuery = (input as HTMLInputElement).value;
    triggerLbSearch();
  });
}
