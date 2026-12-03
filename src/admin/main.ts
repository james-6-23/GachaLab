import type { SupabaseClient } from '@supabase/supabase-js';
import { renderPixelAvatarSvg } from '@/core/pixelAvatar';
import { loadRuntimeConfig, type PublicRuntimeConfig } from '@/cloud/runtimeConfig';
import { usernameToSyntheticEmail, validateUsername } from '@/core/username';
import {
  createAdminApi,
  type AdminAnalyticsPayload,
  type AdminApiClient,
  type AdminIdentity,
  type AdminUserSummary,
  type AuditLogRow,
  type OnlineUserItem,
} from './api';
import { bindChartTooltips, renderTraffic24hChart, renderTraffic7dChart } from './charts';
import { AdminPlayerBinderModal } from './playerBinderModal';

const ADMIN_TOKEN_KEY = 'gachalab-admin-token';
const LEGACY_SHARED_TOKEN_KEY = 'gachalab-local-token';
const AUTO_REFRESH_MS = 15_000;

type AdminSection = 'overview' | 'online' | 'users' | 'audit';
type ChartRange = '24h' | '7d';

const root = document.getElementById('adminApp')!;

let runtimeCfg: PublicRuntimeConfig | null = null;
let sb: SupabaseClient | null = null;
let api: AdminApiClient | null = null;
let playerModal: AdminPlayerBinderModal | null = null;

let currentAdmin: AdminIdentity | null = null;
let currentSection: AdminSection = 'overview';
let chartRange: ChartRange = '24h';
let autoRefreshEnabled = true;
let autoRefreshTimer: ReturnType<typeof setInterval> | null = null;
let isRefreshing = false;

let analytics: AdminAnalyticsPayload | null = null;
let usersData: AdminUserSummary[] = [];
let usersTotal = 0;
let userPage = 1;
const userPageSize = 20;
let searchQuery = '';
let filterMode = 'all';

let auditLogs: AuditLogRow[] = [];
let auditTotal = 0;
let auditPage = 1;
const auditPageSize = 30;

let banner: { text: string; tempPassword?: string; isError?: boolean } | null = null;

/* ---------------- Utilities ---------------- */

function readLocalToken(): string | null {
  try {
    return localStorage.getItem(ADMIN_TOKEN_KEY);
  } catch {
    return null;
  }
}

function readLegacySharedToken(): string | null {
  try {
    return localStorage.getItem(LEGACY_SHARED_TOKEN_KEY);
  } catch {
    return null;
  }
}

function writeLocalToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(ADMIN_TOKEN_KEY, token);
    else localStorage.removeItem(ADMIN_TOKEN_KEY);
  } catch {}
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

function fmtShortTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

function fmtRelative(iso: string | null | undefined): string {
  if (!iso) return '-';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '-';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 15) return '刚刚';
  if (diffSec < 60) return `${diffSec} 秒前`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时前`;
  const day = Math.floor(hr / 24);
  return `${day} 天前`;
}

function fmtDuration(sinceIso: string | null | undefined): string {
  if (!sinceIso) return '-';
  const ts = Date.parse(sinceIso);
  if (Number.isNaN(ts)) return '-';
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return `${sec} 秒`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} 分钟`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return `${hr} 小时 ${remMin} 分`;
}

function fmtUptime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}天 ${h}小时`;
  if (h > 0) return `${h}小时 ${m}分`;
  return `${m}分钟`;
}

function svgIcon(name: 'overview' | 'online' | 'users' | 'audit' | 'refresh' | 'logout' | 'eye' | 'book' | 'pulse'): string {
  const map: Record<string, string> = {
    overview: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M7 15l4-4 4 3 5-6"/></svg>',
    online: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    audit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8"/><path d="M8 17h5"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
    logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>',
    eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>',
    book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
    pulse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>',
  };
  return `<span class="adm-ico" aria-hidden="true">${map[name] ?? ''}</span>`;
}

function actionBadgeMeta(action: string): { label: string; cls: string } {
  const map: Record<string, { label: string; cls: string }> = {
    reset_password: { label: '重置密码', cls: 'info' },
    update_user: { label: '编辑资料', cls: 'soft' },
    ban_user: { label: '封禁账号', cls: 'danger' },
    unban_user: { label: '解封账号', cls: 'ok' },
    reset_progress: { label: '重置进度', cls: 'warn' },
    delete_user: { label: '删除账号', cls: 'danger' },
  };
  return map[action] ?? { label: action, cls: 'soft' };
}

function formatAuditDetailPills(detail: Record<string, unknown> | undefined): string {
  if (!detail || Object.keys(detail).length === 0) return '<span class="adm-muted-dash">—</span>';
  const labels: Record<string, string> = {
    mode: '方式',
    displayName: '昵称',
    leaderboardHidden: '隐藏榜单',
    role: '角色',
    reason: '原因',
    clearLeaderboard: '清榜单',
    clearSave: '清存档',
  };
  const values: Record<string, string> = {
    generated_temp_password: '生成临时密码',
    manual_password: '指定新密码',
    admin: '管理员',
    player: '普通玩家',
  };
  return `<div class="adm-audit-pills">${Object.entries(detail)
    .map(([k, v]) => {
      const label = labels[k] ?? k;
      const valStr = typeof v === 'boolean' ? (v ? '是' : '否') : (values[String(v)] ?? String(v));
      return `<span class="adm-audit-pill"><em>${esc(label)}</em><b>${esc(valStr)}</b></span>`;
    })
    .join('')}</div>`;
}

/* ---------------- Action Dialogs ---------------- */

function getActionDialog(): HTMLDialogElement {
  let dlg = document.getElementById('adminDialog') as HTMLDialogElement | null;
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'adminDialog';
    dlg.className = 'admin-dialog';
    dlg.setAttribute('closedby', 'any');
    dlg.setAttribute('aria-labelledby', 'adminDialogTitle');
    document.body.appendChild(dlg);
  }
  if (!dlg.dataset.fallbackBound && !('closedBy' in HTMLDialogElement.prototype)) {
    dlg.dataset.fallbackBound = '1';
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
  return dlg;
}

function isAnyModalOpen(): boolean {
  const actDlg = document.getElementById('adminDialog') as HTMLDialogElement | null;
  return Boolean(actDlg?.open || playerModal?.isOpen());
}

function openActionModal(title: string, bodyHtml: string, onMount?: (dlg: HTMLDialogElement) => void): void {
  const dlg = getActionDialog();
  dlg.innerHTML = `<div class="admin-dialog-head">
      <h2 id="adminDialogTitle">${esc(title)}</h2>
      <button type="button" class="admin-dialog-close" data-close aria-label="关闭">×</button>
    </div>
    <div class="admin-dialog-body">${bodyHtml}</div>`;
  dlg.querySelector('[data-close]')?.addEventListener('click', () => dlg.close());
  if (!dlg.open) dlg.showModal();
  onMount?.(dlg);
}

function renderStandaloneNotice(): void {
  root.innerHTML = `<div class="admin-auth-stage">
    <div class="admin-center-card">
      <div class="admin-auth-brand">
        <span class="adm-brand-orb">✦</span>
        <div>
          <h1>GachaLab 管理后台</h1>
          <small>当前为本地单机模式，未启用数据库服务</small>
        </div>
      </div>
      <p>当前实例未启用后台管理服务。请使用数据库模式启动服务端并配置管理员账号后访问本页面。</p>
    </div>
  </div>`;
}

function renderLoginScreen(errorMsg = ''): void {
  stopAutoRefresh();
  const backendBadge = runtimeCfg?.backend === 'sqlite' ? 'SQLite 内置库' : 'Supabase 云端';
  root.innerHTML = `<div class="admin-auth-stage">
    <div class="admin-center-card">
      <div class="admin-auth-brand">
        <span class="adm-brand-orb">✦</span>
        <div>
          <h1>GachaLab 指挥台 <span class="adm-badge adm-badge--admin">${esc(backendBadge)}</span></h1>
          <small>请使用具备管理员权限的账号登录</small>
        </div>
      </div>
      <form id="adminLoginForm" class="admin-form">
        <label class="admin-field">
          <span>管理员用户名</span>
          <input id="admUser" class="admin-input" type="text" required autocomplete="username" placeholder="例如：admin">
        </label>
        <label class="admin-field">
          <span>密码</span>
          <div class="adm-pw-wrap">
            <input id="admPass" class="admin-input" type="password" required autocomplete="current-password" placeholder="请输入密码">
            <button type="button" id="admPassToggle" class="adm-pw-toggle" aria-pressed="false" aria-label="显示密码">显示</button>
          </div>
        </label>
        <p id="admLoginMsg" class="admin-msg${errorMsg ? ' is-error' : ''}">${esc(errorMsg)}</p>
        <div class="admin-auth-footer">
          <button type="submit" id="admLoginSubmit" class="adm-btn adm-btn--primary adm-btn--full">登录管理后台</button>
        </div>
      </form>
    </div>
  </div>`;

  const passInput = document.getElementById('admPass') as HTMLInputElement | null;
  const passToggle = document.getElementById('admPassToggle') as HTMLButtonElement | null;
  passToggle?.addEventListener('click', () => {
    if (!passInput) return;
    const nextShow = passInput.type === 'password';
    passInput.type = nextShow ? 'text' : 'password';
    passToggle.textContent = nextShow ? '隐藏' : '显示';
    passToggle.setAttribute('aria-pressed', String(nextShow));
    passToggle.setAttribute('aria-label', nextShow ? '隐藏密码' : '显示密码');
    passInput.focus();
  });

  const form = document.getElementById('adminLoginForm') as HTMLFormElement | null;
  const submitBtn = document.getElementById('admLoginSubmit') as HTMLButtonElement | null;
  let loggingIn = false;
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (loggingIn) return;
    const msgEl = document.getElementById('admLoginMsg')!;
    const uRaw = (document.getElementById('admUser') as HTMLInputElement).value;
    const pRaw = (document.getElementById('admPass') as HTMLInputElement).value;
    const uCheck = validateUsername(uRaw);
    if (!uCheck.ok) {
      msgEl.textContent = uCheck.error;
      msgEl.className = 'admin-msg is-error';
      return;
    }

    loggingIn = true;
    if (submitBtn) submitBtn.disabled = true;
    msgEl.textContent = '正在验证管理员身份…';
    msgEl.className = 'admin-msg';

    const finishError = (msg: string) => {
      loggingIn = false;
      if (submitBtn) submitBtn.disabled = false;
      msgEl.textContent = msg;
      msgEl.className = 'admin-msg is-error';
    };

    if (runtimeCfg?.backend === 'sqlite') {
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: uCheck.username, password: pRaw }),
        });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok || !payload.token) {
          finishError(payload.error || '用户名或密码不正确');
          return;
        }
        writeLocalToken(payload.token);
      } catch {
        finishError('网络错误，请检查服务是否运行');
        return;
      }
    } else if (sb && runtimeCfg) {
      const email = usernameToSyntheticEmail(uCheck.username, runtimeCfg.authEmailDomain);
      const { error } = await sb.auth.signInWithPassword({ email, password: pRaw });
      if (error) {
        finishError('用户名或密码不正确');
        return;
      }
    }

    const meRes = await api!.me();
    if (!meRes.ok) {
      if (runtimeCfg?.backend === 'sqlite') writeLocalToken(null);
      else await sb?.auth.signOut();
      finishError(meRes.error);
      return;
    }

    currentAdmin = meRes.data.admin;
    initPlayerModal();
    await reloadAllData();
    startAutoRefresh();
  });
}

/* ---------------- Admin Mutations & Modals ---------------- */

function initPlayerModal(): void {
  if (!api) return;
  playerModal = new AdminPlayerBinderModal(api, {
    isSelf: (userId) => currentAdmin?.id === userId,
    onQuickAction: (action, user) => {
      if (action === 'reset-pw') openResetPasswordModal(user);
      else if (action === 'edit') openEditUserModal(user);
      else if (action === 'ban') openBanModal(user);
      else if (action === 'reset-progress') openResetProgressModal(user);
      else if (action === 'delete') openDeleteModal(user);
    },
  });
}

function openPlayerProfile(userId: string, tab: 'overview' | 'binder' = 'overview'): void {
  if (!playerModal) initPlayerModal();
  void playerModal?.open(userId, tab);
}

function openResetPasswordModal(user: AdminUserSummary): void {
  openActionModal(
    `重置密码 · @${user.username}`,
    `<form id="admResetPwForm" class="admin-form">
      <p class="admin-msg">重置后，该玩家在所有已登录设备上的会话将被强制注销。</p>
      <label class="admin-check">
        <input type="checkbox" id="admGenTempPw" checked>
        <span>自动生成 12 位高强度随机临时密码（推荐）</span>
      </label>
      <label class="admin-field" id="admManualPwWrap" style="display:none">
        <span>手动指定新密码（至少 6 位）</span>
        <input id="admManualPw" class="admin-input" type="text" minlength="6" maxlength="72" placeholder="输入新密码">
      </label>
      <p id="admFormMsg" class="admin-msg"></p>
      <div class="admin-dialog-footer">
        <button type="button" class="adm-btn" data-cancel>取消</button>
        <button type="submit" class="adm-btn adm-btn--primary">确认重置</button>
      </div>
    </form>`,
    (dlg) => {
      const genCb = dlg.querySelector<HTMLInputElement>('#admGenTempPw')!;
      const manualWrap = dlg.querySelector<HTMLElement>('#admManualPwWrap')!;
      const manualInput = dlg.querySelector<HTMLInputElement>('#admManualPw')!;
      const msgEl = dlg.querySelector<HTMLElement>('#admFormMsg')!;
      const submitBtn = dlg.querySelector<HTMLButtonElement>('button[type="submit"]');
      let submitting = false;
      dlg.querySelector('[data-cancel]')?.addEventListener('click', () => dlg.close());
      genCb.addEventListener('change', () => {
        manualWrap.style.display = genCb.checked ? 'none' : 'flex';
      });
      dlg.querySelector('#admResetPwForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (submitting) return;
        const generate = genCb.checked;
        const password = manualInput.value;
        if (!generate && password.length < 6) {
          msgEl.textContent = '密码长度至少 6 位';
          msgEl.className = 'admin-msg is-error';
          return;
        }
        submitting = true;
        if (submitBtn) submitBtn.disabled = true;
        msgEl.textContent = '正在重置密码…';
        msgEl.className = 'admin-msg';
        const res = await api!.resetPassword(user.id, generate ? { generate: true } : { password });
        if (!res.ok) {
          submitting = false;
          if (submitBtn) submitBtn.disabled = false;
          msgEl.textContent = res.error;
          msgEl.className = 'admin-msg is-error';
          return;
        }
        dlg.close();
        banner = {
          text: `已重置 @${user.username} 的登录密码并吊销旧会话。`,
          tempPassword: res.data.temporaryPassword,
        };
        await reloadAllData();
      });
    },
  );
}

function openEditUserModal(user: AdminUserSummary): void {
  const isSelf = currentAdmin?.id === user.id;
  openActionModal(
    `编辑账号 · @${user.username}`,
    `<form id="admEditUserForm" class="admin-form">
      <label class="admin-field">
        <span>玩家昵称</span>
        <input id="admEditDisplay" class="admin-input" type="text" maxlength="20" value="${esc(user.displayName)}" required>
      </label>
      <label class="admin-field">
        <span>账号角色</span>
        <select id="admEditRole" class="admin-select" ${isSelf ? 'disabled' : ''}>
          <option value="player"${user.role !== 'admin' ? ' selected' : ''}>普通玩家 (player)</option>
          <option value="admin"${user.role === 'admin' ? ' selected' : ''}>管理员 (admin)</option>
        </select>
      </label>
      <label class="admin-check">
        <input type="checkbox" id="admEditHidden" ${user.leaderboardHidden ? 'checked' : ''}>
        <span>在全服排行榜中隐藏该玩家（仅隐榜，不影响正常游玩）</span>
      </label>
      <p id="admFormMsg" class="admin-msg"></p>
      <div class="admin-dialog-footer">
        <button type="button" class="adm-btn" data-cancel>取消</button>
        <button type="submit" class="adm-btn adm-btn--primary">保存修改</button>
      </div>
    </form>`,
    (dlg) => {
      const msgEl = dlg.querySelector<HTMLElement>('#admFormMsg')!;
      const submitBtn = dlg.querySelector<HTMLButtonElement>('button[type="submit"]');
      let submitting = false;
      dlg.querySelector('[data-cancel]')?.addEventListener('click', () => dlg.close());
      dlg.querySelector('#admEditUserForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (submitting) return;
        const displayName = (dlg.querySelector('#admEditDisplay') as HTMLInputElement).value.trim();
        const role = (dlg.querySelector('#admEditRole') as HTMLSelectElement).value as 'admin' | 'player';
        const leaderboardHidden = (dlg.querySelector('#admEditHidden') as HTMLInputElement).checked;
        submitting = true;
        if (submitBtn) submitBtn.disabled = true;
        msgEl.textContent = '正在保存…';
        msgEl.className = 'admin-msg';
        const body: { displayName?: string; leaderboardHidden?: boolean; role?: 'admin' | 'player' } = {
          displayName,
          leaderboardHidden,
        };
        if (!isSelf) body.role = role;
        const res = await api!.updateUser(user.id, body);
        if (!res.ok) {
          submitting = false;
          if (submitBtn) submitBtn.disabled = false;
          msgEl.textContent = res.error;
          msgEl.className = 'admin-msg is-error';
          return;
        }
        dlg.close();
        banner = { text: `已更新 @${user.username} 的账号信息。` };
        await reloadAllData();
      });
    },
  );
}

function openBanModal(user: AdminUserSummary): void {
  const nextBanned = !user.isBanned;
  openActionModal(
    `${nextBanned ? '封禁账号' : '解封账号'} · @${user.username}`,
    `<form id="admBanForm" class="admin-form">
      <p class="admin-msg">${
        nextBanned
          ? '封禁后该玩家将立即断开实时连接，无法登录、无法同步云端存档，且自动从排行榜隐藏。'
          : '解封后该玩家可恢复正常登录、云端存档同步与上榜。'
      }</p>
      <label class="admin-field">
        <span>操作备注 / 原因（记入审计日志）</span>
        <input id="admBanReason" class="admin-input" type="text" maxlength="200" placeholder="${
          nextBanned ? '例如：异常刷榜 / 违规昵称' : '例如：申诉通过'
        }">
      </label>
      <p id="admFormMsg" class="admin-msg"></p>
      <div class="admin-dialog-footer">
        <button type="button" class="adm-btn" data-cancel>取消</button>
        <button type="submit" class="adm-btn ${nextBanned ? 'adm-btn--danger' : 'adm-btn--primary'}">
          ${nextBanned ? '确认封禁' : '确认解封'}
        </button>
      </div>
    </form>`,
    (dlg) => {
      const msgEl = dlg.querySelector<HTMLElement>('#admFormMsg')!;
      const submitBtn = dlg.querySelector<HTMLButtonElement>('button[type="submit"]');
      let submitting = false;
      dlg.querySelector('[data-cancel]')?.addEventListener('click', () => dlg.close());
      dlg.querySelector('#admBanForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (submitting) return;
        const reason = (dlg.querySelector('#admBanReason') as HTMLInputElement).value.trim();
        submitting = true;
        if (submitBtn) submitBtn.disabled = true;
        msgEl.textContent = '正在执行…';
        msgEl.className = 'admin-msg';
        const res = await api!.setBan(user.id, { banned: nextBanned, reason });
        if (!res.ok) {
          submitting = false;
          if (submitBtn) submitBtn.disabled = false;
          msgEl.textContent = res.error;
          msgEl.className = 'admin-msg is-error';
          return;
        }
        dlg.close();
        banner = { text: `已${nextBanned ? '封禁' : '解封'}玩家 @${user.username}。` };
        await reloadAllData();
      });
    },
  );
}

function openResetProgressModal(user: AdminUserSummary): void {
  openActionModal(
    `重置榜单 / 云端存档 · @${user.username}`,
    `<form id="admResetProgForm" class="admin-form">
      <p class="admin-msg">请选择需要清理的数据范围（操作不可恢复）：</p>
      <label class="admin-check">
        <input type="checkbox" id="admClearLb" checked>
        <span>清空全服排行榜记录</span>
      </label>
      <label class="admin-check">
        <input type="checkbox" id="admClearSave">
        <span>同时清空云端存档（谨慎：将删除该玩家所有云端卡牌进度）</span>
      </label>
      <p id="admFormMsg" class="admin-msg"></p>
      <div class="admin-dialog-footer">
        <button type="button" class="adm-btn" data-cancel>取消</button>
        <button type="submit" class="adm-btn adm-btn--danger">确认清理</button>
      </div>
    </form>`,
    (dlg) => {
      const msgEl = dlg.querySelector<HTMLElement>('#admFormMsg')!;
      const submitBtn = dlg.querySelector<HTMLButtonElement>('button[type="submit"]');
      let submitting = false;
      dlg.querySelector('[data-cancel]')?.addEventListener('click', () => dlg.close());
      dlg.querySelector('#admResetProgForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (submitting) return;
        const clearLeaderboard = (dlg.querySelector('#admClearLb') as HTMLInputElement).checked;
        const clearSave = (dlg.querySelector('#admClearSave') as HTMLInputElement).checked;
        if (!clearLeaderboard && !clearSave) {
          msgEl.textContent = '请至少勾选一项清理范围';
          msgEl.className = 'admin-msg is-error';
          return;
        }
        submitting = true;
        if (submitBtn) submitBtn.disabled = true;
        msgEl.textContent = '正在清理…';
        msgEl.className = 'admin-msg';
        const res = await api!.resetProgress(user.id, { clearLeaderboard, clearSave });
        if (!res.ok) {
          submitting = false;
          if (submitBtn) submitBtn.disabled = false;
          msgEl.textContent = res.error;
          msgEl.className = 'admin-msg is-error';
          return;
        }
        dlg.close();
        banner = { text: `已清理 @${user.username} 的${clearSave ? '云端存档与' : ''}排行榜数据。` };
        await reloadAllData();
      });
    },
  );
}

function openDeleteModal(user: AdminUserSummary): void {
  openActionModal(
    `永久删除账号 · @${user.username}`,
    `<form id="admDeleteForm" class="admin-form">
      <p class="admin-msg is-error">高危操作：将彻底删除该玩家账号、个人资料、云端存档与所有排行榜成绩，无法撤销！</p>
      <label class="admin-field">
        <span>请输入用户名 <strong>${esc(user.username)}</strong> 以确认删除</span>
        <input id="admDeleteConfirm" class="admin-input" type="text" autocomplete="off" placeholder="${esc(user.username)}" required>
      </label>
      <p id="admFormMsg" class="admin-msg"></p>
      <div class="admin-dialog-footer">
        <button type="button" class="adm-btn" data-cancel>取消</button>
        <button type="submit" class="adm-btn adm-btn--danger">永久删除</button>
      </div>
    </form>`,
    (dlg) => {
      const msgEl = dlg.querySelector<HTMLElement>('#admFormMsg')!;
      const submitBtn = dlg.querySelector<HTMLButtonElement>('button[type="submit"]');
      let submitting = false;
      dlg.querySelector('[data-cancel]')?.addEventListener('click', () => dlg.close());
      dlg.querySelector('#admDeleteForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (submitting) return;
        const typed = (dlg.querySelector('#admDeleteConfirm') as HTMLInputElement).value.trim().toLowerCase();
        if (typed !== user.username.toLowerCase()) {
          msgEl.textContent = '输入的用户名不匹配';
          msgEl.className = 'admin-msg is-error';
          return;
        }
        submitting = true;
        if (submitBtn) submitBtn.disabled = true;
        msgEl.textContent = '正在删除账号…';
        msgEl.className = 'admin-msg';
        const res = await api!.deleteUser(user.id);
        if (!res.ok) {
          submitting = false;
          if (submitBtn) submitBtn.disabled = false;
          msgEl.textContent = res.error;
          msgEl.className = 'admin-msg is-error';
          return;
        }
        dlg.close();
        const maxPageAfter = Math.max(1, Math.ceil(Math.max(0, usersTotal - 1) / userPageSize));
        userPage = Math.max(1, Math.min(userPage, maxPageAfter));
        banner = { text: `已永久删除玩家账号 @${user.username}。` };
        await reloadAllData();
      });
    },
  );
}

/* ---------------- Data Fetching ---------------- */

async function reloadAllData(silent = false): Promise<void> {
  if (!api || isRefreshing) return;
  isRefreshing = true;
  try {
    const tasks: Array<Promise<unknown>> = [api.analytics()];
    const fetchUsers = currentSection === 'users' || usersData.length === 0;
    const fetchAudit = currentSection === 'audit';
    if (fetchUsers) {
      tasks.push(api.listUsers({ q: searchQuery, filter: filterMode, page: userPage, pageSize: userPageSize }));
    }
    if (fetchAudit) {
      tasks.push(api.listAuditLogs(auditPage, auditPageSize));
    }

    const results = await Promise.all(tasks);
    const analyticsRes = results[0] as Awaited<ReturnType<AdminApiClient['analytics']>>;
    if (!analyticsRes.ok) {
      if (analyticsRes.status === 401 || analyticsRes.status === 403) {
        renderLoginScreen(analyticsRes.error);
        return;
      }
      if (!silent) banner = { text: analyticsRes.error, isError: true };
    } else {
      analytics = analyticsRes.data;
    }

    let idx = 1;
    if (fetchUsers) {
      const usersRes = results[idx++] as Awaited<ReturnType<AdminApiClient['listUsers']>>;
      if (usersRes.ok) {
        usersData = usersRes.data.users;
        usersTotal = usersRes.data.total;
      } else if (!silent) {
        banner = { text: usersRes.error, isError: true };
      }
    }
    if (fetchAudit) {
      const auditRes = results[idx++] as Awaited<ReturnType<AdminApiClient['listAuditLogs']>>;
      if (auditRes.ok) {
        auditLogs = auditRes.data.logs;
        auditTotal = auditRes.data.total;
      } else if (!silent) {
        banner = { text: auditRes.error, isError: true };
      }
    }

    renderDashboard();
  } finally {
    isRefreshing = false;
  }
}

function startAutoRefresh(): void {
  stopAutoRefresh();
  autoRefreshTimer = setInterval(() => {
    if (!autoRefreshEnabled || document.hidden || isAnyModalOpen()) return;
    void reloadAllData(true);
  }, AUTO_REFRESH_MS);
}

function stopAutoRefresh(): void {
  if (autoRefreshTimer) {
    clearInterval(autoRefreshTimer);
    autoRefreshTimer = null;
  }
}

/* ---------------- Section Renderers ---------------- */

function renderOverviewSection(): string {
  const a = analytics;
  if (!a) return `<div class="adm-panel"><p class="adm-muted-note">正在加载运营与流量统计…</p></div>`;

  const { presence, traffic, game } = a;
  const maxRouteHits = Math.max(1, ...traffic.topRoutes.map((r) => r.hits));
  const chartHtml =
    chartRange === '24h' ? renderTraffic24hChart(traffic.hourly24h) : renderTraffic7dChart(traffic.daily7d);

  const onlinePreview = presence.onlineUsers.slice(0, 6);

  return `<div class="adm-overview-stack">
    <section class="adm-kpi-grid" aria-label="核心运营指标">
      <button type="button" class="adm-kpi-card adm-kpi-card--live" data-go-section="online">
        <div class="adm-kpi-top">
          <span>当前在线玩家</span>
          <span class="adm-live-dot" aria-hidden="true"></span>
        </div>
        <strong class="adm-kpi-val">${fmtNum(presence.onlineUsersCount)}</strong>
        <small>SSE 长连接 ${fmtNum(presence.sseConnections)} · 5m 活跃访客 ${fmtNum(presence.activeVisitors5m)}</small>
      </button>

      <div class="adm-kpi-card adm-kpi-card--gold">
        <div class="adm-kpi-top">
          <span>今日峰值在线</span>
          <span class="adm-kpi-chip">PEAK</span>
        </div>
        <strong class="adm-kpi-val">${fmtNum(presence.peakOnlineToday)}</strong>
        <small>${presence.peakAt ? `峰值时刻 ${fmtShortTime(presence.peakAt)} · 连接 ${fmtNum(presence.peakConnectionsToday)}` : '今日尚无并发峰值'}</small>
      </div>

      <div class="adm-kpi-card adm-kpi-card--indigo">
        <div class="adm-kpi-top">
          <span>今日流量 PV / UV</span>
          <span class="adm-kpi-chip">7D ${fmtNum(traffic.pv7d)}</span>
        </div>
        <strong class="adm-kpi-val">${fmtNum(traffic.todayPv)} <em class="adm-kpi-subval">/ ${fmtNum(traffic.todayUv)} UV</em></strong>
        <small>7日独立访客累加 ${fmtNum(traffic.uv7d)} · RPM ${fmtNum(traffic.requestsPerMin)}/分</small>
      </div>

      <div class="adm-kpi-card adm-kpi-card--cyan">
        <div class="adm-kpi-top">
          <span>API 请求与耗时</span>
          <span class="adm-kpi-chip${traffic.todayErrorRatePct >= 5 ? ' is-warn' : ''}">错率 ${traffic.todayErrorRatePct}%</span>
        </div>
        <strong class="adm-kpi-val">${fmtNum(traffic.todayApiRequests)}</strong>
        <small>均耗 ${traffic.avgLatencyMs} ms · P95 ${traffic.p95LatencyMs} ms · 7日 ${fmtNum(traffic.api7d)}</small>
      </div>

      <button type="button" class="adm-kpi-card adm-kpi-card--violet" data-go-section="users">
        <div class="adm-kpi-top">
          <span>注册玩家 & 今日活跃</span>
          <span class="adm-kpi-chip">新增 +${fmtNum(game.newUsersToday)}</span>
        </div>
        <strong class="adm-kpi-val">${fmtNum(game.totalUsers)}</strong>
        <small>今日 DAU ${fmtNum(game.dauToday)} · 7日活跃 ${fmtNum(game.activeUsers7d)} · 上榜 ${fmtNum(game.rankedUsers)}</small>
      </button>

      <div class="adm-kpi-card adm-kpi-card--warm">
        <div class="adm-kpi-top">
          <span>全服开包 & 赠卡</span>
          <span class="adm-kpi-chip">待领 ${fmtNum(game.giftsPending)}</span>
        </div>
        <strong class="adm-kpi-val">${fmtNum(game.totalDraws)}</strong>
        <small>收录图鉴 ${fmtNum(game.totalCollectedCards)} 张 · 今日赠卡 ${fmtNum(game.giftsToday)}（已领 ${fmtNum(game.giftsClaimedToday)}）</small>
      </div>
    </section>

    <section class="adm-panel adm-chart-panel">
      <div class="adm-panel-head">
        <div>
          <h2>流量与接口趋势分析</h2>
          <p>${
            chartRange === '24h'
              ? '按小时统计玩家端 API 请求、页面访问 PV、异常状态码与平均响应延迟（已排除后台轮询）'
              : '按日汇总近 7 天 API 请求、页面 PV、独立访客 UV、新增注册与并发在线峰值'
          }</p>
        </div>
        <div class="adm-seg" role="group" aria-label="图表时间范围">
          <button type="button" class="adm-seg-btn${chartRange === '24h' ? ' is-on' : ''}" data-chart-range="24h">24 小时</button>
          <button type="button" class="adm-seg-btn${chartRange === '7d' ? ' is-on' : ''}" data-chart-range="7d">近 7 天</button>
        </div>
      </div>

      <div class="adm-chart-legend">
        <span><i style="background:#5c46d6"></i>API 请求</span>
        <span><i style="background:#e59a10"></i>页面访问 PV</span>
        ${
          chartRange === '24h'
            ? '<span><i style="background:#d9304f"></i>异常请求 (4xx/5xx)</span>'
            : '<span><i style="background:#16a34a"></i>独立访客 UV</span>'
        }
        <span class="adm-legend-hint">悬停图表任意时段查看详细指标</span>
      </div>

      ${chartHtml}
    </section>

    <div class="adm-two-col">
      <section class="adm-panel">
        <div class="adm-panel-head">
          <div>
            <h2>实时在线玩家 <span class="adm-count-pill is-live">${fmtNum(presence.onlineUsersCount)}</span></h2>
            <p>支持 SSE 实时长连接 + 3 分钟内活跃会话监测</p>
          </div>
          <button type="button" class="adm-btn adm-btn--sm" data-go-section="online">查看监控大屏 ›</button>
        </div>

        ${
          onlinePreview.length === 0
            ? `<div class="adm-empty-state">
                <div class="adm-empty-ico">📡</div>
                <strong>当前暂无在线玩家</strong>
                <p>玩家打开游戏主界面建立 SSE 实时连接或进行云端同步后，会立即出现在这里。</p>
              </div>`
            : `<div class="adm-online-mini-list">
                ${onlinePreview
                  .map(
                    (u) => `<div class="adm-online-mini-row">
                      <button type="button" class="adm-user-trigger" data-open-player="${esc(u.id)}">
                        <span class="admin-avatar admin-avatar--live">
                          ${renderPixelAvatarSvg(u.avatarCardKey, u.username, { alt: u.displayName })}
                          <i class="adm-avatar-dot"></i>
                        </span>
                        <span class="adm-online-mini-copy">
                          <strong>${esc(u.displayName)}${u.role === 'admin' ? '<em class="adm-mini-role">管理</em>' : ''}</strong>
                          <small>@${esc(u.username)} · Lv.${u.level} · ${fmtNum(u.totalCards)}卡 · ${esc(u.device)}</small>
                        </span>
                      </button>
                      <div class="adm-online-mini-right">
                        <span class="adm-conn-tag${u.sseConnected ? ' is-sse' : ''}">${u.sseConnected ? `SSE×${u.connections}` : '活跃'}</span>
                        <span class="adm-dur-text">${esc(fmtDuration(u.connectedAt))}</span>
                        <button type="button" class="adm-btn adm-btn--sm adm-btn--primary" data-open-binder="${esc(u.id)}">看图鉴</button>
                      </div>
                    </div>`,
                  )
                  .join('')}
              </div>`
        }
      </section>

      <section class="adm-panel">
        <div class="adm-panel-head">
          <div>
            <h2>今日接口热度与健康度</h2>
            <p>按今日调用量排序（路由动态 ID 已自动归并）</p>
          </div>
          <span class="adm-health-pill${traffic.todayErrors5xx > 0 ? ' is-err' : ' is-ok'}">
            ${traffic.todayErrors5xx > 0 ? `5xx 告警 (${traffic.todayErrors5xx})` : '服务健康'}
          </span>
        </div>

        <div class="adm-health-strip">
          <div><span>实时吞吐</span><b>${fmtNum(traffic.requestsPerMin)} req/m</b></div>
          <div><span>4xx / 5xx</span><b>${fmtNum(traffic.todayErrors4xx)} / ${fmtNum(traffic.todayErrors5xx)}</b></div>
          <div><span>平均 / P95</span><b>${traffic.avgLatencyMs} / ${traffic.p95LatencyMs} ms</b></div>
          <div><span>连续运行</span><b>${esc(fmtUptime(a.uptimeSeconds))}</b></div>
        </div>

        ${
          traffic.topRoutes.length === 0
            ? `<div class="adm-empty-state"><p>今日尚无记录的接口流量。</p></div>`
            : `<div class="adm-route-list">
                ${traffic.topRoutes
                  .map((r) => {
                    const pct = Math.max(6, Math.round((r.hits / maxRouteHits) * 100));
                    return `<div class="adm-route-row">
                      <div class="adm-route-top">
                        <code class="adm-route-name">${esc(r.route)}</code>
                        <span class="adm-route-stats">
                          <b>${fmtNum(r.hits)} 次</b>
                          <em>${r.avgLatencyMs} ms</em>
                          ${r.errors > 0 ? `<i class="adm-route-err">${r.errors} 错</i>` : ''}
                        </span>
                      </div>
                      <div class="adm-route-bar"><span style="width:${pct}%"></span></div>
                    </div>`;
                  })
                  .join('')}
              </div>`
        }
      </section>
    </div>
  </div>`;
}

function renderOnlineSection(): string {
  const a = analytics;
  const presence = a?.presence;
  const list: OnlineUserItem[] = presence?.onlineUsers ?? [];

  return `<div class="adm-online-page">
    <section class="adm-kpi-grid adm-kpi-grid--compact">
      <div class="adm-kpi-card adm-kpi-card--live">
        <div class="adm-kpi-top"><span>在线注册玩家</span><span class="adm-live-dot"></span></div>
        <strong class="adm-kpi-val">${fmtNum(presence?.onlineUsersCount ?? 0)}</strong>
        <small>已建立实时通道或 3 分钟内有游戏交互</small>
      </div>
      <div class="adm-kpi-card adm-kpi-card--cyan">
        <div class="adm-kpi-top"><span>实时 SSE 长连接</span><span class="adm-kpi-chip">LIVE</span></div>
        <strong class="adm-kpi-val">${fmtNum(presence?.sseConnections ?? 0)}</strong>
        <small>含同一玩家多标签页或多设备并发连接</small>
      </div>
      <div class="adm-kpi-card adm-kpi-card--indigo">
        <div class="adm-kpi-top"><span>5 分钟活跃访客</span><span class="adm-kpi-chip">含未登录</span></div>
        <strong class="adm-kpi-val">${fmtNum(presence?.activeVisitors5m ?? 0)}</strong>
        <small>去重后的独立活跃会话指纹数</small>
      </div>
      <div class="adm-kpi-card adm-kpi-card--gold">
        <div class="adm-kpi-top"><span>今日在线峰值</span><span class="adm-kpi-chip">PEAK</span></div>
        <strong class="adm-kpi-val">${fmtNum(presence?.peakOnlineToday ?? 0)}</strong>
        <small>${presence?.peakAt ? `达成于 ${fmtTime(presence.peakAt)}` : '尚无今日峰值记录'}</small>
      </div>
    </section>

    <section class="adm-panel">
      <div class="adm-panel-head">
        <div>
          <h2>实时在线玩家清单（${fmtNum(list.length)}）</h2>
          <p>点击玩家头像或「档案与图鉴」可直接查看该玩家的完整资料与全部藏卡</p>
        </div>
        <span class="adm-sample-time">最近采样：${esc(fmtShortTime(a?.generatedAt))}</span>
      </div>

      ${
        list.length === 0
          ? `<div class="adm-empty-state">
              <div class="adm-empty-ico">🌐</div>
              <strong>当前暂无在线玩家</strong>
              <p>当玩家登录游戏或保持游戏页面开启时，实时连接状态、设备环境与在线时长将自动显示于此。</p>
            </div>`
          : `<div class="admin-table-wrap" tabindex="0" role="region" aria-label="实时在线玩家列表">
              <table class="admin-table adm-table-online">
                <thead>
                  <tr>
                    <th>在线玩家</th>
                    <th>连接通道</th>
                    <th>游戏进度</th>
                    <th>设备 / 来源</th>
                    <th>最近活动</th>
                    <th>在线时长</th>
                    <th>快速操作</th>
                  </tr>
                </thead>
                <tbody>
                  ${list
                    .map(
                      (u) => `<tr>
                        <th scope="row">
                          <button type="button" class="adm-user-trigger" data-open-player="${esc(u.id)}">
                            <span class="admin-avatar admin-avatar--live">
                              ${renderPixelAvatarSvg(u.avatarCardKey, u.username, { alt: u.displayName })}
                              <i class="adm-avatar-dot"></i>
                            </span>
                            <span class="admin-user-cell">
                              <strong>${esc(u.displayName)}${currentAdmin?.id === u.id ? '（我）' : ''}</strong>
                              <small>@${esc(u.username)}${u.role === 'admin' ? ' · 管理员' : ''}</small>
                            </span>
                          </button>
                        </th>
                        <td>
                          <span class="adm-conn-tag${u.sseConnected ? ' is-sse' : ''}">
                            ${u.sseConnected ? `● SSE 实时 (${u.connections})` : '● 近期活跃'}
                          </span>
                        </td>
                        <td>
                          <strong>Lv.${u.level} · 综合 ${fmtNum(u.compositeScore)}</strong>
                          <div class="adm-cell-sub">${fmtNum(u.totalCards)} 张图鉴</div>
                        </td>
                        <td>
                          <div>${esc(u.device)}</div>
                          <div class="adm-cell-sub adm-mono">${esc(u.ipMasked)}</div>
                        </td>
                        <td>
                          <div><code class="adm-mini-route">${esc(u.currentRoute)}</code></div>
                          <div class="adm-cell-sub">${esc(fmtRelative(u.lastActiveAt))}</div>
                        </td>
                        <td>
                          <strong>${esc(fmtDuration(u.connectedAt))}</strong>
                          <div class="adm-cell-sub">自 ${esc(fmtShortTime(u.connectedAt))}</div>
                        </td>
                        <td>
                          <div class="admin-actions">
                            <button type="button" class="adm-btn adm-btn--sm adm-btn--primary" data-open-player="${esc(u.id)}">档案</button>
                            <button type="button" class="adm-btn adm-btn--sm adm-btn--info" data-open-binder="${esc(u.id)}">图鉴</button>
                          </div>
                        </td>
                      </tr>`,
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    </section>
  </div>`;
}

function renderUsersSection(): string {
  const totalPages = Math.max(1, Math.ceil(usersTotal / userPageSize));
  const filters: Array<{ id: string; label: string }> = [
    { id: 'all', label: '全部玩家' },
    { id: 'online', label: `在线中 (${analytics?.presence.onlineUsersCount ?? 0})` },
    { id: 'active', label: '正常账号' },
    { id: 'admins', label: '管理员' },
    { id: 'hidden', label: '已隐榜' },
    { id: 'banned', label: '已封禁' },
  ];

  const rowsHtml =
    usersData.length === 0
      ? `<tr><td colspan="5"><div class="adm-empty-state"><p>暂无符合条件的玩家记录。</p></div></td></tr>`
      : usersData
          .map((u) => {
            const self = currentAdmin?.id === u.id;
            const st = u.stats;
            const badges: string[] = [];
            if (u.isOnline) {
              badges.push(
                `<span class="adm-badge adm-badge--online"><i></i>${u.sseConnected ? '在线' : '活跃'}</span>`,
              );
            }
            if (u.role === 'admin') badges.push('<span class="adm-badge adm-badge--admin">管理员</span>');
            if (u.isBanned) badges.push('<span class="adm-badge adm-badge--banned">已封禁</span>');
            else badges.push('<span class="adm-badge">正常</span>');
            if (u.leaderboardHidden) badges.push('<span class="adm-badge adm-badge--hidden">已隐榜</span>');
            if (u.archivePublic === false) badges.push('<span class="adm-badge adm-badge--soft">私密图鉴</span>');

            return `<tr class="${u.isOnline ? 'is-online-row' : ''}">
              <th scope="row">
                <button type="button" class="adm-user-trigger" data-open-player="${esc(u.id)}" title="点击查看玩家完整档案与图鉴">
                  <span class="admin-avatar${u.isOnline ? ' admin-avatar--live' : ''}">
                    ${renderPixelAvatarSvg(u.avatarCardKey, u.username, { alt: u.displayName })}
                    ${u.isOnline ? '<i class="adm-avatar-dot"></i>' : ''}
                  </span>
                  <span class="admin-user-cell">
                    <strong>${esc(u.displayName)}${self ? '（我）' : ''}</strong>
                    <small>@${esc(u.username)}${u.bio ? ` · ${esc(u.bio.slice(0, 22))}${u.bio.length > 22 ? '…' : ''}` : ''}</small>
                  </span>
                </button>
              </th>
              <td>
                ${
                  st
                    ? `<strong>Lv.${st.level} · 综合 ${fmtNum(st.compositeScore)}</strong>
                       <div class="adm-cell-sub">${fmtNum(st.totalCards)} 卡 · ${st.historicalUnique} 名人 · ${fmtNum(st.draws)} 包 · UR×${st.urCount}</div>`
                    : `<span class="adm-cell-sub">尚未同步存档</span>`
                }
              </td>
              <td><div class="adm-badge-group">${badges.join('')}</div></td>
              <td>
                <div>${esc(fmtRelative(u.lastActiveAt ?? u.lastSignInAt))}</div>
                <div class="adm-cell-sub">${esc(fmtTime(u.lastSignInAt))}</div>
              </td>
              <td>
                <div class="admin-actions">
                  <button type="button" class="adm-btn adm-btn--sm adm-btn--primary" data-open-player="${esc(u.id)}">档案与图鉴</button>
                  <button type="button" class="adm-btn adm-btn--sm adm-btn--info" data-u-action="reset-pw" data-u-id="${esc(u.id)}">改密</button>
                  <button type="button" class="adm-btn adm-btn--sm" data-u-action="edit" data-u-id="${esc(u.id)}">编辑</button>
                  <button type="button" class="adm-btn adm-btn--sm" data-u-action="ban" data-u-id="${esc(u.id)}" ${self ? 'disabled' : ''}>${u.isBanned ? '解封' : '封禁'}</button>
                  <button type="button" class="adm-btn adm-btn--sm" data-u-action="reset-progress" data-u-id="${esc(u.id)}">清榜</button>
                  <button type="button" class="adm-btn adm-btn--sm adm-btn--danger" data-u-action="delete" data-u-id="${esc(u.id)}" ${self ? 'disabled' : ''}>删除</button>
                </div>
              </td>
            </tr>`;
          })
          .join('');

  return `<section class="adm-panel">
    <div class="adm-panel-head">
      <div>
        <h2>玩家账号与图鉴管理</h2>
        <p>点击任意玩家行或「档案与图鉴」可像游戏内一样浏览其完整资料与全部藏卡（含私密图鉴）</p>
      </div>
    </div>

    <div class="adm-filter-strip" role="group" aria-label="状态筛选">
      ${filters
        .map(
          (f) =>
            `<button type="button" class="adm-filter-pill${filterMode === f.id ? ' is-on' : ''}" data-filter-mode="${f.id}">${esc(f.label)}</button>`,
        )
        .join('')}
    </div>

    <div class="admin-toolbar">
      <input id="admSearchInput" class="admin-input admin-input--search" type="search" value="${esc(searchQuery)}" placeholder="搜索 @用户名 或玩家昵称…">
      <button type="button" id="admSearchBtn" class="adm-btn adm-btn--primary">搜索</button>
      ${
        searchQuery
          ? `<button type="button" id="admClearSearchBtn" class="adm-btn">清除</button>`
          : ''
      }
    </div>

    <div class="admin-table-wrap" tabindex="0" role="region" aria-label="玩家列表">
      <table class="admin-table adm-table-users">
        <thead>
          <tr>
            <th>玩家</th>
            <th>游戏进度 / 综合分</th>
            <th>状态与权限</th>
            <th>活跃 / 登录</th>
            <th>管理操作</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>

    <div class="admin-pager">
      <span>共 ${fmtNum(usersTotal)} 位玩家 · 第 ${userPage} / ${totalPages} 页</span>
      <div class="admin-pager-btns">
        <button type="button" class="adm-btn adm-btn--sm" id="admPrevPage" ${userPage <= 1 ? 'disabled' : ''}>上一页</button>
        <button type="button" class="adm-btn adm-btn--sm" id="admNextPage" ${userPage >= totalPages ? 'disabled' : ''}>下一页</button>
      </div>
    </div>
  </section>`;
}

function renderAuditSection(): string {
  const totalPages = Math.max(1, Math.ceil(auditTotal / auditPageSize));
  const rows =
    auditLogs.length === 0
      ? `<tr><td colspan="5"><div class="adm-empty-state"><p>暂无管理审计记录。</p></div></td></tr>`
      : auditLogs
          .map((row) => {
            const meta = actionBadgeMeta(row.action);
            return `<tr>
              <th scope="row" class="adm-mono">${esc(fmtTime(row.created_at))}</th>
              <td><strong>@${esc(row.admin_username)}</strong></td>
              <td><span class="adm-action-pill is-${meta.cls}">${esc(meta.label)}</span></td>
              <td>${row.target_username ? `<span class="adm-target-handle">@${esc(row.target_username)}</span>` : '<span class="adm-muted-dash">—</span>'}</td>
              <td>${formatAuditDetailPills(row.detail)}</td>
            </tr>`;
          })
          .join('');

  return `<section class="adm-panel">
    <div class="adm-panel-head">
      <div>
        <h2>管理员操作审计日志</h2>
        <p>完整记录重置密码、资料修改、封禁解封、清榜与账号删除操作</p>
      </div>
    </div>
    <div class="admin-table-wrap" tabindex="0" role="region" aria-label="审计日志">
      <table class="admin-table adm-table-audit">
        <thead>
          <tr>
            <th>时间</th>
            <th>操作管理员</th>
            <th>动作</th>
            <th>目标玩家</th>
            <th>变更详情</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <div class="admin-pager">
      <span>共 ${fmtNum(auditTotal)} 条审计记录 · 第 ${auditPage} / ${totalPages} 页</span>
      <div class="admin-pager-btns">
        <button type="button" class="adm-btn adm-btn--sm" id="admAuditPrev" ${auditPage <= 1 ? 'disabled' : ''}>上一页</button>
        <button type="button" class="adm-btn adm-btn--sm" id="admAuditNext" ${auditPage >= totalPages ? 'disabled' : ''}>下一页</button>
      </div>
    </div>
  </section>`;
}

/* ---------------- Main Shell Renderer ---------------- */

function sectionHeaderMeta(sec: AdminSection): { title: string; sub: string } {
  if (sec === 'overview') {
    return { title: '运营总览与流量监控', sub: '实时追踪在线玩家、页面访问 PV/UV、接口吞吐延迟与全服收藏生态' };
  }
  if (sec === 'online') {
    return { title: '实时在线玩家监控', sub: '查看当前在线玩家连接数、设备环境、活跃轨迹与即时图鉴档案' };
  }
  if (sec === 'users') {
    return { title: '玩家账号与图鉴管理', sub: '检索全服注册玩家、查阅完整图鉴、重置密码与管控榜单状态' };
  }
  return { title: '管理审计日志', sub: '追踪后台敏感操作的时间线、执行人与结构化变更详情' };
}

function renderDashboard(): void {
  const backendTag = runtimeCfg?.backend === 'sqlite' ? 'SQLite' : 'Supabase';
  const onlineCount = analytics?.presence.onlineUsersCount ?? 0;
  const totalUsers = analytics?.game.totalUsers ?? usersTotal;
  const meta = sectionHeaderMeta(currentSection);

  const bannerHtml = banner
    ? `<div class="admin-banner${banner.isError ? ' is-error' : ''}">
        <div>
          ${esc(banner.text)}
          ${banner.tempPassword ? ` 临时密码：<code>${esc(banner.tempPassword)}</code>` : ''}
        </div>
        <div class="adm-banner-actions">
          ${banner.tempPassword ? `<button type="button" class="adm-btn adm-btn--sm" id="admCopyTempPw">复制密码</button>` : ''}
          <button type="button" class="adm-btn adm-btn--sm" id="admCloseBanner">关闭</button>
        </div>
      </div>`
    : '';

  const mainContent =
    currentSection === 'overview'
      ? renderOverviewSection()
      : currentSection === 'online'
        ? renderOnlineSection()
        : currentSection === 'users'
          ? renderUsersSection()
          : renderAuditSection();

  root.innerHTML = `<div class="adm-layout">
    <aside class="adm-sidebar" aria-label="后台导航">
      <div class="adm-side-brand">
        <span class="adm-brand-orb">✦</span>
        <div class="adm-side-brand-copy">
          <strong>GachaLab</strong>
          <small>运营指挥台 · ${esc(backendTag)}</small>
        </div>
      </div>

      <nav class="adm-side-nav">
        <button type="button" class="adm-nav-item${currentSection === 'overview' ? ' is-active' : ''}" data-nav="overview">
          ${svgIcon('overview')}<span>运营与流量</span>
        </button>
        <button type="button" class="adm-nav-item${currentSection === 'online' ? ' is-active' : ''}" data-nav="online">
          ${svgIcon('online')}<span>在线玩家</span>
          <em class="adm-nav-badge${onlineCount > 0 ? ' is-live' : ''}">${onlineCount > 0 ? `● ${onlineCount}` : '0'}</em>
        </button>
        <button type="button" class="adm-nav-item${currentSection === 'users' ? ' is-active' : ''}" data-nav="users">
          ${svgIcon('users')}<span>玩家管理</span>
          <em class="adm-nav-badge">${fmtNum(totalUsers)}</em>
        </button>
        <button type="button" class="adm-nav-item${currentSection === 'audit' ? ' is-active' : ''}" data-nav="audit">
          ${svgIcon('audit')}<span>审计日志</span>
        </button>
      </nav>

      <div class="adm-side-footer">
        <div class="adm-side-me">
          <div class="adm-side-avatar">${renderPixelAvatarSvg(null, currentAdmin?.username ?? 'admin', { alt: currentAdmin?.displayName ?? 'admin' })}</div>
          <div>
            <strong>${esc(currentAdmin?.displayName ?? 'Admin')}</strong>
            <small>@${esc(currentAdmin?.username ?? 'admin')}</small>
          </div>
        </div>
        <div class="adm-side-links">
          <button type="button" class="adm-side-btn is-danger" id="admSignOut">${svgIcon('logout')}<span>退出登录</span></button>
        </div>
      </div>
    </aside>

    <main class="adm-workspace">
      <header class="adm-topbar">
        <div class="adm-topbar-title">
          <h1>${esc(meta.title)}</h1>
          <p>${esc(meta.sub)}</p>
        </div>
        <div class="adm-topbar-controls">
          <button type="button" class="adm-live-pill${autoRefreshEnabled ? ' is-on' : ''}" id="admToggleLive" title="点击暂停或恢复 15 秒自动刷新">
            <span class="adm-live-dot"></span>
            <span>${autoRefreshEnabled ? '实时监控 · 15s' : '自动刷新已暂停'}</span>
          </button>
          <button type="button" class="adm-btn adm-btn--sm" id="admManualRefresh">
            ${svgIcon('refresh')}<span>刷新</span>
          </button>
        </div>
      </header>

      ${bannerHtml}
      ${mainContent}
    </main>
  </div>`;

  bindDashboardEvents();
  bindChartTooltips(root);
}

function findUser(id: string): AdminUserSummary | undefined {
  return usersData.find((u) => u.id === id);
}

function bindDashboardEvents(): void {
  document.getElementById('admSignOut')?.addEventListener('click', async () => {
    stopAutoRefresh();
    if (runtimeCfg?.backend === 'sqlite') {
      const token = readLocalToken();
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }).catch(() => {});
      writeLocalToken(null);
    } else {
      await sb?.auth.signOut();
    }
    currentAdmin = null;
    renderLoginScreen();
  });

  document.getElementById('admToggleLive')?.addEventListener('click', () => {
    autoRefreshEnabled = !autoRefreshEnabled;
    if (autoRefreshEnabled) {
      startAutoRefresh();
      void reloadAllData(true);
    } else {
      stopAutoRefresh();
      renderDashboard();
    }
  });

  document.getElementById('admManualRefresh')?.addEventListener('click', () => {
    void reloadAllData();
  });

  document.getElementById('admCloseBanner')?.addEventListener('click', () => {
    banner = null;
    renderDashboard();
  });

  document.getElementById('admCopyTempPw')?.addEventListener('click', async () => {
    if (!banner?.tempPassword) return;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(banner.tempPassword);
        copied = true;
      }
    } catch {}
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = banner.tempPassword;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.pointerEvents = 'none';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        ta.remove();
      } catch {}
    }
    if (copied && !banner.text.includes('（已复制到剪贴板）')) {
      banner = { ...banner, text: `${banner.text}（已复制到剪贴板）` };
      renderDashboard();
    }
  });

  root.querySelectorAll<HTMLButtonElement>('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.nav as AdminSection;
      if (next === currentSection) return;
      currentSection = next;
      renderDashboard();
      void reloadAllData();
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-go-section]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.goSection as AdminSection;
      currentSection = next;
      renderDashboard();
      void reloadAllData();
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-chart-range]').forEach((btn) => {
    btn.addEventListener('click', () => {
      chartRange = (btn.dataset.chartRange as ChartRange) ?? '24h';
      renderDashboard();
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-open-player]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.openPlayer;
      if (id) openPlayerProfile(id, 'overview');
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-open-binder]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.openBinder;
      if (id) openPlayerProfile(id, 'binder');
    });
  });

  // Users section filters & search
  root.querySelectorAll<HTMLButtonElement>('[data-filter-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      filterMode = btn.dataset.filterMode ?? 'all';
      userPage = 1;
      void reloadAllData();
    });
  });

  const triggerSearch = () => {
    const input = document.getElementById('admSearchInput') as HTMLInputElement | null;
    searchQuery = input?.value.trim() ?? '';
    userPage = 1;
    void reloadAllData();
  };

  document.getElementById('admSearchBtn')?.addEventListener('click', triggerSearch);
  document.getElementById('admClearSearchBtn')?.addEventListener('click', () => {
    searchQuery = '';
    userPage = 1;
    void reloadAllData();
  });
  document.getElementById('admSearchInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') triggerSearch();
  });

  document.getElementById('admPrevPage')?.addEventListener('click', () => {
    if (userPage > 1) {
      userPage--;
      void reloadAllData();
    }
  });
  document.getElementById('admNextPage')?.addEventListener('click', () => {
    userPage++;
    void reloadAllData();
  });
  document.getElementById('admAuditPrev')?.addEventListener('click', () => {
    if (auditPage > 1) {
      auditPage--;
      void reloadAllData();
    }
  });
  document.getElementById('admAuditNext')?.addEventListener('click', () => {
    auditPage++;
    void reloadAllData();
  });

  root.querySelectorAll<HTMLButtonElement>('[data-u-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.uId!;
      const action = btn.dataset.uAction!;
      const user = findUser(id);
      if (!user) return;
      if (action === 'reset-pw') openResetPasswordModal(user);
      else if (action === 'edit') openEditUserModal(user);
      else if (action === 'ban') openBanModal(user);
      else if (action === 'reset-progress') openResetProgressModal(user);
      else if (action === 'delete') openDeleteModal(user);
    });
  });
}

/* ---------------- Bootstrap ---------------- */

async function bootstrapAdmin(): Promise<void> {
  runtimeCfg = await loadRuntimeConfig(true);
  if (runtimeCfg.mode !== 'full' || !runtimeCfg.features.admin) {
    renderStandaloneNotice();
    return;
  }

  if (runtimeCfg.backend === 'sqlite') {
    api = createAdminApi(async () => readLocalToken());
    if (!readLocalToken()) {
      // One-time seamless migration if admin previously logged in under shared token key
      const legacy = readLegacySharedToken();
      if (legacy) {
        const probe = await createAdminApi(async () => legacy).me();
        if (probe.ok) {
          writeLocalToken(legacy);
        }
      }
    }
    if (!readLocalToken()) {
      renderLoginScreen();
      return;
    }
    const meRes = await api.me();
    if (!meRes.ok) {
      if (meRes.status === 401) writeLocalToken(null);
      renderLoginScreen(meRes.status === 403 ? meRes.error : '');
      return;
    }
    currentAdmin = meRes.data.admin;
    initPlayerModal();
    await reloadAllData();
    startAutoRefresh();
    return;
  }

  if (!runtimeCfg.supabase) {
    renderStandaloneNotice();
    return;
  }

  const { createClient } = await import('@supabase/supabase-js');
  sb = createClient(runtimeCfg.supabase.url, runtimeCfg.supabase.publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storageKey: 'gachalab-admin-auth-session',
    },
  });

  api = createAdminApi(async () => {
    const { data } = await sb!.auth.getSession();
    return data.session?.access_token ?? null;
  });

  const { data: sessionData } = await sb.auth.getSession();
  if (!sessionData.session) {
    renderLoginScreen();
    return;
  }

  const meRes = await api.me();
  if (!meRes.ok) {
    renderLoginScreen(meRes.status === 403 ? meRes.error : '');
    return;
  }

  currentAdmin = meRes.data.admin;
  initPlayerModal();
  await reloadAllData();
  startAutoRefresh();
}

void bootstrapAdmin();
