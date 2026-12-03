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
  // Display visual podium order: #2, #1, #3 on wide viewports when 3 players exist
  const order = topThree.length >= 3 ? [1, 0, 2] : topThree.map((_, i) => i);
  const medals = ['1', '2', '3'];

  return `<div class="lb-podium" role="list" aria-label="前三名">
    ${order
      .map((idx) => {
        const row = topThree[idx];
        const isMe = !!currentUserId && row.userId === currentUserId;
        const place = idx + 1;
        return `<article class="lb-podium-card place-${place}${isMe ? ' is-me' : ''}" role="listitem">
          <div class="lb-podium-rank">
            ${place === 1 ? `<span class="lb-crown" aria-hidden="true">${icon('crown')}</span>` : ''}
            <b>#${medals[idx]}</b>
          </div>
          <div class="px-avatar-frame px-avatar-frame--podium">${renderPixelAvatarSvg(row.avatarCardKey, row.username, { alt: row.displayName })}</div>
          <strong class="lb-podium-name">${safe(row.displayName)}${isMe ? '<i class="lb-me-tag">我</i>' : ''}</strong>
          <small class="lb-podium-handle">@${safe(row.username)}</small>
          <div class="lb-podium-score">${safe(formatPrimaryValue(row, activeBoard))}</div>
          <div class="lb-podium-sub">${activeBoard === 'topCard' ? renderCardChip(row) : safe(renderSecondaryDetail(row, activeBoard))}</div>
        </article>`;
      })
      .join('')}
  </div>`;
}

function renderListRows(list: LeaderboardRow[], startRank: number, currentUserId: string | null): string {
  if (!list.length) return '';
  return `<div class="lb-list" role="list">
    ${list
      .map((row, idx) => {
        const rank = startRank + idx;
        const isMe = !!currentUserId && row.userId === currentUserId;
        const detailHtml =
          activeBoard === 'topCard'
            ? renderCardChip(row)
            : `<span class="lb-row-meta">${safe(renderSecondaryDetail(row, activeBoard))}</span>`;
        return `<div class="lb-row${isMe ? ' is-me' : ''}" role="listitem">
          <span class="lb-rank-num">#${number(rank)}</span>
          <div class="px-avatar-frame px-avatar-frame--row">${renderPixelAvatarSvg(row.avatarCardKey, row.username, { alt: row.displayName })}</div>
          <div class="lb-row-player">
            <div class="lb-row-title">
              <strong>${safe(row.displayName)}</strong>
              <small>@${safe(row.username)}</small>
              ${isMe ? '<i class="lb-me-tag">我</i>' : ''}
            </div>
            <div class="lb-row-sub">${detailHtml}</div>
          </div>
          <div class="lb-row-val">
            <b>${safe(formatPrimaryValue(row, activeBoard))}</b>
            ${activeBoard !== 'composite' ? `<small>Lv.${number(row.level)}</small>` : ''}
          </div>
        </div>`;
      })
      .join('')}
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
      <div class="lb-my-copy">
        <strong>${safe(auth.profile.displayName)}</strong>
        <span>你的账号当前处于隐藏榜单状态</span>
      </div>
    </div>`;
  }

  if (!myRank?.entry) {
    return `<div class="lb-my-bar">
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
      <div class="lb-my-copy">
        <strong>${safe(auth.profile.displayName)} · 暂未满足欧气榜门槛</strong>
        <span>还差 ${number(need)} 张卡片即可入榜（当前 ${number(myRank.entry.totalCards)}/${LUCK_MIN_CARDS}）</span>
      </div>
    </div>`;
  }

  return `<div class="lb-my-bar is-ranked">
    <div class="lb-my-rank-pill">${myRank.rank ? `第 ${number(myRank.rank)} 名` : '未上榜'}</div>
    <div class="px-avatar-frame px-avatar-frame--row">${renderPixelAvatarSvg(myRank.entry.avatarCardKey, myRank.entry.username, { alt: myRank.entry.displayName })}</div>
    <div class="lb-my-copy">
      <strong>${safe(myRank.entry.displayName)} <small>@${safe(myRank.entry.username)}</small></strong>
      <span>${activeBoard === 'topCard' ? `${safe(myRank.entry.topCardName ?? '暂无卡牌')}` : safe(renderSecondaryDetail(myRank.entry, activeBoard))}</span>
    </div>
    <div class="lb-my-score">${safe(formatPrimaryValue(myRank.entry, activeBoard))}</div>
  </div>`;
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

  const tabsHtml = `<div class="lb-tabs-row">
    <div class="lb-tabs" role="tablist" aria-label="排行榜维度">
      ${BOARDS.map(
        (b) => `<button type="button" role="tab" class="tf-pill lb-tab-btn" data-lb-board="${b.id}" aria-selected="${activeBoard === b.id}" aria-pressed="${activeBoard === b.id}">${b.label}</button>`,
      ).join('')}
    </div>
    <button type="button" class="lb-refresh-btn" data-lb-refresh ${loading ? 'disabled' : ''} aria-label="刷新排行榜" title="刷新排行榜">
      ${icon('refresh')}<span>刷新</span>
    </button>
  </div>
  <p class="lb-board-sub">${safe(meta.subtitle)}</p>`;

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
    const restRows = rows.slice(3);
    contentHtml =
      renderPodium(podiumRows, auth.user?.id ?? null) +
      renderListRows(restRows, 4, auth.user?.id ?? null) +
      (rows.length < totalCount
        ? `<div class="lb-more-wrap"><button type="button" class="lb-more-btn" data-lb-more ${loading ? 'disabled' : ''}>加载更多（已显示 ${number(rows.length)} / ${number(totalCount)}）</button></div>`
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
      rows = [];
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

    if (target.closest('[data-lb-sync-now]')) {
      sfx('tick');
      const ok = await pushCloudStateNow();
      if (ok) {
        rows = [];
        void loadBoardData({ force: true });
      }
      return;
    }

    const cardChip = target.closest<HTMLButtonElement>('[data-lb-card]');
    if (cardChip) {
      const key = cardChip.dataset.lbCard;
      if (key && validKey(key)) {
        sfx('flip');
        renderPerson(loadPerson(key), 'binder');
      }
    }
  });
}
