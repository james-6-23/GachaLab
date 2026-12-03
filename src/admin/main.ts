import type { SupabaseClient } from '@supabase/supabase-js';
import { usernameToSyntheticEmail, validatePassword, validateUsername } from '@/core/username';
import { formatLuckBp } from '@/core/leaderboardFormula';
import { renderPixelAvatarSvg } from '@/core/pixelAvatar';
import { loadRuntimeConfig, type PublicRuntimeConfig } from '@/cloud/runtimeConfig';
import {
  createAdminApi,
  type AdminDashboardStats,
  type AdminIdentity,
  type AdminUserSummary,
  type AuditLogRow,
} from '@/admin/api';

const LOCAL_TOKEN_STORAGE_KEY = 'gachalab-local-token';

const root = document.getElementById('adminRoot')!;
const dialog = document.getElementById('adminDialog') as HTMLDialogElement;
const dialogTitle = document.getElementById('adminDialogTitle')!;
const dialogBody = document.getElementById('adminDialogBody')!;

document.getElementById('adminDialogClose')?.addEventListener('click', () => dialog.close());

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => {
    const map: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return map[ch] ?? ch;
  });
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
}

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function readLocalToken(): string | null {
  try {
    return localStorage.getItem(LOCAL_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeLocalToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(LOCAL_TOKEN_STORAGE_KEY, token);
    else localStorage.removeItem(LOCAL_TOKEN_STORAGE_KEY);
  } catch {}
}

function openModal(title: string, html: string): void {
  dialogTitle.textContent = title;
  dialogBody.innerHTML = html;
  if (!dialog.open) dialog.showModal();
}

let runtimeCfg: PublicRuntimeConfig;
let sb: SupabaseClient | null = null;
let api: ReturnType<typeof createAdminApi>;
let currentAdmin: AdminIdentity | null = null;

// Dashboard state
let activeTab: 'users' | 'audit' = 'users';
let stats: AdminDashboardStats | null = null;
let users: AdminUserSummary[] = [];
let usersTotal = 0;
let userPage = 1;
const userPageSize = 20;
let searchQuery = '';
let filterMode = 'all';

let auditLogs: AuditLogRow[] = [];
let auditTotal = 0;
let auditPage = 1;
const auditPageSize = 30;

let banner: { text: string; isError?: boolean; tempPassword?: string } | null = null;
let busy = false;

function setBanner(text: string, opts?: { isError?: boolean; tempPassword?: string }): void {
  banner = { text, isError: opts?.isError, tempPassword: opts?.tempPassword };
  renderDashboard();
}

function renderStandaloneNotice(): void {
  root.innerHTML = `<section class="admin-center-card">
    <h1>当前未启用管理后台</h1>
    <p>
      ${
        runtimeCfg.mode === 'standalone'
          ? '应用正以纯单机模式（Standalone，类似 100bcards.com）运行，未启用任何数据库后端。'
          : '已配置 Supabase 公开密钥，但尚未在服务端配置 Secret Key（<code>SUPABASE_SECRET_KEY</code>），因此管理员用户管理与密码重置接口未开启。'
      }
    </p>
    <p>快速启用方式（二选一）：</p>
    <pre class="admin-code"># 方式 1：Docker / 服务器默认内置 SQLite（最简单，零外部数据库）
DB_DRIVER=sqlite
SQLITE_PATH=/app/data/gachalab.db
ADMIN_USERNAMES=admin

# 方式 2：接入 Supabase 完整模式
DB_DRIVER=supabase
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
SUPABASE_SECRET_KEY=sb_secret_...
ADMIN_USERNAMES=admin</pre>
    <a class="adm-btn adm-btn--primary" href="/">返回游戏主页</a>
  </section>`;
}

function renderLoginScreen(errorMsg = ''): void {
  root.innerHTML = `<section class="admin-center-card">
    <h1>GachaLab 管理员登录</h1>
    <p>请使用具备 <code>admin</code> 角色（或在服务端 <code>bootstrapUsernames</code> 名单内）的账号登录。</p>
    <form class="admin-form" id="adminLoginForm">
      <label class="admin-field">
        <span>管理员用户名</span>
        <input class="admin-input" type="text" name="username" required minlength="3" maxlength="24" autocomplete="username" placeholder="例如：admin" autocapitalize="off" spellcheck="false">
      </label>
      <label class="admin-field">
        <span>密码</span>
        <input class="admin-input" type="password" name="password" required minlength="6" maxlength="128" autocomplete="current-password" placeholder="请输入密码">
      </label>
      <p class="admin-msg${errorMsg ? ' is-error' : ''}" id="adminLoginMsg" role="status">${esc(errorMsg)}</p>
      <div class="admin-dialog-footer">
        <a class="adm-btn" href="/">返回游戏</a>
        <button type="submit" class="adm-btn adm-btn--primary" id="adminLoginBtn">登录后台</button>
      </div>
    </form>
  </section>`;

  const form = document.getElementById('adminLoginForm') as HTMLFormElement | null;
  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const fd = new FormData(form);
    const uCheck = validateUsername(String(fd.get('username') ?? ''));
    const pCheck = validatePassword(String(fd.get('password') ?? ''));
    const msg = document.getElementById('adminLoginMsg')!;
    const btn = document.getElementById('adminLoginBtn') as HTMLButtonElement;

    if (!uCheck.ok) {
      msg.className = 'admin-msg is-error';
      msg.textContent = uCheck.error;
      return;
    }
    if (!pCheck.ok) {
      msg.className = 'admin-msg is-error';
      msg.textContent = pCheck.error;
      return;
    }

    btn.disabled = true;
    msg.className = 'admin-msg';
    msg.textContent = '正在校验管理员身份…';

    if (runtimeCfg.backend === 'sqlite') {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: uCheck.username, password: pCheck.password }),
      }).catch(() => null);
      const payload = res ? await res.json().catch(() => ({})) : {};
      if (!res || !res.ok || !payload.token) {
        btn.disabled = false;
        msg.className = 'admin-msg is-error';
        msg.textContent = typeof payload.error === 'string' ? payload.error : '登录失败';
        return;
      }
      writeLocalToken(payload.token);
    } else {
      if (!sb) {
        btn.disabled = false;
        return;
      }
      const email = usernameToSyntheticEmail(uCheck.username, runtimeCfg.authEmailDomain);
      const { error } = await sb.auth.signInWithPassword({ email, password: pCheck.password });
      if (error) {
        btn.disabled = false;
        msg.className = 'admin-msg is-error';
        msg.textContent = /invalid login/i.test(error.message) ? '用户名或密码错误' : error.message;
        return;
      }
    }

    const meRes = await api.me();
    if (!meRes.ok) {
      if (runtimeCfg.backend === 'sqlite') writeLocalToken(null);
      else await sb?.auth.signOut();
      btn.disabled = false;
      msg.className = 'admin-msg is-error';
      msg.textContent = meRes.error;
      return;
    }

    currentAdmin = meRes.data.admin;
    await reloadAllData();
  });
}

async function reloadAllData(): Promise<void> {
  busy = true;
  renderDashboard();

  const [statsRes, listRes] = await Promise.all([
    api.stats(),
    activeTab === 'users'
      ? api.listUsers({ q: searchQuery, filter: filterMode, page: userPage, pageSize: userPageSize })
      : api.listAuditLogs(auditPage, auditPageSize),
  ]);

  busy = false;

  if (!statsRes.ok && statsRes.status === 401) {
    currentAdmin = null;
    renderLoginScreen('会话已过期，请重新登录');
    return;
  }

  if (statsRes.ok) stats = statsRes.data;
  if (listRes.ok) {
    if (activeTab === 'users') {
      const d = listRes.data as { users: AdminUserSummary[]; total: number };
      users = d.users;
      usersTotal = d.total;
    } else {
      const d = listRes.data as { logs: AuditLogRow[]; total: number };
      auditLogs = d.logs;
      auditTotal = d.total;
    }
  } else {
    banner = { text: listRes.error, isError: true };
  }

  renderDashboard();
}

const ACTION_LABELS: Record<string, string> = {
  reset_password: '重置密码',
  update_user: '编辑资料/角色',
  ban_user: '封禁账号',
  unban_user: '解除封禁',
  reset_progress: '清空进度/榜单',
  delete_user: '删除账号',
};

function renderUsersTab(): string {
  const totalPages = Math.max(1, Math.ceil(usersTotal / userPageSize));
  return `<div class="admin-toolbar">
    <input class="admin-input admin-input--search" id="admSearchInput" type="search" value="${esc(searchQuery)}" placeholder="搜索用户名或玩家昵称…">
    <select class="admin-select" id="admFilterSelect" aria-label="筛选状态">
      <option value="all" ${filterMode === 'all' ? 'selected' : ''}>全部玩家</option>
      <option value="active" ${filterMode === 'active' ? 'selected' : ''}>正常账号</option>
      <option value="banned" ${filterMode === 'banned' ? 'selected' : ''}>已封禁</option>
      <option value="hidden" ${filterMode === 'hidden' ? 'selected' : ''}>已隐藏榜单</option>
      <option value="admins" ${filterMode === 'admins' ? 'selected' : ''}>管理员</option>
    </select>
    <button type="button" class="adm-btn adm-btn--primary" id="admSearchBtn">搜索</button>
    <button type="button" class="adm-btn" id="admRefreshBtn" ${busy ? 'disabled' : ''}>刷新</button>
  </div>

  <div class="admin-table-wrap">
    <table class="admin-table">
      <thead>
        <tr>
          <th>玩家</th>
          <th>游戏进度 / 综合分</th>
          <th>状态</th>
          <th>最近登录</th>
          <th>管理操作</th>
        </tr>
      </thead>
      <tbody>
        ${
          users.length === 0
            ? `<tr><td colspan="5" style="text-align:center;padding:28px;color:var(--muted);font-weight:700">${busy ? '加载中…' : '暂无匹配玩家'}</td></tr>`
            : users
                .map((u) => {
                  const isSelf = currentAdmin?.id === u.id;
                  const s = u.stats;
                  const badges = [
                    u.role === 'admin' ? '<span class="adm-badge adm-badge--admin">管理员</span>' : '',
                    u.isBanned
                      ? '<span class="adm-badge adm-badge--banned">已封禁</span>'
                      : '<span class="adm-badge">正常</span>',
                    u.leaderboardHidden ? '<span class="adm-badge adm-badge--hidden">已隐榜</span>' : '',
                  ].join('');
                  const progressHtml = s
                    ? `<strong>Lv.${s.level} · 综合 ${s.compositeScore.toLocaleString()}</strong><br><small>${s.totalCards} 卡 · ${s.historicalUnique} 名人 · ${s.draws} 包 · UR×${s.urCount}</small>`
                    : '<small style="color:var(--muted)">尚未同步成绩</small>';
                  return `<tr>
                    <td class="admin-user-cell">
                      <div class="admin-user-row">
                        <div class="admin-avatar">${renderPixelAvatarSvg(u.avatarCardKey, u.username, { alt: u.displayName })}</div>
                        <div>
                          <strong>${esc(u.displayName)}${isSelf ? '（我）' : ''}</strong>
                          <small>@${esc(u.username)}</small>
                        </div>
                      </div>
                    </td>
                    <td>${progressHtml}</td>
                    <td>${badges}</td>
                    <td><small>${esc(fmtDate(u.lastSignInAt || u.createdAt))}</small></td>
                    <td>
                      <div class="admin-actions">
                        <button type="button" class="adm-btn adm-btn--sm" data-u-action="inspect" data-u-id="${esc(u.id)}">档案</button>
                        <button type="button" class="adm-btn adm-btn--sm adm-btn--info" data-u-action="reset-pw" data-u-id="${esc(u.id)}">改密</button>
                        <button type="button" class="adm-btn adm-btn--sm" data-u-action="edit" data-u-id="${esc(u.id)}">编辑</button>
                        <button type="button" class="adm-btn adm-btn--sm" data-u-action="ban" data-u-id="${esc(u.id)}" ${isSelf ? 'disabled' : ''}>${u.isBanned ? '解封' : '封禁'}</button>
                        <button type="button" class="adm-btn adm-btn--sm" data-u-action="reset-progress" data-u-id="${esc(u.id)}">清榜</button>
                        <button type="button" class="adm-btn adm-btn--sm adm-btn--danger" data-u-action="delete" data-u-id="${esc(u.id)}" ${isSelf ? 'disabled' : ''}>删除</button>
                      </div>
                    </td>
                  </tr>`;
                })
                .join('')
        }
      </tbody>
    </table>
  </div>

  <div class="admin-pager">
    <span>共 ${usersTotal} 位玩家 · 第 ${userPage} / ${totalPages} 页</span>
    <div class="admin-pager-btns">
      <button type="button" class="adm-btn adm-btn--sm" id="admPrevPage" ${userPage <= 1 ? 'disabled' : ''}>上一页</button>
      <button type="button" class="adm-btn adm-btn--sm" id="admNextPage" ${userPage >= totalPages ? 'disabled' : ''}>下一页</button>
    </div>
  </div>`;
}

function renderAuditTab(): string {
  const totalPages = Math.max(1, Math.ceil(auditTotal / auditPageSize));
  return `<div class="admin-toolbar">
    <strong style="flex:1">管理员操作审计日志</strong>
    <button type="button" class="adm-btn" id="admRefreshBtn" ${busy ? 'disabled' : ''}>刷新</button>
  </div>
  <div class="admin-table-wrap">
    <table class="admin-table">
      <thead>
        <tr>
          <th>时间</th>
          <th>操作管理员</th>
          <th>动作</th>
          <th>目标玩家</th>
          <th>附加详情</th>
        </tr>
      </thead>
      <tbody>
        ${
          auditLogs.length === 0
            ? `<tr><td colspan="5" style="text-align:center;padding:28px;color:var(--muted);font-weight:700">${busy ? '加载中…' : '暂无审计记录'}</td></tr>`
            : auditLogs
                .map(
                  (row) => `<tr>
                    <td><small>${esc(fmtDate(row.created_at))}</small></td>
                    <td><strong>@${esc(row.admin_username)}</strong></td>
                    <td><span class="adm-badge">${esc(ACTION_LABELS[row.action] ?? row.action)}</span></td>
                    <td>${row.target_username ? `@${esc(row.target_username)}` : '—'}</td>
                    <td><small style="font-family:monospace">${esc(JSON.stringify(row.detail ?? {}))}</small></td>
                  </tr>`,
                )
                .join('')
        }
      </tbody>
    </table>
  </div>
  <div class="admin-pager">
    <span>共 ${auditTotal} 条记录 · 第 ${auditPage} / ${totalPages} 页</span>
    <div class="admin-pager-btns">
      <button type="button" class="adm-btn adm-btn--sm" id="admAuditPrev" ${auditPage <= 1 ? 'disabled' : ''}>上一页</button>
      <button type="button" class="adm-btn adm-btn--sm" id="admAuditNext" ${auditPage >= totalPages ? 'disabled' : ''}>下一页</button>
    </div>
  </div>`;
}

function renderDashboard(): void {
  if (!currentAdmin) return;
  const k = stats ?? {
    totalUsers: 0,
    rankedUsers: 0,
    bannedUsers: 0,
    hiddenUsers: 0,
    totalDraws: 0,
    totalCollectedCards: 0,
  };

  root.innerHTML = `<header class="admin-header">
    <div class="admin-brand">
      <h1>GachaLab 管理后台 <span class="adm-badge adm-badge--admin" style="vertical-align:middle">${runtimeCfg.backend === 'sqlite' ? 'SQLite' : 'Supabase'}</span></h1>
      <p>当前管理员：<strong>${esc(currentAdmin.displayName)}</strong> (@${esc(currentAdmin.username)})</p>
    </div>
    <div class="admin-header-actions">
      <a class="adm-btn" href="/">返回游戏主页</a>
      <button type="button" class="adm-btn adm-btn--danger" id="admLogoutBtn">退出登录</button>
    </div>
  </header>

  <section class="admin-kpi-grid" aria-label="站点概览">
    <div class="admin-kpi"><span>注册玩家</span><b>${k.totalUsers.toLocaleString()}</b></div>
    <div class="admin-kpi"><span>已上榜玩家</span><b>${k.rankedUsers.toLocaleString()}</b></div>
    <div class="admin-kpi"><span>已封禁账号</span><b>${k.bannedUsers.toLocaleString()}</b></div>
    <div class="admin-kpi"><span>已隐藏榜单</span><b>${k.hiddenUsers.toLocaleString()}</b></div>
    <div class="admin-kpi"><span>全服累计开包</span><b>${k.totalDraws.toLocaleString()}</b></div>
  </section>

  ${
    banner
      ? `<div class="admin-banner${banner.isError ? ' is-error' : ''}" role="status">
          <div>
            ${esc(banner.text)}
            ${banner.tempPassword ? ` 临时密码：<code>${esc(banner.tempPassword)}</code>` : ''}
          </div>
          <div style="display:flex;gap:6px">
            ${banner.tempPassword ? `<button type="button" class="adm-btn adm-btn--sm adm-btn--primary" id="admCopyTempPw">复制密码</button>` : ''}
            <button type="button" class="adm-btn adm-btn--sm" id="admDismissBanner">关闭</button>
          </div>
        </div>`
      : ''
  }

  <div class="admin-tabs" role="tablist">
    <button type="button" role="tab" class="admin-tab" data-tab="users" aria-selected="${activeTab === 'users'}">玩家管理</button>
    <button type="button" role="tab" class="admin-tab" data-tab="audit" aria-selected="${activeTab === 'audit'}">审计日志</button>
  </div>

  <section class="admin-panel">
    ${activeTab === 'users' ? renderUsersTab() : renderAuditTab()}
  </section>`;

  bindDashboardEvents();
}

function findUser(id: string): AdminUserSummary | undefined {
  return users.find((u) => u.id === id);
}

async function openInspectModal(id: string): Promise<void> {
  openModal('玩家档案详情', '<p>正在加载玩家档案…</p>');
  const res = await api.getUser(id);
  if (!res.ok) {
    dialogBody.innerHTML = `<p class="admin-msg is-error">${esc(res.error)}</p>`;
    return;
  }
  const { user, saveMeta } = res.data;
  const s = user.stats;
  dialogBody.innerHTML = `
    <div class="admin-detail-grid">
      <div class="admin-detail-item"><span>昵称 / 用户名</span><b>${esc(user.displayName)} (@${esc(user.username)})</b></div>
      <div class="admin-detail-item"><span>角色 / 状态</span><b>${esc(user.role)} · ${user.isBanned ? '已封禁' : '正常'}${user.leaderboardHidden ? ' · 隐榜' : ''}</b></div>
      <div class="admin-detail-item"><span>注册时间</span><b>${esc(fmtDate(user.createdAt))}</b></div>
      <div class="admin-detail-item"><span>最近登录</span><b>${esc(fmtDate(user.lastSignInAt))}</b></div>
      <div class="admin-detail-item"><span>综合档案分</span><b>${s ? s.compositeScore.toLocaleString() : '—'}</b></div>
      <div class="admin-detail-item"><span>等级 / 开包 / 史料</span><b>${s ? `Lv.${s.level} / ${s.draws} 包 / ${s.chronicles}` : '—'}</b></div>
      <div class="admin-detail-item"><span>总收录 / 历史名人</span><b>${s ? `${s.totalCards} 张 / ${s.historicalUnique} 位` : '—'}</b></div>
      <div class="admin-detail-item"><span>UR / SSR / SR</span><b>${s ? `${s.urCount} / ${s.ssrCount} / ${s.srCount}` : '—'}</b></div>
      <div class="admin-detail-item"><span>最高单卡</span><b>${s && s.topCardName ? `${esc(s.topCardName)} (${s.topCardScore})` : '—'}</b></div>
      <div class="admin-detail-item"><span>欧气实测</span><b>${s ? `${formatLuckBp(s.luckRateBp)} (${esc(s.luckTitle)})` : '—'}</b></div>
      <div class="admin-detail-item"><span>云存档版本与体积</span><b>${saveMeta ? `rev #${saveMeta.revision} · ${fmtBytes(saveMeta.sizeBytes)}` : '无云端存档'}</b></div>
      <div class="admin-detail-item"><span>存档更新时间</span><b>${saveMeta ? esc(fmtDate(saveMeta.updatedAt)) : '—'}</b></div>
    </div>
    <div class="admin-dialog-footer">
      <button type="button" class="adm-btn" id="admCloseDetail">关闭</button>
    </div>`;
  document.getElementById('admCloseDetail')?.addEventListener('click', () => dialog.close());
}

function openResetPasswordModal(user: AdminUserSummary): void {
  openModal(
    `重置密码 · @${user.username}`,
    `<form class="admin-form" id="admResetPwForm">
      <p style="margin:0;font-size:13px;color:var(--muted)">重置后将立即吊销该玩家所有活跃登录会话，玩家需使用新密码重新登录。</p>
      <label class="admin-field">
        <span>指定新密码（留空可点击下方一键生成随机临时密码）</span>
        <input class="admin-input" type="text" name="password" minlength="6" maxlength="128" placeholder="至少 6 位，留空则随机生成" autocomplete="off">
      </label>
      <p class="admin-msg" id="admModalMsg"></p>
      <div class="admin-dialog-footer">
        <button type="button" class="adm-btn" id="admGenPwBtn">生成随机临时密码</button>
        <button type="submit" class="adm-btn adm-btn--primary">确认设置密码</button>
      </div>
    </form>`,
  );

  const form = document.getElementById('admResetPwForm') as HTMLFormElement;
  const msg = document.getElementById('admModalMsg')!;

  const submitReset = async (generate: boolean, password?: string) => {
    msg.className = 'admin-msg';
    msg.textContent = '正在重置密码并强制下线旧会话…';
    const res = await api.resetPassword(user.id, generate ? { generate: true } : { password });
    if (!res.ok) {
      msg.className = 'admin-msg is-error';
      msg.textContent = res.error;
      return;
    }
    dialog.close();
    setBanner(`已重置 @${user.username} 的密码并吊销旧会话。`, {
      tempPassword: res.data.temporaryPassword,
    });
  };

  document.getElementById('admGenPwBtn')?.addEventListener('click', () => {
    void submitReset(true);
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const pw = String(new FormData(form).get('password') ?? '');
    if (!pw) {
      void submitReset(true);
      return;
    }
    const check = validatePassword(pw);
    if (!check.ok) {
      msg.className = 'admin-msg is-error';
      msg.textContent = check.error;
      return;
    }
    void submitReset(false, check.password);
  });
}

function openEditUserModal(user: AdminUserSummary): void {
  const isSelf = currentAdmin?.id === user.id;
  openModal(
    `编辑玩家 · @${user.username}`,
    `<form class="admin-form" id="admEditUserForm">
      <label class="admin-field">
        <span>玩家昵称</span>
        <input class="admin-input" type="text" name="displayName" value="${esc(user.displayName)}" maxlength="24" required>
      </label>
      <label class="admin-check">
        <input type="checkbox" name="leaderboardHidden" ${user.leaderboardHidden ? 'checked' : ''}>
        <span>隐藏该玩家的排行榜成绩（不封号，但不在公开榜单显示）</span>
      </label>
      <label class="admin-field">
        <span>账号角色</span>
        <select class="admin-select" name="role" ${isSelf ? 'disabled' : ''}>
          <option value="player" ${user.role !== 'admin' ? 'selected' : ''}>普通玩家 (player)</option>
          <option value="admin" ${user.role === 'admin' ? 'selected' : ''}>管理员 (admin)</option>
        </select>
      </label>
      <p class="admin-msg" id="admModalMsg"></p>
      <div class="admin-dialog-footer">
        <button type="submit" class="adm-btn adm-btn--primary">保存修改</button>
      </div>
    </form>`,
  );

  const form = document.getElementById('admEditUserForm') as HTMLFormElement;
  const msg = document.getElementById('admModalMsg')!;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const body: { displayName: string; leaderboardHidden: boolean; role?: 'admin' | 'player' } = {
      displayName: String(fd.get('displayName') ?? ''),
      leaderboardHidden: fd.get('leaderboardHidden') === 'on',
    };
    if (!isSelf) {
      body.role = fd.get('role') === 'admin' ? 'admin' : 'player';
    }
    msg.className = 'admin-msg';
    msg.textContent = '正在保存…';
    const res = await api.updateUser(user.id, body);
    if (!res.ok) {
      msg.className = 'admin-msg is-error';
      msg.textContent = res.error;
      return;
    }
    dialog.close();
    banner = { text: `已更新玩家 @${user.username} 的资料与权限。` };
    await reloadAllData();
  });
}

function openBanModal(user: AdminUserSummary): void {
  const nextBanned = !user.isBanned;
  openModal(
    `${nextBanned ? '封禁账号' : '解除封禁'} · @${user.username}`,
    `<form class="admin-form" id="admBanForm">
      <p style="margin:0;font-size:13px;color:var(--muted)">
        ${
          nextBanned
            ? '封禁后将立即吊销该玩家会话、隐藏排行榜并禁止云端写入。'
            : '解封后玩家可重新登录并恢复云端存档同步与上榜。'
        }
      </p>
      <label class="admin-field">
        <span>操作备注 / 原因（可选，记入审计日志）</span>
        <input class="admin-input" type="text" name="reason" maxlength="200" placeholder="例如：异常刷分 / 玩家申诉解封">
      </label>
      <p class="admin-msg" id="admModalMsg"></p>
      <div class="admin-dialog-footer">
        <button type="submit" class="adm-btn ${nextBanned ? 'adm-btn--danger' : 'adm-btn--primary'}">
          ${nextBanned ? '确认封禁' : '确认解封'}
        </button>
      </div>
    </form>`,
  );

  const form = document.getElementById('admBanForm') as HTMLFormElement;
  const msg = document.getElementById('admModalMsg')!;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const reason = String(new FormData(form).get('reason') ?? '').trim();
    msg.textContent = '正在提交…';
    const res = await api.setBan(user.id, { banned: nextBanned, reason });
    if (!res.ok) {
      msg.className = 'admin-msg is-error';
      msg.textContent = res.error;
      return;
    }
    dialog.close();
    banner = { text: `${nextBanned ? '已封禁' : '已解封'}账号 @${user.username}。` };
    await reloadAllData();
  });
}

function openResetProgressModal(user: AdminUserSummary): void {
  openModal(
    `重置进度 / 清榜 · @${user.username}`,
    `<form class="admin-form" id="admResetProgForm">
      <label class="admin-check">
        <input type="checkbox" name="clearLeaderboard" checked>
        <span>清除排行榜成绩记录（leaderboard_entries）</span>
      </label>
      <label class="admin-check">
        <input type="checkbox" name="clearSave">
        <span>同时清空云端存档（player_saves，不可恢复）</span>
      </label>
      <p class="admin-msg" id="admModalMsg"></p>
      <div class="admin-dialog-footer">
        <button type="submit" class="adm-btn adm-btn--danger">确认执行</button>
      </div>
    </form>`,
  );

  const form = document.getElementById('admResetProgForm') as HTMLFormElement;
  const msg = document.getElementById('admModalMsg')!;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const clearLeaderboard = fd.get('clearLeaderboard') === 'on';
    const clearSave = fd.get('clearSave') === 'on';
    if (!clearLeaderboard && !clearSave) {
      msg.className = 'admin-msg is-error';
      msg.textContent = '请至少勾选一项清理操作';
      return;
    }
    msg.textContent = '正在清理…';
    const res = await api.resetProgress(user.id, { clearLeaderboard, clearSave });
    if (!res.ok) {
      msg.className = 'admin-msg is-error';
      msg.textContent = res.error;
      return;
    }
    dialog.close();
    banner = { text: `已清理玩家 @${user.username} 的选中进度数据。` };
    await reloadAllData();
  });
}

function openDeleteModal(user: AdminUserSummary): void {
  openModal(
    `永久删除账号 · @${user.username}`,
    `<form class="admin-form" id="admDeleteForm">
      <p style="margin:0;font-size:13px;color:var(--danger);font-weight:700">
        警告：此操作不可撤销，将永久删除该账号及其云端存档与排行榜记录！
      </p>
      <label class="admin-field">
        <span>请输入目标用户名 <code>${esc(user.username)}</code> 以确认删除</span>
        <input class="admin-input" type="text" name="confirm" required autocomplete="off" placeholder="${esc(user.username)}">
      </label>
      <p class="admin-msg" id="admModalMsg"></p>
      <div class="admin-dialog-footer">
        <button type="submit" class="adm-btn adm-btn--danger">永久删除</button>
      </div>
    </form>`,
  );

  const form = document.getElementById('admDeleteForm') as HTMLFormElement;
  const msg = document.getElementById('admModalMsg')!;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const typed = String(new FormData(form).get('confirm') ?? '').trim().toLowerCase();
    if (typed !== user.username) {
      msg.className = 'admin-msg is-error';
      msg.textContent = '输入的用户名不匹配';
      return;
    }
    msg.textContent = '正在删除账号…';
    const res = await api.deleteUser(user.id);
    if (!res.ok) {
      msg.className = 'admin-msg is-error';
      msg.textContent = res.error;
      return;
    }
    dialog.close();
    banner = { text: `已永久删除账号 @${user.username}。` };
    await reloadAllData();
  });
}

function bindDashboardEvents(): void {
  document.getElementById('admLogoutBtn')?.addEventListener('click', async () => {
    if (runtimeCfg.backend === 'sqlite') writeLocalToken(null);
    else await sb?.auth.signOut();
    currentAdmin = null;
    banner = null;
    renderLoginScreen();
  });

  document.getElementById('admDismissBanner')?.addEventListener('click', () => {
    banner = null;
    renderDashboard();
  });

  document.getElementById('admCopyTempPw')?.addEventListener('click', () => {
    if (banner?.tempPassword) {
      navigator.clipboard?.writeText(banner.tempPassword).then(() => {
        const btn = document.getElementById('admCopyTempPw');
        if (btn) btn.textContent = '已复制 ✓';
      });
    }
  });

  root.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.tab === 'audit' ? 'audit' : 'users';
      if (next !== activeTab) {
        activeTab = next;
        void reloadAllData();
      }
    });
  });

  const triggerSearch = () => {
    const input = document.getElementById('admSearchInput') as HTMLInputElement | null;
    const select = document.getElementById('admFilterSelect') as HTMLSelectElement | null;
    searchQuery = input?.value.trim() ?? '';
    filterMode = select?.value ?? 'all';
    userPage = 1;
    void reloadAllData();
  };

  document.getElementById('admSearchBtn')?.addEventListener('click', triggerSearch);
  document.getElementById('admFilterSelect')?.addEventListener('change', triggerSearch);
  document.getElementById('admSearchInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') triggerSearch();
  });
  document.getElementById('admRefreshBtn')?.addEventListener('click', () => void reloadAllData());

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
      if (action === 'inspect') void openInspectModal(id);
      else if (action === 'reset-pw') openResetPasswordModal(user);
      else if (action === 'edit') openEditUserModal(user);
      else if (action === 'ban') openBanModal(user);
      else if (action === 'reset-progress') openResetProgressModal(user);
      else if (action === 'delete') openDeleteModal(user);
    });
  });
}

async function bootstrapAdmin(): Promise<void> {
  runtimeCfg = await loadRuntimeConfig(true);
  if (runtimeCfg.mode !== 'full' || !runtimeCfg.features.admin) {
    renderStandaloneNotice();
    return;
  }

  if (runtimeCfg.backend === 'sqlite') {
    api = createAdminApi(async () => readLocalToken());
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
    await reloadAllData();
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
      storageKey: 'gachalab-auth-session',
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
  await reloadAllData();
}

void bootstrapAdmin();
