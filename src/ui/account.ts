import { LANGS, getLang, tr } from '@/core/i18n';
import { safe } from '@/core/person';
import { generateRandomAvatarSeed, renderPixelAvatarSvg } from '@/core/pixelAvatar';
import { number } from '@/core/rng';
import { resetSaveData } from '@/core/store';
import { clearCardMetaCache } from '@/core/collections';
import {
  changePlayerPassword,
  getAuthState,
  initCloudClient,
  refreshProfile,
  registerWithUsername,
  signInWithUsername,
  signOutAccount,
  subscribeAuth,
  updatePlayerAvatar,
  updatePlayerProfileSettings,
} from '@/cloud/client';
import { startRealtimeConnection, stopRealtimeConnection } from '@/cloud/realtime';
import { getCachedRuntimeConfig, loadRuntimeConfig } from '@/cloud/runtimeConfig';
import {
  attachCloudSaveListener,
  getSyncState,
  pushCloudStateNow,
  reconcileOnSignIn,
  resetSyncSessionState,
  setSyncBusyCheckHandler,
  setSyncConflictHandler,
  setSyncReloadUiHandler,
  subscribeSyncState,
  type SyncConflictInfo,
} from '@/cloud/sync';
import { LANG_ICON, brandLogoSvg, icon } from '@/render/icons';
import { sfx } from '@/render/audio';
import { sizeFx } from '@/render/effects';
import { invalidatePackMetrics, wakePack } from '@/render/pack3d';
import { app, byId } from '@/ui/appContext';
import { getDialog, openDialog } from '@/ui/dialog';
import { setLang, trNode } from '@/ui/i18nDom';
import { resetLeaderboardState } from '@/ui/leaderboard';
import { renderDock } from '@/ui/levelChest';
import { syncCurrentPack } from '@/ui/tray';
import { fitDock, fitTitle } from '@/ui/settings';

const LAST_UID_KEY = 'gachalab-last-uid';

let authTab: 'login' | 'register' = 'login';
let gateMode: 'login' | 'register' = 'login';
let guestMode = false;
let pendingAvatarKey: string = generateRandomAvatarSeed();
let activeConflict: SyncConflictInfo | null = null;
let cloudInitialized = false;
const gateDraft = { username: '', displayName: '' };

function readLastUid(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(LAST_UID_KEY) : null;
  } catch {
    return null;
  }
}

function writeLastUid(uid: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (uid) localStorage.setItem(LAST_UID_KEY, uid);
    else localStorage.removeItem(LAST_UID_KEY);
  } catch {}
}

function formatShortTime(iso: string | null): string {
  if (!iso) return '尚未同步';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '尚未同步';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function syncStatusMeta(): { label: string; tone: string } {
  const s = getSyncState();
  if (s.status === 'syncing') return { label: '云端同步中…', tone: 'is-syncing' };
  if (s.status === 'expired') return { label: '会话已过期', tone: 'is-error' };
  if (s.status === 'banned') return { label: '账号受限', tone: 'is-error' };
  if (s.status === 'error') return { label: '同步失败', tone: 'is-error' };
  if (s.pendingChanges) return { label: '待同步变更', tone: 'is-pending' };
  if (s.lastSyncedAt) return { label: `已同步 · ${formatShortTime(s.lastSyncedAt)}`, tone: 'is-ok' };
  return { label: '云端已就绪', tone: 'is-ok' };
}

function realtimeStatusMeta(): { label: string; tone: string; detail: string } {
  const s = getSyncState();
  const channelLabel =
    s.realtimeTransport === 'sse'
      ? 'SSE 实时通道'
      : s.realtimeTransport === 'supabase'
        ? 'Realtime 实时通道'
        : '实时通道';
  const revTag = s.revision ? ` · v${s.revision}` : '';
  if (s.realtimeStatus === 'connected') {
    return { label: `${channelLabel}已连接${revTag}`, tone: 'is-live', detail: '跨设备变动与好友赠卡秒级推送' };
  }
  if (s.realtimeStatus === 'connecting') {
    return { label: `${channelLabel}连接中…`, tone: 'is-connecting', detail: '正在建立双向实时同步通道' };
  }
  return { label: '等待连接实时通道', tone: 'is-idle', detail: '存档变更仍会自动云端同步' };
}

function patchOpenAccountSyncWidgets(): void {
  const modal = document.querySelector('[data-cloud-modal="account"]');
  if (!modal) return;
  const meta = syncStatusMeta();
  const rt = realtimeStatusMeta();
  const pill = document.getElementById('cloudSyncPill');
  if (pill) {
    pill.className = `cloud-sync-pill ${meta.tone}`;
    pill.textContent = tr(meta.label);
  }
  const rtBadge = document.getElementById('cloudRealtimeBadge');
  if (rtBadge) {
    rtBadge.className = `cloud-rt-badge ${rt.tone}`;
    rtBadge.innerHTML = `<i class="cloud-rt-dot" aria-hidden="true"></i><span>${safe(tr(rt.label))}</span>`;
  }
  const rtSub = document.getElementById('cloudRealtimeSub');
  if (rtSub) rtSub.textContent = tr(rt.detail);
  const warnEl = document.getElementById('cloudInlineWarn');
  const errText = getSyncState().error ?? '';
  if (warnEl) {
    warnEl.hidden = !errText;
    warnEl.textContent = errText ? tr(errText) : '';
  }
}

function nextLangCode(): 'zh' | 'zh-Hant' | 'en' {
  const curr = getLang();
  const order: Array<'zh' | 'zh-Hant' | 'en'> = ['zh', 'zh-Hant', 'en'];
  const idx = order.indexOf(curr);
  return order[(idx + 1) % order.length];
}

/* ---------- Full-Screen Auth Gate (shown before game when DB is connected & signed out) ---------- */

function authGateHtml(errorMsg = ''): string {
  const cfg = getCachedRuntimeConfig();
  const isReg = gateMode === 'register';
  const langName = LANGS.find(([code]) => code === getLang())?.[1] ?? '简体中文';
  const backendBadge =
    cfg.backend === 'sqlite' ? 'SQLite 云端档案' : 'Supabase 云端档案';

  const showcaseSeeds = ['px:a1b2c3d4', 'px:f0e1d2c3', 'px:778899aa', 'px:42cafe99', 'px:19bc7e31'];

  return `<div class="auth-gate-topbar">
      <button type="button" class="auth-gate-lang" data-gate-lang aria-label="切换语言">
        ${LANG_ICON}<span>${safe(langName)}</span>
      </button>
    </div>
    <div class="auth-gate-folio${isReg ? ' is-register' : ''}">
      <aside class="auth-gate-brand">
        <div class="auth-gate-brand-top">
          <div class="auth-gate-emblem-row">
            <div class="auth-gate-logo">${brandLogoSvg()}</div>
            <div class="auth-gate-title-group">
              <span class="auth-gate-pill">1 in 100 Billion</span>
              <h1>1000亿分之一</h1>
            </div>
          </div>
          <p class="auth-gate-tagline">从地球历史上的所有人类中抽一个，建立你的专属云端人类历史卡册</p>

          <div class="auth-gate-avatar-strip" aria-hidden="true">
            ${showcaseSeeds
              .map(
                (seed) =>
                  `<span class="auth-gate-mini-px">${renderPixelAvatarSvg(seed)}</span>`,
              )
              .join('')}
            <span class="auth-gate-strip-cap">随机像素史官</span>
          </div>
        </div>

        <ul class="auth-gate-highlights">
          <li>
            <span class="auth-hl-icon" aria-hidden="true">☁</span>
            <div><strong>云端存档同步</strong><span>跨设备自动保存图鉴、奖杯、史料与欧气记录</span></div>
          </li>
          <li>
            <span class="auth-hl-icon" aria-hidden="true">★</span>
            <div><strong>五维全服排行</strong><span>综合分、总收录、历史名人、单卡欧皇与欧气榜</span></div>
          </li>
          <li>
            <span class="auth-hl-icon" aria-hidden="true">✦</span>
            <div><strong>纯用户名免邮箱</strong><span>无需邮箱验证，3 秒创建专属档案即刻开包</span></div>
          </li>
        </ul>

        <div class="auth-gate-meta">
          <span class="auth-gate-backend"><i class="auth-gate-status-dot" aria-hidden="true"></i>${safe(backendBadge)}</span>
          <button type="button" class="auth-gate-guest-link" data-gate-guest>游客先试玩 ›</button>
        </div>
      </aside>

      <div class="auth-gate-card">
        <div class="cloud-tabs auth-gate-tabs" role="tablist" aria-label="登录或注册">
          <button type="button" role="tab" class="cloud-tab" data-gate-tab="login" aria-selected="${!isReg}">登录账号</button>
          <button type="button" role="tab" class="cloud-tab" data-gate-tab="register" aria-selected="${isReg}">注册新账号</button>
        </div>

        <div class="auth-gate-head">
          <h2>${isReg ? '创建你的史官档案' : '欢迎回到人类历史卡册'}</h2>
          <p>${
            isReg
              ? '选一个喜欢的像素头像，设置用户名与密码即可开启抽卡之旅。'
              : '登录你的玩家账号以继续抽卡、同步云端图鉴并参与全服排行。'
          }</p>
        </div>

        ${
          getAuthState().networkError
            ? `<div class="auth-gate-offline" role="alert"><span>${safe(getAuthState().networkError!)}</span><button type="button" class="cloud-btn" data-gate-retry>重新连接</button></div>`
            : ''
        }

        <form class="cloud-form auth-gate-form" id="authGateForm" data-gate-mode="${gateMode}" novalidate>
          ${
            isReg
              ? `<div class="px-avatar-picker px-avatar-picker--compact">
                  <div class="px-avatar-frame px-avatar-frame--md" id="gateAvatarPreview">${renderPixelAvatarSvg(pendingAvatarKey, null, { alt: '随机像素头像' })}</div>
                  <div class="px-avatar-picker-copy">
                    <strong>初始像素头像</strong>
                    <small>已随机生成，注册后随时可更换</small>
                  </div>
                  <button type="button" class="cloud-btn px-reroll-btn" data-reroll-avatar="gate">🎲 换一个</button>
                </div>`
              : ''
          }

          ${
            isReg
              ? `<div class="auth-field-grid">
                  <label class="cloud-field">
                    <span>用户名</span>
                    <input type="text" name="username" value="${safe(gateDraft.username)}" required minlength="3" maxlength="24" autocomplete="username" placeholder="3–24位字母/数字/_/-" spellcheck="false" autocapitalize="off">
                  </label>
                  <label class="cloud-field">
                    <span>玩家昵称 <small>（可选）</small></span>
                    <input type="text" name="displayName" value="${safe(gateDraft.displayName)}" maxlength="24" autocomplete="nickname" placeholder="支持中文，留空同用户名">
                  </label>
                </div>
                <div class="auth-field-grid">
                  <label class="cloud-field">
                    <span>设置密码</span>
                    <div class="cloud-pw-wrap">
                      <input type="password" name="password" required minlength="6" maxlength="128" autocomplete="new-password" placeholder="至少 6 位">
                      <button type="button" class="cloud-pw-toggle" data-pw-toggle aria-pressed="false" aria-label="显示密码">显示</button>
                    </div>
                  </label>
                  <label class="cloud-field">
                    <span>确认密码</span>
                    <div class="cloud-pw-wrap">
                      <input type="password" name="confirmPassword" required minlength="6" maxlength="128" autocomplete="new-password" placeholder="再次输入密码">
                      <button type="button" class="cloud-pw-toggle" data-pw-toggle aria-pressed="false" aria-label="显示密码">显示</button>
                    </div>
                  </label>
                </div>`
              : `<label class="cloud-field">
                  <span>用户名</span>
                  <input type="text" name="username" value="${safe(gateDraft.username)}" required minlength="3" maxlength="24" autocomplete="username" placeholder="请输入 3–24 位用户名" spellcheck="false" autocapitalize="off">
                </label>
                <label class="cloud-field">
                  <span>密码</span>
                  <div class="cloud-pw-wrap">
                    <input type="password" name="password" required minlength="6" maxlength="128" autocomplete="current-password" placeholder="请输入登录密码">
                    <button type="button" class="cloud-pw-toggle" data-pw-toggle aria-pressed="false" aria-label="显示密码">显示</button>
                  </div>
                </label>`
          }

          <p class="cloud-msg auth-gate-msg${errorMsg ? ' is-error' : ''}" id="authGateMsg" role="status">${safe(errorMsg)}</p>

          <button type="submit" class="cloud-submit-btn auth-gate-submit" id="authGateSubmit">
            ${isReg ? '立即注册并进入游戏' : '登录并进入游戏'}
          </button>
        </form>

        <div class="auth-gate-footer">
          <div class="auth-gate-switch">
            ${
              isReg
                ? `<span>已有玩家账号？</span><button type="button" class="auth-gate-link-btn" data-gate-tab="login">直接登录</button>`
                : `<span>还没有账号？</span><button type="button" class="auth-gate-link-btn" data-gate-tab="register">立即免费注册</button>`
            }
          </div>
          <p class="auth-gate-note">纯用户名免邮箱体系 · 忘记密码请联系管理员重置</p>
        </div>
      </div>
    </div>`;
}

export function renderAuthGate(errorMsg = ''): void {
  const gate = document.getElementById('authGate');
  if (!gate) return;
  gate.innerHTML = authGateHtml(errorMsg);
  if (getLang() !== 'zh') trNode(gate);
}

export function showAuthGate(mode: 'login' | 'register' = 'login', errorMsg = ''): void {
  gateMode = mode;
  const gate = document.getElementById('authGate');
  if (!gate) return;
  document.body.classList.add('auth-gated');
  gate.hidden = false;
  renderAuthGate(errorMsg);
  requestAnimationFrame(() => {
    gate.querySelector<HTMLInputElement>('input[name="username"]')?.focus({ preventScroll: true });
  });
}

export function hideAuthGate(): void {
  const gate = document.getElementById('authGate');
  if (gate) gate.hidden = true;
  const wasGated = document.body.classList.contains('auth-gated');
  document.body.classList.remove('auth-gated');
  if (wasGated) {
    app.hooks.ensurePack3dReady();
    // Recalculate 3D canvas, FX & responsive typography once #frame becomes visible
    requestAnimationFrame(() => {
      sizeFx();
      invalidatePackMetrics();
      fitTitle();
      fitDock();
      wakePack();
    });
  }
}

/* ---------- Topbar Account Pill & Dialogs ---------- */

export function renderAccountButton(): void {
  const btn = document.getElementById('accountButton');
  if (!btn) return;
  const cfg = getCachedRuntimeConfig();
  if (!cfg.features.auth) {
    btn.hidden = true;
    return;
  }

  btn.hidden = false;
  const auth = getAuthState();
  const sync = getSyncState();

  if (auth.user && auth.profile) {
    const hasErr = sync.status === 'error' || sync.status === 'banned' || sync.status === 'expired';
    const dotClass = hasErr
      ? 'is-error'
      : sync.status === 'syncing'
        ? 'is-syncing'
        : sync.pendingChanges
          ? 'is-pending'
          : 'is-ok';
    btn.classList.add('is-signed-in');
    btn.classList.toggle('has-sync-error', hasErr);
    btn.innerHTML = `<span class="account-pill-avatar">${renderPixelAvatarSvg(auth.profile.avatarCardKey, auth.profile.username)}<span class="account-dot ${dotClass}" aria-hidden="true"></span></span><span class="account-pill-name">${safe(auth.profile.displayName)}</span>`;
    btn.setAttribute('aria-label', `${auth.profile.displayName} · 账号与云端存档`);
    btn.title = sync.error ? `@${auth.profile.username} · ${tr(sync.error)}` : `@${auth.profile.username}`;
  } else {
    btn.classList.remove('is-signed-in', 'has-sync-error');
    btn.innerHTML = `<span class="account-pill-icon" aria-hidden="true">${icon('user')}</span><span>${safe(tr('登录'))}</span>`;
    btn.setAttribute('aria-label', tr('登录或注册账号'));
    btn.title = tr('登录或注册账号');
  }
}

function authDialogHtml(errorMsg = ''): string {
  const isReg = authTab === 'register';
  return `<div class="cloud-modal" data-cloud-modal="auth">
    <div class="cloud-tabs" role="tablist" aria-label="账号操作">
      <button type="button" role="tab" class="cloud-tab" data-auth-tab="login" aria-selected="${!isReg}">登录账号</button>
      <button type="button" role="tab" class="cloud-tab" data-auth-tab="register" aria-selected="${isReg}">快速注册</button>
    </div>
    <p class="cloud-lead">
      ${
        isReg
          ? '仅需用户名与密码即可创建云端档案，无需邮箱。注册后本地进度会自动同步上云并参与全服排行。'
          : '使用用户名登录以同步云端存档与参与全服排行榜。'
      }
    </p>
    <form class="cloud-form" id="cloudAuthForm" data-auth-mode="${authTab}" novalidate>
      ${
        isReg
          ? `<div class="px-avatar-picker">
              <div class="px-avatar-frame px-avatar-frame--lg" id="dialogAvatarPreview">${renderPixelAvatarSvg(pendingAvatarKey, null, { alt: '随机像素头像' })}</div>
              <div class="px-avatar-picker-copy">
                <strong>随机像素头像</strong>
                <small>自动为你分配专属像素头像</small>
                <button type="button" class="cloud-btn px-reroll-btn" data-reroll-avatar="dialog">🎲 随机换一个</button>
              </div>
            </div>`
          : ''
      }
      <label class="cloud-field">
        <span>用户名 <small>（3–24 位字母、数字、下划线或连字符）</small></span>
        <input type="text" name="username" required minlength="3" maxlength="24" autocomplete="username" placeholder="例如：archive_master" spellcheck="false" autocapitalize="off">
      </label>
      ${
        isReg
          ? `<label class="cloud-field">
              <span>玩家昵称 <small>（可选，支持中文，最多 24 字）</small></span>
              <input type="text" name="displayName" maxlength="24" autocomplete="nickname" placeholder="留空则默认使用用户名">
            </label>`
          : ''
      }
      <label class="cloud-field">
        <span>密码 <small>（至少 6 位）</small></span>
        <div class="cloud-pw-wrap">
          <input type="password" name="password" required minlength="6" maxlength="128" autocomplete="${isReg ? 'new-password' : 'current-password'}" placeholder="请输入密码">
          <button type="button" class="cloud-pw-toggle" data-pw-toggle aria-pressed="false" aria-label="显示密码">显示</button>
        </div>
      </label>
      ${
        isReg
          ? `<label class="cloud-field">
              <span>确认密码</span>
              <div class="cloud-pw-wrap">
                <input type="password" name="confirmPassword" required minlength="6" maxlength="128" autocomplete="new-password" placeholder="再次输入密码">
                <button type="button" class="cloud-pw-toggle" data-pw-toggle aria-pressed="false" aria-label="显示密码">显示</button>
              </div>
            </label>`
          : ''
      }
      <p class="cloud-msg${errorMsg ? ' is-error' : ''}" id="cloudAuthMsg" role="status">${safe(errorMsg)}</p>
      <button type="submit" class="cloud-submit-btn" id="cloudAuthSubmit">
        ${isReg ? '立即注册并上云' : '登录并同步存档'}
      </button>
    </form>
    <p class="cloud-footnote">本服采用纯用户名体系，无需绑定邮箱；如忘记密码请联系管理员重置。</p>
  </div>`;
}

function accountDialogHtml(statusMsg = '', isError = false): string {
  const auth = getAuthState();
  const cfg = getCachedRuntimeConfig();
  const profile = auth.profile;
  if (!auth.user || !profile) return authDialogHtml();

  const meta = syncStatusMeta();
  const rt = realtimeStatusMeta();
  const sync = getSyncState();
  const pendingGifts = app.hooks.getPendingGiftCount();
  const bioLen = (profile.bio ?? '').length;

  return `<div class="cloud-modal cloud-modal--wide" data-cloud-modal="account">
    <div class="cloud-col cloud-col--left">
      <div class="cloud-account-card">
        <div class="cloud-account-head">
          <div class="cloud-account-identity">
            <div class="px-avatar-frame px-avatar-frame--lg" id="cloudAccountAvatar">${renderPixelAvatarSvg(profile.avatarCardKey, profile.username, { alt: profile.displayName })}</div>
            <div class="cloud-account-title">
              <strong class="cloud-account-name" id="cloudAccountName">${safe(profile.displayName)}</strong>
              <div class="cloud-account-handle">@${safe(profile.username)}${auth.isAdmin ? ' <span class="cloud-role-badge">管理员</span>' : ''}${profile.leaderboardHidden ? ' <span class="cloud-role-badge is-warn">榜单已隐藏</span>' : ''}</div>
              <p class="cloud-account-bio" id="cloudAccountBio"${profile.bio ? '' : ' hidden'}>${safe(profile.bio ?? '')}</p>
            </div>
          </div>
          <span class="cloud-sync-pill ${meta.tone}" id="cloudSyncPill">${safe(meta.label)}</span>
        </div>

        <div class="cloud-rt-box">
          <div class="cloud-rt-row">
            <span class="cloud-rt-badge ${rt.tone}" id="cloudRealtimeBadge"><i class="cloud-rt-dot" aria-hidden="true"></i><span>${safe(rt.label)}</span></span>
          </div>
          <small class="cloud-rt-sub" id="cloudRealtimeSub">${safe(rt.detail)}</small>
        </div>

        <p class="cloud-inline-warn" id="cloudInlineWarn"${sync.error ? '' : ' hidden'}>${safe(sync.error ?? '')}</p>

        <div class="cloud-account-actions">
          <button type="button" class="cloud-btn" data-account-action="reroll-avatar">🎲 随机换头像</button>
          <button type="button" class="cloud-btn cloud-btn--primary" data-account-action="sync-now">${icon('refresh')}<span>立即同步</span></button>
          ${
            auth.isAdmin && cfg.features.admin
              ? `<a class="cloud-btn cloud-btn--admin" href="/admin" target="_blank" rel="noopener">${icon('shield')}<span>管理后台</span></a>`
              : ''
          }
          <button type="button" class="cloud-btn cloud-btn--danger" data-account-action="sign-out">${icon('logout')}<span>退出登录</span></button>
        </div>
      </div>

      <div class="cloud-quick-links">
        ${
          cfg.features.social
            ? `<button type="button" class="cloud-quick-card" data-account-action="open-inbox">
                <span class="cloud-quick-ico">${icon('mail')}</span>
                <span class="cloud-quick-copy">
                  <strong>我的收件箱</strong>
                  <small>查看并拆封好友赠送的图鉴</small>
                </span>
                ${pendingGifts > 0 ? `<em class="cloud-quick-badge">${number(pendingGifts)} 待领</em>` : '<span class="cloud-quick-arrow">›</span>'}
              </button>`
            : ''
        }
        <button type="button" class="cloud-quick-card" data-account-action="open-archive">
          <span class="cloud-quick-ico">${icon('book')}</span>
          <span class="cloud-quick-copy">
            <strong>我的历史档案</strong>
            <small>欧气统计、馆藏之最与收藏画像</small>
          </span>
          <span class="cloud-quick-arrow">›</span>
        </button>
      </div>
    </div>

    <div class="cloud-col cloud-col--right">
      <form class="cloud-section-card" id="cloudProfileForm">
        <h4>个人资料与社交隐私</h4>
        <label class="cloud-field">
          <span>玩家昵称 <small>（最多 24 字）</small></span>
          <input type="text" name="displayName" maxlength="24" value="${safe(profile.displayName)}" placeholder="输入新昵称" required>
        </label>
        <label class="cloud-field">
          <span>个性签名 <small id="cloudBioCount">（${bioLen}/120）</small></span>
          <textarea name="bio" rows="2" maxlength="120" placeholder="写一句给其他史官看的话，例如：欢迎来互赠缺卡！">${safe(profile.bio ?? '')}</textarea>
        </label>
        <div class="cloud-switch-list">
          <label class="cloud-switch-row">
            <span>
              <strong>公开我的图鉴给其他玩家</strong>
              <small>开启后，其他玩家可在你的档案中浏览已收录卡片</small>
            </span>
            <input type="checkbox" class="cloud-switch" name="archivePublic" ${profile.archivePublic ? 'checked' : ''}>
          </label>
          <label class="cloud-switch-row">
            <span>
              <strong>允许好友给我送图鉴</strong>
              <small>开启后，其他玩家可每日向你的收件箱赠送你未收录的卡</small>
            </span>
            <input type="checkbox" class="cloud-switch" name="acceptGifts" ${profile.acceptGifts ? 'checked' : ''}>
          </label>
        </div>
        <div class="cloud-form-foot">
          <button type="submit" class="cloud-btn cloud-btn--primary">保存资料与隐私</button>
        </div>
      </form>

      <form class="cloud-section-card" id="cloudPasswordForm">
        <h4>修改登录密码</h4>
        <div class="cloud-pass-grid cloud-pass-grid--compact">
          <div class="cloud-pw-wrap">
            <input type="password" name="currentPassword" minlength="6" maxlength="128" autocomplete="current-password" placeholder="当前密码" required>
            <button type="button" class="cloud-pw-toggle" data-pw-toggle aria-pressed="false" aria-label="显示密码">显示</button>
          </div>
          <div class="cloud-pw-wrap">
            <input type="password" name="newPassword" minlength="6" maxlength="128" autocomplete="new-password" placeholder="新密码（至少 6 位）" required>
            <button type="button" class="cloud-pw-toggle" data-pw-toggle aria-pressed="false" aria-label="显示密码">显示</button>
          </div>
          <div class="cloud-pw-wrap">
            <input type="password" name="confirmPassword" minlength="6" maxlength="128" autocomplete="new-password" placeholder="确认新密码" required>
            <button type="button" class="cloud-pw-toggle" data-pw-toggle aria-pressed="false" aria-label="显示密码">显示</button>
          </div>
        </div>
        <div class="cloud-form-foot">
          <button type="submit" class="cloud-btn">更新登录密码</button>
        </div>
      </form>

      <p class="cloud-msg${isError ? ' is-error' : statusMsg ? ' is-ok' : ''}" id="cloudAccountMsg" role="status">${safe(statusMsg)}</p>
    </div>
  </div>`;
}

export function showAccountDialog(initialTab?: 'login' | 'register'): void {
  const cfg = getCachedRuntimeConfig();
  if (!cfg.features.auth) return;
  if (initialTab) authTab = initialTab;
  const auth = getAuthState();
  sfx('nav');
  if (auth.user && auth.profile) {
    openDialog('我的云端账号', accountDialogHtml(), null, {
      size: 'wide',
      kind: 'account',
      headerExtra: `<span class="dialog-head-pill">@${safe(auth.profile.username)}</span>`,
    });
  } else {
    openDialog(authTab === 'register' ? '注册玩家账号' : '登录玩家账号', authDialogHtml());
  }
  if (getLang() !== 'zh') trNode(byId('dialogBody'));
}

export function showSyncConflictDialog(conflict: SyncConflictInfo): void {
  activeConflict = conflict;
  const l = conflict.localSummary;
  const c = conflict.cloudSummary;
  const cloudTime = conflict.cloudUpdatedAt
    ? new Date(conflict.cloudUpdatedAt).toLocaleString()
    : '未知时间';

  openDialog(
    '发现本地与云端存档差异',
    `<div class="cloud-modal" data-cloud-modal="conflict">
      <p class="cloud-lead">你的浏览器本地与云端账号均存在不同进度，请选择同步方式：</p>
      <div class="cloud-conflict-grid">
        <div class="cloud-conflict-card">
          <span class="cloud-conflict-tag">当前浏览器本地</span>
          <ul>
            <li><span>等级</span><b>Lv.${number(l.level)}</b></li>
            <li><span>已收录</span><b>${number(l.totalCards)} 张</b></li>
            <li><span>历史名人</span><b>${number(l.historicalUnique)} 位</b></li>
            <li><span>已开包</span><b>${number(l.draws)} 包</b></li>
            <li><span>综合分</span><b>${number(l.compositeScore)}</b></li>
          </ul>
        </div>
        <div class="cloud-conflict-card is-cloud">
          <span class="cloud-conflict-tag">云端账号存档</span>
          <ul>
            <li><span>等级</span><b>Lv.${number(c.level)}</b></li>
            <li><span>已收录</span><b>${number(c.totalCards)} 张</b></li>
            <li><span>历史名人</span><b>${number(c.historicalUnique)} 位</b></li>
            <li><span>已开包</span><b>${number(c.draws)} 包</b></li>
            <li><span>综合分</span><b>${number(c.compositeScore)}</b></li>
          </ul>
          <small class="cloud-conflict-time">云端更新：${safe(cloudTime)}</small>
        </div>
      </div>
      <div class="cloud-conflict-actions">
        <button type="button" class="cloud-submit-btn" data-conflict-choice="merge">智能合并两端进度（推荐）</button>
        <div class="cloud-conflict-sub">
          <button type="button" class="cloud-btn" data-conflict-choice="cloud">使用云端存档</button>
          <button type="button" class="cloud-btn" data-conflict-choice="local">用本地覆盖云端</button>
        </div>
      </div>
      <p class="cloud-msg" id="cloudConflictMsg" role="status"></p>
    </div>`,
    null,
    { locked: true, kind: 'conflict' },
  );
  if (getLang() !== 'zh') trNode(byId('dialogBody'));
}

export function getSettingsCloudBannerHtml(): string {
  const cfg = getCachedRuntimeConfig();
  if (!cfg.features.auth) return '';
  const auth = getAuthState();
  if (auth.user && auth.profile) {
    const meta = syncStatusMeta();
    const rt = realtimeStatusMeta();
    return `<div class="setting-card setting-cloud-card">
      <div class="setting-head">
        <strong>云端账号与实时同步</strong>
        <p>${safe(auth.profile.displayName)} (@${safe(auth.profile.username)}) · ${safe(meta.label)}</p>
      </div>
      <div class="setting-cloud-rt">
        <span class="cloud-rt-badge ${rt.tone}"><i class="cloud-rt-dot" aria-hidden="true"></i><span>${safe(rt.label)}</span></span>
        <small>所有图鉴、奖杯、史料与赠礼记录均由云端数据库自动保存，跨设备登录自动恢复，无需手动导出备份。</small>
      </div>
      <div class="backup-actions">
        <button type="button" class="backup-btn backup-btn--primary" data-open-account>管理云端账号</button>
        <button type="button" class="backup-btn" data-account-quick-sync>立即同步云端</button>
      </div>
      <p class="backup-status" id="backupStatus" role="status"></p>
    </div>`;
  }
  return `<div class="setting-card setting-cloud-card">
    <div class="setting-head">
      <strong>云端存档与全服排行榜</strong>
      <p>登录后自动备份进度到云端，并同步参与五维全服排行</p>
    </div>
    <div class="backup-actions">
      <button type="button" class="backup-btn backup-btn--primary" data-open-account>登录 / 注册账号</button>
    </div>
  </div>`;
}

function refreshGameUiAfterCloudLoad(): void {
  app.pending = null;
  app.hooks.counters();
  app.hooks.syncLevelShownFromSave();
  syncCurrentPack();
  app.hooks.renderTray();
  app.hooks.updateMarketDot();
  if (app.screen === 'binder') app.hooks.renderBinder();
  if (app.screen === 'market') app.hooks.renderMarket();
  if (app.screen === 'workshop') app.hooks.renderWorkshop();
  if (app.screen === 'trophy') app.hooks.renderTrophies();
  if (app.screen === 'leaderboard') app.hooks.renderLeaderboard();
}

async function completeSignInFlow(): Promise<void> {
  guestMode = false;
  gateDraft.username = '';
  gateDraft.displayName = '';
  const uid = getAuthState().user?.id ?? null;
  const prevUid = readLastUid();
  // Prevent cross-account save bleed if another user previously played on this browser
  if (uid && prevUid && prevUid !== uid) {
    clearCardMetaCache();
    resetSaveData({ silent: true });
    refreshGameUiAfterCloudLoad();
  }
  if (uid) writeLastUid(uid);

  hideAuthGate();
  resetLeaderboardState();
  if (app.screen !== 'home') app.hooks.show('home');
  renderAccountButton();
  await reconcileOnSignIn();
  refreshGameUiAfterCloudLoad();
  renderDock();
  app.hooks.fitDock();
  startRealtimeConnection();
  app.hooks.refreshInboxState();
}

export function bindAccountEvents(): void {
  app.hooks.openAccountDialog = showAccountDialog;

  document.getElementById('accountButton')?.addEventListener('click', () => {
    showAccountDialog();
  });

  const togglePasswordVisibility = (pwToggle: HTMLButtonElement): void => {
    const input = pwToggle.parentElement?.querySelector('input');
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    pwToggle.setAttribute('aria-pressed', String(show));
    pwToggle.setAttribute('aria-label', tr(show ? '隐藏密码' : '显示密码'));
    pwToggle.textContent = tr(show ? '隐藏' : '显示');
  };

  const setAccountMsg = (msg: string, isError = false): void => {
    const el = document.getElementById('cloudAccountMsg');
    if (!el) return;
    el.className = `cloud-msg${isError ? ' is-error' : msg ? ' is-ok' : ''}`;
    el.textContent = tr(msg);
  };

  const captureGateDraft = (): void => {
    const form = document.getElementById('authGateForm') as HTMLFormElement | null;
    if (!form) return;
    const u = form.querySelector<HTMLInputElement>('input[name="username"]');
    const d = form.querySelector<HTMLInputElement>('input[name="displayName"]');
    if (u) gateDraft.username = u.value;
    if (d) gateDraft.displayName = d.value;
  };

  /* ---------- Full-Screen Auth Gate Events ---------- */
  const authGate = document.getElementById('authGate');
  authGate?.addEventListener('input', (event) => {
    const input = event.target as HTMLInputElement;
    if (input.name === 'username') gateDraft.username = input.value;
    if (input.name === 'displayName') gateDraft.displayName = input.value;
    if (input.hasAttribute('aria-invalid')) input.removeAttribute('aria-invalid');
  });

  authGate?.addEventListener('click', (event) => {
    const target = event.target as Element;

    if (target.closest('[data-gate-guest]')) {
      sfx('nav');
      guestMode = true;
      hideAuthGate();
      renderAccountButton();
      renderDock();
      return;
    }

    if (target.closest('[data-gate-retry]')) {
      const btn = target.closest<HTMLButtonElement>('[data-gate-retry]')!;
      if (btn.disabled) return;
      btn.disabled = true;
      sfx('tick');
      void refreshProfile().then(() => {
        if (getAuthState().user) {
          void completeSignInFlow();
        } else {
          renderAuthGate();
        }
      });
      return;
    }

    if (target.closest('[data-gate-lang]')) {
      captureGateDraft();
      sfx('tick');
      void setLang(nextLangCode()).then(() => {
        if (document.body.classList.contains('auth-gated')) renderAuthGate();
      });
      return;
    }

    const pwToggle = target.closest<HTMLButtonElement>('[data-pw-toggle]');
    if (pwToggle) {
      togglePasswordVisibility(pwToggle);
      return;
    }

    if (target.closest('[data-reroll-avatar="gate"]')) {
      pendingAvatarKey = generateRandomAvatarSeed();
      sfx('tick');
      const box = document.getElementById('gateAvatarPreview');
      if (box) {
        box.innerHTML = renderPixelAvatarSvg(pendingAvatarKey, null, { alt: '随机像素头像' });
        box.classList.remove('is-pop');
        void box.offsetWidth;
        box.classList.add('is-pop');
      }
      return;
    }

    const tabBtn = target.closest<HTMLElement>('[data-gate-tab]');
    if (tabBtn) {
      const next = tabBtn.dataset.gateTab === 'register' ? 'register' : 'login';
      if (gateMode !== next) {
        captureGateDraft();
        gateMode = next;
        if (gateMode === 'register') pendingAvatarKey = generateRandomAvatarSeed();
        sfx('tick');
        renderAuthGate();
      }
    }
  });

  authGate?.addEventListener('submit', async (event) => {
    const form = event.target as HTMLFormElement;
    if (form.id !== 'authGateForm') return;
    event.preventDefault();

    const mode = form.dataset.gateMode === 'register' ? 'register' : 'login';
    const fd = new FormData(form);
    const username = String(fd.get('username') ?? '');
    const password = String(fd.get('password') ?? '');
    const displayName = String(fd.get('displayName') ?? '');
    const confirmPassword = String(fd.get('confirmPassword') ?? '');
    const msgEl = document.getElementById('authGateMsg');
    const submitBtn = document.getElementById('authGateSubmit') as HTMLButtonElement | null;

    form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));

    const markFieldError = (name: string, msg: string) => {
      sfx('softDeny');
      const input = form.querySelector<HTMLInputElement>(`input[name="${name}"]`);
      if (input) {
        input.setAttribute('aria-invalid', 'true');
        input.focus();
      }
      if (msgEl) {
        msgEl.className = 'cloud-msg is-error';
        msgEl.textContent = tr(msg);
      }
    };

    if (!username.trim()) {
      markFieldError('username', '请输入用户名');
      return;
    }
    if (password.length < 6) {
      markFieldError('password', '密码长度至少需要 6 位');
      return;
    }
    if (mode === 'register' && password !== confirmPassword) {
      markFieldError('confirmPassword', '两次输入的密码不一致');
      return;
    }

    if (submitBtn) submitBtn.disabled = true;
    if (msgEl) {
      msgEl.className = 'cloud-msg';
      msgEl.textContent = tr(mode === 'register' ? '正在创建账号…' : '正在登录…');
    }

    const res =
      mode === 'register'
        ? await registerWithUsername(username, password, displayName, pendingAvatarKey)
        : await signInWithUsername(username, password);

    if (!res.ok) {
      sfx('softDeny');
      if (submitBtn) submitBtn.disabled = false;
      if (msgEl) {
        msgEl.className = 'cloud-msg is-error';
        msgEl.textContent = tr(res.error);
      }
      if (/密码/.test(res.error)) {
        form.querySelector<HTMLInputElement>('input[name="password"]')?.setAttribute('aria-invalid', 'true');
      } else if (/用户名/.test(res.error)) {
        form.querySelector<HTMLInputElement>('input[name="username"]')?.setAttribute('aria-invalid', 'true');
      }
      return;
    }

    sfx('trophyUnlock', 1);
    await completeSignInFlow();
  });

  /* ---------- In-Game Dialog Events ---------- */
  const dialogBody = byId('dialogBody');

  dialogBody.addEventListener('click', async (event) => {
    const target = event.target as Element;

    const pwToggle = target.closest<HTMLButtonElement>('[data-pw-toggle]');
    if (pwToggle) {
      togglePasswordVisibility(pwToggle);
      return;
    }

    if (target.closest('[data-open-account]')) {
      showAccountDialog();
      return;
    }

    if (target.closest('[data-account-quick-sync]')) {
      const btn = target.closest<HTMLButtonElement>('[data-account-quick-sync]')!;
      if (btn.disabled) return;
      btn.disabled = true;
      sfx('tick');
      const ok = await pushCloudStateNow();
      btn.disabled = false;
      renderAccountButton();
      const status = document.getElementById('backupStatus');
      if (status) {
        status.textContent = ok ? tr('云端存档与排行榜已同步 ✓') : tr(getSyncState().error || '同步失败');
        status.classList.toggle('is-error', !ok);
      }
      return;
    }

    if (target.closest('[data-reroll-avatar="dialog"]')) {
      pendingAvatarKey = generateRandomAvatarSeed();
      sfx('tick');
      const box = document.getElementById('dialogAvatarPreview');
      if (box) box.innerHTML = renderPixelAvatarSvg(pendingAvatarKey, null, { alt: '随机像素头像' });
      return;
    }

    const tabBtn = target.closest<HTMLElement>('[data-auth-tab]');
    if (tabBtn) {
      const next = tabBtn.dataset.authTab === 'register' ? 'register' : 'login';
      if (authTab !== next) {
        authTab = next;
        if (authTab === 'register') pendingAvatarKey = generateRandomAvatarSeed();
        sfx('tick');
        byId('dialogTitle').textContent = tr(authTab === 'register' ? '注册玩家账号' : '登录玩家账号');
        dialogBody.innerHTML = authDialogHtml();
        if (getLang() !== 'zh') trNode(dialogBody);
      }
      return;
    }

    const accActionBtn = target.closest<HTMLButtonElement>('[data-account-action]');
    const accAction = accActionBtn?.dataset.accountAction;
    if (accAction === 'open-inbox') {
      app.hooks.openInbox('pending');
      return;
    }

    if (accAction === 'open-archive') {
      app.hooks.showArchiveProfile();
      return;
    }

    if (accAction === 'reroll-avatar' && accActionBtn) {
      if (accActionBtn.disabled) return;
      accActionBtn.disabled = true;
      sfx('tick');
      const nextKey = generateRandomAvatarSeed();
      const res = await updatePlayerAvatar(nextKey);
      accActionBtn.disabled = false;
      renderAccountButton();
      if (res.ok) {
        const avatarBox = document.getElementById('cloudAccountAvatar');
        const prof = getAuthState().profile;
        if (avatarBox && prof) {
          avatarBox.innerHTML = renderPixelAvatarSvg(prof.avatarCardKey, prof.username, { alt: prof.displayName });
        }
        setAccountMsg('已随机更换新的像素头像 ✓', false);
        if (app.screen === 'leaderboard') app.hooks.renderLeaderboard();
      } else {
        sfx('softDeny');
        setAccountMsg(res.error, true);
      }
      return;
    }

    if (accAction === 'sync-now' && accActionBtn) {
      if (accActionBtn.disabled) return;
      accActionBtn.disabled = true;
      sfx('tick');
      setAccountMsg('正在同步云端存档与排行榜…', false);
      const ok = await pushCloudStateNow();
      accActionBtn.disabled = false;
      patchOpenAccountSyncWidgets();
      renderAccountButton();
      setAccountMsg(
        ok ? '已成功同步云端存档与排行榜 ✓' : getSyncState().error || '同步失败，请稍后重试',
        !ok,
      );
      if (app.screen === 'leaderboard') app.hooks.renderLeaderboard();
      return;
    }

    if (accAction === 'sign-out' && accActionBtn) {
      if (accActionBtn.disabled) return;
      accActionBtn.disabled = true;
      sfx('nav');
      guestMode = false;
      // Best-effort push before signing out, then isolate local workspace and return to Login gate
      try {
        await pushCloudStateNow();
      } catch {}
      stopRealtimeConnection();
      resetSyncSessionState();
      await signOutAccount();
      clearCardMetaCache();
      resetSaveData({ silent: true });
      resetLeaderboardState();
      writeLastUid(null);
      app.hooks.show('home');
      refreshGameUiAfterCloudLoad();
      app.hooks.refreshInboxState();
      getDialog().close();
      renderAccountButton();
      if (getCachedRuntimeConfig().features.auth) {
        showAuthGate('login');
      }
      return;
    }

    const conflictBtn = target.closest<HTMLButtonElement>('[data-conflict-choice]');
    if (conflictBtn && activeConflict) {
      const choice = conflictBtn.dataset.conflictChoice as 'cloud' | 'local' | 'merge';
      const allBtns = dialogBody.querySelectorAll<HTMLButtonElement>('[data-conflict-choice]');
      allBtns.forEach((b) => {
        b.disabled = true;
      });
      const msgEl = document.getElementById('cloudConflictMsg');
      if (msgEl) msgEl.textContent = tr('正在同步存档，请稍候…');
      sfx('tick');
      const current = activeConflict;
      activeConflict = null;
      await current.resolve(choice);
      getDialog().close();
      renderAccountButton();
      if (app.screen === 'leaderboard') app.hooks.renderLeaderboard();
    }
  });

  dialogBody.addEventListener('submit', async (event) => {
    const form = event.target as HTMLFormElement;

    if (form.id === 'cloudAuthForm') {
      event.preventDefault();
      const mode = form.dataset.authMode === 'register' ? 'register' : 'login';
      const fd = new FormData(form);
      const username = String(fd.get('username') ?? '');
      const password = String(fd.get('password') ?? '');
      const displayName = String(fd.get('displayName') ?? '');
      const confirmPassword = String(fd.get('confirmPassword') ?? '');
      const msgEl = document.getElementById('cloudAuthMsg');
      const submitBtn = document.getElementById('cloudAuthSubmit') as HTMLButtonElement | null;

      if (mode === 'register' && password !== confirmPassword) {
        sfx('softDeny');
        if (msgEl) {
          msgEl.className = 'cloud-msg is-error';
          msgEl.textContent = tr('两次输入的密码不一致');
        }
        form.querySelector<HTMLInputElement>('input[name="confirmPassword"]')?.focus();
        return;
      }

      if (submitBtn) submitBtn.disabled = true;
      if (msgEl) {
        msgEl.className = 'cloud-msg';
        msgEl.textContent = tr(mode === 'register' ? '正在创建账号…' : '正在登录…');
      }

      const res =
        mode === 'register'
          ? await registerWithUsername(username, password, displayName, pendingAvatarKey)
          : await signInWithUsername(username, password);

      if (!res.ok) {
        sfx('softDeny');
        if (submitBtn) submitBtn.disabled = false;
        if (msgEl) {
          msgEl.className = 'cloud-msg is-error';
          msgEl.textContent = tr(res.error);
        }
        return;
      }

      sfx('trophyUnlock', 1);
      getDialog().close();
      await completeSignInFlow();
      return;
    }

    if (form.id === 'cloudProfileForm') {
      event.preventDefault();
      const submitBtn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (submitBtn?.disabled) return;
      if (submitBtn) submitBtn.disabled = true;
      const fd = new FormData(form);
      const nextName = String(fd.get('displayName') ?? '');
      const nextBio = String(fd.get('bio') ?? '');
      const archivePublic = form.querySelector<HTMLInputElement>('input[name="archivePublic"]')?.checked ?? true;
      const acceptGifts = form.querySelector<HTMLInputElement>('input[name="acceptGifts"]')?.checked ?? true;
      const res = await updatePlayerProfileSettings({
        displayName: nextName,
        bio: nextBio,
        archivePublic,
        acceptGifts,
      });
      if (submitBtn) submitBtn.disabled = false;
      if (res.ok) {
        sfx('tick');
        renderAccountButton();
        const nameEl = document.getElementById('cloudAccountName');
        if (nameEl) nameEl.textContent = res.profile.displayName;
        const bioEl = document.getElementById('cloudAccountBio');
        if (bioEl) {
          bioEl.textContent = res.profile.bio ?? '';
          bioEl.hidden = !res.profile.bio;
        }
        setAccountMsg('个人资料与隐私设置已实时保存 ✓', false);
        if (app.screen === 'leaderboard') app.hooks.renderLeaderboard();
      } else {
        sfx('softDeny');
        setAccountMsg(res.error, true);
      }
      return;
    }

    if (form.id === 'cloudPasswordForm') {
      event.preventDefault();
      const submitBtn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (submitBtn?.disabled) return;
      const fd = new FormData(form);
      const currentPassword = String(fd.get('currentPassword') ?? '');
      const newPassword = String(fd.get('newPassword') ?? '');
      const confirmPassword = String(fd.get('confirmPassword') ?? '');

      if (newPassword !== confirmPassword) {
        sfx('softDeny');
        setAccountMsg('两次输入的新密码不一致', true);
        form.querySelector<HTMLInputElement>('input[name="confirmPassword"]')?.focus();
        return;
      }

      if (submitBtn) submitBtn.disabled = true;
      const res = await changePlayerPassword(currentPassword, newPassword);
      if (submitBtn) submitBtn.disabled = false;
      if (res.ok) {
        sfx('trophyUnlock', 1);
        form.reset();
        setAccountMsg('登录密码已更新 ✓', false);
      } else {
        sfx('softDeny');
        setAccountMsg(res.error, true);
      }
    }
  });

  dialogBody.addEventListener('input', (event) => {
    const target = event.target as HTMLElement;
    if (target.matches('#cloudProfileForm textarea[name="bio"]')) {
      const counter = document.getElementById('cloudBioCount');
      if (counter) counter.textContent = `（${(target as HTMLTextAreaElement).value.length}/120）`;
    }
  });

  document.addEventListener('langchange', () => {
    renderAccountButton();
    if (document.body.classList.contains('auth-gated')) renderAuthGate();
  });
}

/**
 * Bootstraps optional database features at startup:
 * - `standalone` (no DB): enters game directly with zero auth gate (`100bcards.com` mode)
 * - `sqlite` / `supabase`: restores session if valid; otherwise shows full-screen Login/Register gate
 */
export async function initCloudFeature(): Promise<void> {
  if (cloudInitialized) return;
  cloudInitialized = true;

  const cfg = await loadRuntimeConfig();
  if (cfg.mode === 'standalone' || !cfg.features.auth) {
    hideAuthGate();
    return;
  }

  const lbBtn = document.getElementById('leaderboardButton');
  if (lbBtn && cfg.features.leaderboard) lbBtn.hidden = false;
  renderDock();
  renderAccountButton();
  app.hooks.fitDock();

  setSyncConflictHandler(showSyncConflictDialog);
  setSyncReloadUiHandler(refreshGameUiAfterCloudLoad);
  setSyncBusyCheckHandler(() => app.opening || app.batchOpening || app.chestBusy);
  attachCloudSaveListener();

  subscribeAuth((state) => {
    renderAccountButton();
    if (state.ready && !state.user && !guestMode && cfg.features.auth) {
      stopRealtimeConnection();
      if (!document.body.classList.contains('auth-gated')) showAuthGate('login');
    } else if (state.user) {
      guestMode = false;
      hideAuthGate();
    }
    if (app.screen === 'leaderboard') app.hooks.renderLeaderboard();
  });
  subscribeSyncState(() => {
    renderAccountButton();
    patchOpenAccountSyncWidgets();
  });

  await initCloudClient(cfg);
  renderAccountButton();

  const auth = getAuthState();
  if (auth.user) {
    writeLastUid(auth.user.id);
    hideAuthGate();
    void reconcileOnSignIn().then(() => {
      renderAccountButton();
      startRealtimeConnection();
      app.hooks.refreshInboxState();
    });
  } else if (!guestMode) {
    showAuthGate('login');
  }
}
