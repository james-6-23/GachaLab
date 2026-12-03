import { renderPixelAvatarSvg } from '@/core/pixelAvatar';
import type { AdminApiClient, AdminUserDetail, AdminUserSummary } from './api';
import type { HydratedAdminCard } from './binderHydrator';

type ModalTab = 'overview' | 'binder';
const BINDER_PAGE_SIZE = 12;
const RARITY_KEYS = ['N', 'R', 'SR', 'SSR', 'UR'] as const;

export interface AdminPlayerModalCallbacks {
  onQuickAction: (action: 'reset-pw' | 'edit' | 'ban' | 'reset-progress' | 'delete', user: AdminUserSummary) => void;
  isSelf: (userId: string) => boolean;
}

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => {
    if (ch === '&') return '&amp;';
    if (ch === '<') return '&lt;';
    if (ch === '>') return '&gt;';
    if (ch === '"') return '&quot;';
    return '&#39;';
  });
}

function fmtNum(n: number | null | undefined): string {
  return Number(n ?? 0).toLocaleString();
}

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function fmtLuckBp(bp: number): string {
  return `${(bp / 100).toFixed(1)}%`;
}

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

type HydratorModule = typeof import('./binderHydrator');

export class AdminPlayerBinderModal {
  private dialog: HTMLDialogElement | null = null;
  private hydratorPromise: Promise<HydratorModule> | null = null;
  private hydrator: HydratorModule | null = null;

  private currentDetail: AdminUserDetail | null = null;
  private hydratedCards: HydratedAdminCard[] = [];
  private activeTab: ModalTab = 'overview';
  private inspectedCard: HydratedAdminCard | null = null;
  private loading = false;
  private loadSeq = 0;

  // Binder filters
  private tierFilter: number | null = null;
  private famousOnly = false;
  private favoriteOnly = false;
  private giftedOnly = false;
  private searchText = '';
  private binderPage = 0;

  private readonly api: AdminApiClient;
  private readonly callbacks: AdminPlayerModalCallbacks;

  constructor(api: AdminApiClient, callbacks: AdminPlayerModalCallbacks) {
    this.api = api;
    this.callbacks = callbacks;
  }

  private ensureDialog(): HTMLDialogElement {
    if (this.dialog && this.dialog.isConnected) return this.dialog;
    const dlg = document.createElement('dialog');
    dlg.id = 'admPlayerBinderDialog';
    dlg.className = 'admin-dialog admin-dialog--wide';
    dlg.setAttribute('closedby', 'any');
    dlg.setAttribute('aria-labelledby', 'admPlayerModalTitle');

    // Safari fallback for closedby="any" light-dismiss (per Modern Web Guidance)
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      dlg.addEventListener('click', (event) => {
        if (event.target !== dlg) return;
        const rect = dlg.getBoundingClientRect();
        const inside =
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width;
        if (!inside) dlg.close();
      });
    }

    dlg.addEventListener('close', () => {
      this.hydrator?.stopAdminPortraits();
    });

    document.body.appendChild(dlg);
    this.dialog = dlg;
    return dlg;
  }

  isOpen(): boolean {
    return Boolean(this.dialog?.open);
  }

  close(): void {
    if (this.dialog?.open) this.dialog.close();
  }

  private loadHydrator(): Promise<HydratorModule> {
    if (!this.hydratorPromise) {
      this.hydratorPromise = import('./binderHydrator').then((mod) => {
        this.hydrator = mod;
        return mod;
      });
    }
    return this.hydratorPromise;
  }

  async open(userId: string, initialTab: ModalTab = 'overview'): Promise<void> {
    const dlg = this.ensureDialog();
    const seq = ++this.loadSeq;
    this.activeTab = initialTab;
    this.inspectedCard = null;
    this.tierFilter = null;
    this.famousOnly = false;
    this.favoriteOnly = false;
    this.giftedOnly = false;
    this.searchText = '';
    this.binderPage = 0;
    this.hydratedCards = [];
    this.currentDetail = null;
    this.loading = true;

    this.renderShellLoading();
    if (!dlg.open) dlg.showModal();

    const [res, hydrator] = await Promise.all([this.api.getUser(userId), this.loadHydrator()]);
    if (seq !== this.loadSeq) return;
    this.loading = false;

    if (!res.ok) {
      this.renderShellError(res.error);
      return;
    }

    this.currentDetail = res.data;
    this.hydratedCards = hydrator.hydrateAdminCollection(res.data.collection);
    this.render();
  }

  private renderShellLoading(): void {
    const dlg = this.ensureDialog();
    dlg.innerHTML = `<div class="adm-pm-head">
      <div class="adm-pm-head-title">
        <h2 id="admPlayerModalTitle">玩家档案与图鉴</h2>
        <span class="adm-pm-head-pill">加载中…</span>
      </div>
      <button type="button" class="admin-dialog-close" data-adm-pm-close aria-label="关闭">×</button>
    </div>
    <div class="adm-pm-loading">
      <div class="adm-spinner"></div>
      <p>正在拉取玩家档案与全量图鉴数据…</p>
    </div>`;
    dlg.querySelector('[data-adm-pm-close]')?.addEventListener('click', () => dlg.close());
  }

  private renderShellError(msg: string): void {
    const dlg = this.ensureDialog();
    dlg.innerHTML = `<div class="adm-pm-head">
      <div class="adm-pm-head-title"><h2 id="admPlayerModalTitle">玩家档案与图鉴</h2></div>
      <button type="button" class="admin-dialog-close" data-adm-pm-close aria-label="关闭">×</button>
    </div>
    <div class="adm-pm-loading">
      <p class="admin-msg is-error">${esc(msg)}</p>
      <button type="button" class="adm-btn" data-adm-pm-close>关闭</button>
    </div>`;
    dlg.querySelectorAll('[data-adm-pm-close]').forEach((b) => b.addEventListener('click', () => dlg.close()));
  }

  private renderLeftColumn(detail: AdminUserDetail): string {
    const { user, saveMeta, giftStats } = detail;
    const stats = user.stats;
    const self = this.callbacks.isSelf(user.id);
    const onlineLabel = user.isOnline
      ? user.sseConnected
        ? `实时在线${(user.onlineConnections ?? 0) > 1 ? ` · ${user.onlineConnections} 标签` : ''}`
        : '近期活跃'
      : '离线';

    return `<aside class="adm-pm-left">
      <div class="adm-pm-id-card">
        <div class="adm-pm-identity">
          <div class="adm-pm-avatar">
            ${renderPixelAvatarSvg(user.avatarCardKey, user.username, { alt: user.displayName })}
            <span class="adm-presence-dot${user.isOnline ? ' is-online' : ''}" title="${esc(onlineLabel)}"></span>
          </div>
          <div class="adm-pm-id-copy">
            <strong>${esc(user.displayName)}${self ? '<i class="adm-self-tag">当前管理员</i>' : ''}</strong>
            <small>@${esc(user.username)}</small>
            <span class="adm-pm-online-pill${user.isOnline ? ' is-online' : ''}">
              <i></i>${esc(onlineLabel)}
            </span>
          </div>
        </div>

        <p class="adm-pm-bio${user.bio ? '' : ' is-empty'}">
          ${user.bio ? esc(user.bio) : '这位史官还没有填写个性签名。'}
        </p>

        <div class="adm-pm-flags">
          ${user.role === 'admin' ? '<span class="adm-badge adm-badge--admin">管理员</span>' : ''}
          ${user.isBanned ? '<span class="adm-badge adm-badge--banned">已封禁</span>' : '<span class="adm-badge">正常</span>'}
          ${user.leaderboardHidden ? '<span class="adm-badge adm-badge--hidden">已隐榜</span>' : ''}
          <span class="adm-badge adm-badge--soft">${user.archivePublic !== false ? '图鉴公开' : '私密图鉴(管理可见)'}</span>
          <span class="adm-badge adm-badge--soft">${user.acceptGifts !== false ? '接收赠卡' : '拒收赠卡'}</span>
        </div>

        <div class="adm-pm-luck">
          <span>${esc(stats?.luckTitle ?? '初入史册')}</span>
          ${stats && stats.totalCards >= 20 ? `<b>SR+ ${fmtLuckBp(stats.luckRateBp)}</b>` : '<small>满 20 卡解锁欧气</small>'}
        </div>

        <div class="adm-pm-kpi-grid">
          <div class="adm-pm-kpi"><span>等级</span><b>Lv.${fmtNum(stats?.level ?? 1)}</b></div>
          <div class="adm-pm-kpi"><span>已收录</span><b>${fmtNum(this.hydratedCards.length || stats?.totalCards || 0)}</b></div>
          <div class="adm-pm-kpi"><span>历史名人</span><b>${fmtNum(stats?.historicalUnique ?? 0)}</b></div>
          <div class="adm-pm-kpi"><span>综合分</span><b>${fmtNum(stats?.compositeScore ?? 0)}</b></div>
          <div class="adm-pm-kpi"><span>点亮大区</span><b>${fmtNum(stats?.litRegions ?? 0)}/10</b></div>
          <div class="adm-pm-kpi"><span>覆盖国家</span><b>${fmtNum(stats?.nationsCount ?? 0)}</b></div>
        </div>

        <div class="adm-pm-meta-box">
          <div><span>云端存档</span><b>${saveMeta ? `v${saveMeta.saveVersion} · rev #${saveMeta.revision} · ${fmtBytes(saveMeta.sizeBytes)}` : '尚未上传'}</b></div>
          <div><span>社交赠卡</span><b>送出 ${fmtNum(giftStats?.sentTotal ?? 0)} · 已领 ${fmtNum(giftStats?.claimedReceived ?? 0)} · 待领 ${fmtNum(giftStats?.pendingReceived ?? 0)}</b></div>
          ${user.device ? `<div><span>当前设备</span><b>${esc(user.device)}</b></div>` : ''}
        </div>

        <div class="adm-pm-actions">
          <button type="button" class="adm-btn adm-btn--info adm-btn--sm" data-pm-act="reset-pw">重置密码</button>
          <button type="button" class="adm-btn adm-btn--sm" data-pm-act="edit">编辑资料</button>
          <button type="button" class="adm-btn adm-btn--sm${user.isBanned ? ' adm-btn--primary' : ''}" data-pm-act="ban" ${self ? 'disabled' : ''}>${user.isBanned ? '解封账号' : '封禁账号'}</button>
          <button type="button" class="adm-btn adm-btn--sm" data-pm-act="reset-progress">清榜/清档</button>
          <button type="button" class="adm-btn adm-btn--danger adm-btn--sm" data-pm-act="delete" ${self ? 'disabled' : ''}>删除账号</button>
        </div>
      </div>
    </aside>`;
  }

  private renderOverviewTab(detail: AdminUserDetail): string {
    const { user, saveMeta } = detail;
    const stats = user.stats;
    const topSix = this.hydratedCards.slice(0, 6);
    const tierCounts = [0, 0, 0, 0, 0];
    for (const c of this.hydratedCards) {
      const t = Math.max(0, Math.min(4, c.person.tier));
      tierCounts[t] += 1;
    }
    const urCnt = this.hydratedCards.length > 0 ? tierCounts[4] : (stats?.urCount ?? 0);
    const ssrCnt = this.hydratedCards.length > 0 ? tierCounts[3] : (stats?.ssrCount ?? 0);
    const srCnt = this.hydratedCards.length > 0 ? tierCounts[2] : (stats?.srCount ?? 0);
    const rCnt = tierCounts[1];
    const nCnt = tierCounts[0];

    const topCardGrade = stats ? RARITY_KEYS[Math.max(0, Math.min(4, stats.topCardTier))] : 'N';

    return `<div class="adm-pm-overview">
      <section class="adm-pm-card">
        <h4>馆藏稀有度分布</h4>
        <div class="adm-pm-rarity-row">
          <div class="adm-r-stat UR"><span class="adm-r-pill UR">UR</span><b>${fmtNum(urCnt)}</b></div>
          <div class="adm-r-stat SSR"><span class="adm-r-pill SSR">SSR</span><b>${fmtNum(ssrCnt)}</b></div>
          <div class="adm-r-stat SR"><span class="adm-r-pill SR">SR</span><b>${fmtNum(srCnt)}</b></div>
          <div class="adm-r-stat R"><span class="adm-r-pill R">R</span><b>${fmtNum(rCnt)}</b></div>
          <div class="adm-r-stat N"><span class="adm-r-pill N">N</span><b>${fmtNum(nCnt)}</b></div>
          <div class="adm-r-stat DRAW"><span>总开包</span><b>${fmtNum(stats?.draws ?? 0)}</b></div>
        </div>
        ${
          stats && (stats.timeSpanYears ?? 0) > 0
            ? `<div class="adm-pm-span-banner">藏品横跨人类历史 <strong>${fmtNum(stats.timeSpanYears)}</strong> 年 · 覆盖 <strong>${fmtNum(stats.nationsCount)}</strong> 个国家与地区 · 编年史 ${fmtNum(stats.chronicles)} 卷</div>`
            : ''
        }
      </section>

      ${
        stats?.topCardName
          ? `<section class="adm-pm-card">
              <h4>镇馆代表卡</h4>
              <button type="button" class="adm-showcase-btn rarity-frame ${topCardGrade}" ${stats.topCardKey ? `data-pm-card="${esc(stats.topCardKey)}"` : 'disabled'}>
                <span class="adm-r-pill ${topCardGrade}">${topCardGrade}</span>
                <div class="adm-showcase-copy">
                  <strong>${esc(stats.topCardName)}</strong>
                  <small>单卡综合评分 ${fmtNum(stats.topCardScore)} 分 · 点击查看完整卡片档案</small>
                </div>
                <span class="adm-showcase-arrow">›</span>
              </button>
            </section>`
          : ''
      }

      <section class="adm-pm-card">
        <div class="adm-pm-sec-head">
          <h4>精选藏品（共 ${fmtNum(this.hydratedCards.length)} 张）</h4>
          ${
            this.hydratedCards.length > 0
              ? `<button type="button" class="adm-btn adm-btn--sm adm-btn--primary" data-pm-switch="binder">浏览完整图鉴 ›</button>`
              : ''
          }
        </div>
        ${
          topSix.length === 0
            ? `<p class="adm-muted-note">该玩家暂无已同步的图鉴卡片。</p>`
            : `<div class="adm-mini-grid">
                ${topSix
                  .map(
                    (c) => `<button type="button" class="adm-mini-card rarity-frame ${c.grade}" data-pm-card="${esc(c.key)}">
                      <span class="adm-mini-thumb"><canvas width="112" height="64" data-pm-canvas="${esc(c.key)}" aria-hidden="true"></canvas></span>
                      <span class="adm-mini-body">
                        <span class="adm-mini-top">
                          <span class="adm-r-pill ${c.grade}">${c.grade}</span>
                          ${c.isFavorite ? '<span class="adm-heart">♥</span>' : ''}
                          ${c.isGifted ? '<span class="adm-gift-dot">🎁</span>' : ''}
                        </span>
                        <strong>${esc(c.displayName)}</strong>
                        <small>${esc(c.person.nation || c.person.place)} · ${c.person.score}分</small>
                      </span>
                    </button>`,
                  )
                  .join('')}
              </div>`
        }
      </section>

      <section class="adm-pm-card">
        <h4>账号与同步元信息</h4>
        <div class="adm-pm-kv-grid">
          <div><span>账号 UUID</span><b class="adm-mono">${esc(user.id)}</b></div>
          <div><span>注册时间</span><b>${esc(fmtTime(user.createdAt))}</b></div>
          <div><span>最近登录</span><b>${esc(fmtTime(user.lastSignInAt))}</b></div>
          <div><span>最近活跃</span><b>${esc(fmtTime(user.lastActiveAt))}</b></div>
          <div><span>存档同步</span><b>${esc(fmtTime(saveMeta?.updatedAt))}</b></div>
          <div><span>收藏数</span><b>${fmtNum(saveMeta?.favoritesCount ?? 0)} 张</b></div>
        </div>
      </section>
    </div>`;
  }

  private renderBinderTab(detail: AdminUserDetail): string {
    const q = this.searchText.trim().toLowerCase();
    const filtered = this.hydratedCards.filter((c) => {
      if (this.tierFilter !== null && c.person.tier !== this.tierFilter) return false;
      if (this.famousOnly && !c.person.historical) return false;
      if (this.favoriteOnly && !c.isFavorite) return false;
      if (this.giftedOnly && !c.isGifted) return false;
      if (q) {
        const hay = `${c.displayName} ${c.originalName} ${c.person.nation} ${c.person.place} ${c.person.role ?? ''} ${c.person.era}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / BINDER_PAGE_SIZE));
    this.binderPage = Math.max(0, Math.min(this.binderPage, totalPages - 1));
    const slice = filtered.slice(this.binderPage * BINDER_PAGE_SIZE, (this.binderPage + 1) * BINDER_PAGE_SIZE);

    return `<div class="adm-pm-binder">
      ${
        detail.user.archivePublic === false
          ? `<div class="adm-pm-notice">🔒 该玩家将图鉴设为了「私密」，当前以管理员全览权限查看全部藏品。</div>`
          : ''
      }

      <div class="adm-pm-filterbar">
        <input type="search" id="admPmSearch" class="admin-input adm-pm-search" value="${esc(this.searchText)}" placeholder="搜姓名、国家、职业、时代…" autocomplete="off">
        <div class="adm-pm-chips">
          <button type="button" class="adm-chip${this.tierFilter === null ? ' is-on' : ''}" data-pm-tier="all">全部</button>
          ${[4, 3, 2, 1, 0]
            .map(
              (t) =>
                `<button type="button" class="adm-chip${this.tierFilter === t ? ' is-on' : ''}" data-pm-tier="${t}">${RARITY_KEYS[t]}</button>`,
            )
            .join('')}
          <button type="button" class="adm-chip${this.famousOnly ? ' is-on' : ''}" data-pm-famous>名人</button>
          <button type="button" class="adm-chip${this.favoriteOnly ? ' is-on' : ''}" data-pm-fav>收藏 ♥</button>
          <button type="button" class="adm-chip${this.giftedOnly ? ' is-on' : ''}" data-pm-gifted>获赠 🎁</button>
        </div>
      </div>

      <div class="adm-pm-count">匹配 <b>${fmtNum(filtered.length)}</b> / ${fmtNum(this.hydratedCards.length)} 张卡片（点击任意卡片查看完整六维属性与天赋详情）</div>

      ${
        slice.length === 0
          ? `<div class="adm-pm-empty">没有符合筛选条件的卡片</div>`
          : `<div class="adm-binder-grid">
              ${slice
                .map(
                  (c) => `<button type="button" class="adm-binder-tile rarity-frame ${c.grade}" data-pm-card="${esc(c.key)}">
                    <span class="adm-tile-thumb"><canvas width="144" height="82" data-pm-canvas="${esc(c.key)}" aria-hidden="true"></canvas></span>
                    <span class="adm-tile-meta">
                      <span class="adm-tile-top">
                        <span class="adm-r-pill ${c.grade}">${c.grade}</span>
                        <span class="adm-tile-score">${c.person.score}分</span>
                        ${c.isFavorite ? '<span class="adm-heart" title="已收藏">♥</span>' : ''}
                        ${c.isGifted ? '<span class="adm-gift-dot" title="获赠">🎁</span>' : ''}
                      </span>
                      <strong>${esc(c.displayName)}</strong>
                      <small>${esc(c.yearLabel)} · ${esc(c.person.nation || c.person.place)}</small>
                    </span>
                  </button>`,
                )
                .join('')}
            </div>`
      }

      ${
        totalPages > 1
          ? `<div class="adm-pm-pager">
              <button type="button" class="adm-btn adm-btn--sm" data-pm-page="${this.binderPage - 1}" ${this.binderPage === 0 ? 'disabled' : ''}>上一页</button>
              <span>第 ${this.binderPage + 1} / ${totalPages} 页</span>
              <button type="button" class="adm-btn adm-btn--sm" data-pm-page="${this.binderPage + 1}" ${this.binderPage >= totalPages - 1 ? 'disabled' : ''}>下一页</button>
            </div>`
          : ''
      }
    </div>`;
  }

  private paintVisibleCanvases(): void {
    const dlg = this.dialog;
    if (!dlg || !this.hydrator) return;
    const byKey = new Map(this.hydratedCards.map((c) => [c.key, c]));

    dlg.querySelectorAll<HTMLCanvasElement>('[data-pm-canvas]').forEach((canvas) => {
      const key = canvas.dataset.pmCanvas;
      if (!key) return;
      const entry = byKey.get(key);
      if (entry) this.hydrator!.paintAdminPortrait(canvas, entry.person);
    });

    const ciCanvas = dlg.querySelector<HTMLCanvasElement>('[data-adm-ci-canvas]');
    if (ciCanvas && this.inspectedCard) {
      this.hydrator.paintAdminPortrait(ciCanvas, this.inspectedCard.person);
    }
  }

  private render(): void {
    const dlg = this.ensureDialog();
    const detail = this.currentDetail;
    if (!detail) return;

    const rightContent =
      this.inspectedCard && this.hydrator
        ? this.hydrator.renderCardInspectorHtml(this.inspectedCard)
        : this.activeTab === 'overview'
          ? this.renderOverviewTab(detail)
          : this.renderBinderTab(detail);

    dlg.innerHTML = `<div class="adm-pm-head">
      <div class="adm-pm-head-title">
        <h2 id="admPlayerModalTitle">${esc(detail.user.displayName)} 的玩家档案</h2>
        <span class="adm-pm-head-pill">Lv.${fmtNum(detail.user.stats?.level ?? 1)} · ${fmtNum(this.hydratedCards.length)} 卡</span>
      </div>
      <button type="button" class="admin-dialog-close" data-adm-pm-close aria-label="关闭">×</button>
    </div>
    <div class="adm-pm-body">
      ${this.renderLeftColumn(detail)}
      <section class="adm-pm-right">
        ${
          this.inspectedCard
            ? ''
            : `<div class="adm-pm-tablist" role="tablist" aria-label="玩家档案分区">
                <button type="button" role="tab" class="adm-pm-tab" aria-selected="${this.activeTab === 'overview' ? 'true' : 'false'}" data-pm-tab="overview">档案概览</button>
                <button type="button" role="tab" class="adm-pm-tab" aria-selected="${this.activeTab === 'binder' ? 'true' : 'false'}" data-pm-tab="binder">Ta 的图鉴 (${fmtNum(this.hydratedCards.length)})</button>
              </div>`
        }
        <div class="adm-pm-scroll">${rightContent}</div>
      </section>
    </div>`;

    this.bindEvents(dlg, detail);
    this.paintVisibleCanvases();
  }

  private bindEvents(dlg: HTMLDialogElement, detail: AdminUserDetail): void {
    dlg.querySelectorAll('[data-adm-pm-close]').forEach((b) => b.addEventListener('click', () => dlg.close()));

    dlg.querySelectorAll<HTMLButtonElement>('[data-pm-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = (btn.dataset.pmTab as ModalTab) ?? 'overview';
        this.inspectedCard = null;
        this.render();
      });
    });

    dlg.querySelectorAll<HTMLButtonElement>('[data-pm-switch]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = (btn.dataset.pmSwitch as ModalTab) ?? 'binder';
        this.inspectedCard = null;
        this.render();
      });
    });

    dlg.querySelector<HTMLButtonElement>('[data-adm-ci-back]')?.addEventListener('click', () => {
      this.inspectedCard = null;
      this.render();
    });

    dlg.querySelectorAll<HTMLButtonElement>('[data-pm-card]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.pmCard;
        if (!key || !this.hydrator) return;
        const found =
          this.hydratedCards.find((c) => c.key === key) ??
          this.hydrator.hydrateSingleCard(key, detail.collection);
        if (found) {
          this.inspectedCard = found;
          this.render();
        }
      });
    });

    const searchInput = dlg.querySelector<HTMLInputElement>('#admPmSearch');
    if (searchInput) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      searchInput.addEventListener('input', () => {
        this.searchText = searchInput.value;
        this.binderPage = 0;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          const pos = searchInput.selectionStart ?? this.searchText.length;
          this.render();
          const nextInput = dlg.querySelector<HTMLInputElement>('#admPmSearch');
          if (nextInput) {
            nextInput.focus();
            nextInput.setSelectionRange(pos, pos);
          }
        }, 120);
      });
    }

    dlg.querySelectorAll<HTMLButtonElement>('[data-pm-tier]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const raw = btn.dataset.pmTier;
        this.tierFilter = raw === 'all' ? null : Number(raw);
        this.binderPage = 0;
        this.render();
      });
    });

    dlg.querySelector<HTMLButtonElement>('[data-pm-famous]')?.addEventListener('click', () => {
      this.famousOnly = !this.famousOnly;
      this.binderPage = 0;
      this.render();
    });

    dlg.querySelector<HTMLButtonElement>('[data-pm-fav]')?.addEventListener('click', () => {
      this.favoriteOnly = !this.favoriteOnly;
      this.binderPage = 0;
      this.render();
    });

    dlg.querySelector<HTMLButtonElement>('[data-pm-gifted]')?.addEventListener('click', () => {
      this.giftedOnly = !this.giftedOnly;
      this.binderPage = 0;
      this.render();
    });

    dlg.querySelectorAll<HTMLButtonElement>('[data-pm-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.binderPage = Number(btn.dataset.pmPage ?? 0);
        this.render();
      });
    });

    dlg.querySelectorAll<HTMLButtonElement>('[data-pm-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.pmAct as 'reset-pw' | 'edit' | 'ban' | 'reset-progress' | 'delete';
        dlg.close();
        this.callbacks.onQuickAction(act, detail.user);
      });
    });
  }
}
