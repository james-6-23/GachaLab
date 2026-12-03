import type { SupabaseClient } from '@supabase/supabase-js';
import {
  usernameToSyntheticEmail,
  validateDisplayName,
  validatePassword,
  validateUsername,
} from '@/core/username';
import { generateRandomAvatarSeed, normalizeAvatarKey } from '@/core/pixelAvatar';
import { getCachedRuntimeConfig, type PublicRuntimeConfig } from '@/cloud/runtimeConfig';

export const LOCAL_TOKEN_STORAGE_KEY = 'gachalab-local-token';

export interface AuthUserRef {
  id: string;
  email?: string | null;
}

export interface PlayerProfile {
  id: string;
  username: string;
  displayName: string;
  avatarCardKey: string | null;
  bio: string;
  archivePublic: boolean;
  acceptGifts: boolean;
  isBanned: boolean;
  leaderboardHidden: boolean;
  createdAt?: string | null;
}

export interface AuthState {
  ready: boolean;
  user: AuthUserRef | null;
  profile: PlayerProfile | null;
  isAdmin: boolean;
  networkError: string | null;
}

let supabaseClient: SupabaseClient | null = null;
let initializedForUrl: string | null = null;

const authState: AuthState = {
  ready: false,
  user: null,
  profile: null,
  isAdmin: false,
  networkError: null,
};

const authListeners = new Set<(state: AuthState) => void>();

function notifyAuth(): void {
  const snapshot: AuthState = { ...authState };
  for (const fn of authListeners) {
    try {
      fn(snapshot);
    } catch {}
  }
}

export function getAuthState(): AuthState {
  return { ...authState };
}

export function subscribeAuth(listener: (state: AuthState) => void): () => void {
  authListeners.add(listener);
  return () => authListeners.delete(listener);
}

export function getSupabaseClient(): SupabaseClient | null {
  return supabaseClient;
}

function readLocalToken(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(LOCAL_TOKEN_STORAGE_KEY) : null;
  } catch {
    return null;
  }
}

function writeLocalToken(token: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (token) localStorage.setItem(LOCAL_TOKEN_STORAGE_KEY, token);
    else localStorage.removeItem(LOCAL_TOKEN_STORAGE_KEY);
  } catch {}
}

function applySqliteUserPayload(raw: any): void {
  if (!raw || typeof raw !== 'object' || !raw.id) {
    authState.user = null;
    authState.profile = null;
    authState.isAdmin = false;
    notifyAuth();
    return;
  }
  authState.user = { id: String(raw.id), email: null };
  authState.profile = {
    id: String(raw.id),
    username: String(raw.username ?? ''),
    displayName: String(raw.displayName ?? raw.username ?? '玩家'),
    avatarCardKey: (raw.avatarCardKey as string | null) ?? null,
    bio: typeof raw.bio === 'string' ? raw.bio : '',
    archivePublic: raw.archivePublic === undefined ? true : Boolean(raw.archivePublic),
    acceptGifts: raw.acceptGifts === undefined ? true : Boolean(raw.acceptGifts),
    isBanned: Boolean(raw.isBanned),
    leaderboardHidden: Boolean(raw.leaderboardHidden),
    createdAt: (raw.createdAt as string | null) ?? null,
  };
  authState.isAdmin = raw.role === 'admin';
  notifyAuth();
}

export function applyRemoteProfileUpdate(raw: any): void {
  if (!raw || typeof raw !== 'object' || !authState.user || raw.id !== authState.user.id) return;
  applySqliteUserPayload(raw);
}

export async function refreshProfile(userId?: string): Promise<PlayerProfile | null> {
  const cfg = getCachedRuntimeConfig();

  if (cfg.backend === 'sqlite') {
    const token = readLocalToken();
    if (!token) {
      authState.networkError = null;
      applySqliteUserPayload(null);
      return null;
    }
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 5000) : null;
    try {
      const res = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
        signal: ctrl?.signal,
      });
      authState.networkError = null;
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) writeLocalToken(null);
        applySqliteUserPayload(null);
        return null;
      }
      const payload = await res.json();
      applySqliteUserPayload(payload.user);
      return authState.profile;
    } catch {
      authState.networkError = '无法连接云端服务器，请检查网络后重试';
      notifyAuth();
      return authState.profile;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const sb = supabaseClient;
  const uid = userId ?? authState.user?.id;
  if (!sb || !uid) {
    authState.profile = null;
    notifyAuth();
    return null;
  }

  const { data, error } = await sb
    .from('profiles')
    .select('id, username, display_name, avatar_card_key, bio, archive_public, accept_gifts, is_banned, leaderboard_hidden, created_at')
    .eq('id', uid)
    .maybeSingle();

  if (error || !data) {
    const fallbackUsername = (authState.user?.email ? authState.user.email.split('@')[0] : '') || 'player';
    authState.profile = {
      id: uid,
      username: fallbackUsername,
      displayName: fallbackUsername,
      avatarCardKey: null,
      bio: '',
      archivePublic: true,
      acceptGifts: true,
      isBanned: false,
      leaderboardHidden: false,
      createdAt: null,
    };
  } else {
    authState.profile = {
      id: data.id as string,
      username: data.username as string,
      displayName: data.display_name as string,
      avatarCardKey: (data.avatar_card_key as string | null) ?? null,
      bio: typeof (data as any).bio === 'string' ? ((data as any).bio as string) : '',
      archivePublic: (data as any).archive_public === undefined ? true : Boolean((data as any).archive_public),
      acceptGifts: (data as any).accept_gifts === undefined ? true : Boolean((data as any).accept_gifts),
      isBanned: Boolean(data.is_banned),
      leaderboardHidden: Boolean(data.leaderboard_hidden),
      createdAt: ((data as any).created_at as string | null) ?? null,
    };
  }
  notifyAuth();
  return authState.profile;
}

/**
 * Initializes whichever backend is configured:
 * - `none` (standalone): no-op, zero SDK loaded
 * - `sqlite`: restores local JWT session via `/api/auth/me`, zero Supabase SDK loaded
 * - `supabase`: lazily imports `@supabase/supabase-js` and attaches auth listener
 */
export async function initCloudClient(cfg: PublicRuntimeConfig): Promise<void> {
  if (cfg.mode === 'standalone' || cfg.backend === 'none') {
    authState.ready = true;
    notifyAuth();
    return;
  }

  if (cfg.backend === 'sqlite') {
    await refreshProfile();
    authState.ready = true;
    notifyAuth();
    return;
  }

  if (!cfg.supabase) {
    authState.ready = true;
    notifyAuth();
    return;
  }

  if (supabaseClient && initializedForUrl === cfg.supabase.url) {
    return;
  }

  const { createClient } = await import('@supabase/supabase-js');
  supabaseClient = createClient(cfg.supabase.url, cfg.supabase.publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storageKey: 'gachalab-auth-session',
    },
  });
  initializedForUrl = cfg.supabase.url;

  const { data: sessionData } = await supabaseClient.auth.getSession();
  const sUser = sessionData.session?.user ?? null;
  authState.user = sUser ? { id: sUser.id, email: sUser.email } : null;
  authState.isAdmin = sUser?.app_metadata?.role === 'admin';
  authState.ready = true;
  if (sUser) {
    await refreshProfile(sUser.id);
  } else {
    notifyAuth();
  }

  supabaseClient.auth.onAuthStateChange((_event, session) => {
    const prevUid = authState.user?.id ?? null;
    const nextUser = session?.user ?? null;
    authState.user = nextUser ? { id: nextUser.id, email: nextUser.email } : null;
    authState.isAdmin = nextUser?.app_metadata?.role === 'admin';
    if (!nextUser) {
      authState.profile = null;
      notifyAuth();
    } else if (nextUser.id !== prevUid || !authState.profile) {
      void refreshProfile(nextUser.id);
    } else {
      notifyAuth();
    }
  });
}

export async function getAccessToken(): Promise<string | null> {
  const cfg = getCachedRuntimeConfig();
  if (cfg.backend === 'sqlite') return readLocalToken();
  if (!supabaseClient) return null;
  const { data } = await supabaseClient.auth.getSession();
  return data.session?.access_token ?? null;
}

export async function signInWithUsername(
  usernameInput: string,
  passwordInput: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const cfg = getCachedRuntimeConfig();
  if (cfg.backend === 'none') return { ok: false, error: '当前处于单机模式，未连接数据库' };

  const uCheck = validateUsername(usernameInput);
  if (!uCheck.ok) return { ok: false, error: uCheck.error };
  const pCheck = validatePassword(passwordInput);
  if (!pCheck.ok) return { ok: false, error: pCheck.error };

  if (cfg.backend === 'sqlite') {
    let res: Response;
    try {
      res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: uCheck.username, password: pCheck.password }),
      });
    } catch {
      return { ok: false, error: '无法连接服务器，请检查网络后重试' };
    }
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || !payload.token) {
      return { ok: false, error: typeof payload.error === 'string' ? payload.error : '登录失败' };
    }
    writeLocalToken(payload.token);
    applySqliteUserPayload(payload.user);
    return { ok: true };
  }

  const sb = supabaseClient;
  if (!sb) return { ok: false, error: '云端客户端尚未就绪' };
  const email = usernameToSyntheticEmail(uCheck.username, cfg.authEmailDomain);
  const { data, error } = await sb.auth.signInWithPassword({
    email,
    password: pCheck.password,
  });

  if (error || !data.user) {
    const msg = error?.message ?? '';
    if (/banned/i.test(msg)) return { ok: false, error: '该账号已被管理员封禁' };
    if (/invalid login credentials/i.test(msg)) return { ok: false, error: '用户名或密码错误' };
    return { ok: false, error: msg || '登录失败，请稍后重试' };
  }

  authState.user = { id: data.user.id, email: data.user.email };
  authState.isAdmin = data.user.app_metadata?.role === 'admin';
  const profile = await refreshProfile(data.user.id);
  if (profile?.isBanned) {
    await sb.auth.signOut();
    return { ok: false, error: '该账号已被管理员封禁' };
  }
  return { ok: true };
}

export async function registerWithUsername(
  usernameInput: string,
  passwordInput: string,
  displayNameInput = '',
  avatarCardKeyInput?: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const cfg = getCachedRuntimeConfig();
  if (cfg.backend === 'none') return { ok: false, error: '当前处于单机模式，未连接数据库' };

  const uCheck = validateUsername(usernameInput);
  if (!uCheck.ok) return { ok: false, error: uCheck.error };
  const pCheck = validatePassword(passwordInput);
  if (!pCheck.ok) return { ok: false, error: pCheck.error };
  const dCheck = validateDisplayName(displayNameInput, uCheck.username);
  if (!dCheck.ok) return { ok: false, error: dCheck.error };
  const avatarCardKey = normalizeAvatarKey(avatarCardKeyInput) ?? generateRandomAvatarSeed();

  if (cfg.backend === 'sqlite') {
    let res: Response;
    try {
      res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: uCheck.username,
          password: pCheck.password,
          displayName: dCheck.displayName,
          avatarCardKey,
        }),
      });
    } catch {
      return { ok: false, error: '无法连接服务器，请检查网络后重试' };
    }
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || !payload.token) {
      return { ok: false, error: typeof payload.error === 'string' ? payload.error : '注册失败' };
    }
    writeLocalToken(payload.token);
    applySqliteUserPayload(payload.user);
    return { ok: true };
  }

  const sb = supabaseClient;
  if (!sb) return { ok: false, error: '云端客户端尚未就绪' };

  if (cfg.features.serverRegister) {
    let res: Response;
    try {
      res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: uCheck.username,
          password: pCheck.password,
          displayName: dCheck.displayName,
          avatarCardKey,
        }),
      });
    } catch {
      return { ok: false, error: '无法连接服务器，请检查网络后重试' };
    }

    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: typeof payload.error === 'string' ? payload.error : '注册失败' };
    }
    return signInWithUsername(uCheck.username, pCheck.password);
  }

  const email = usernameToSyntheticEmail(uCheck.username, cfg.authEmailDomain);
  const { data, error } = await sb.auth.signUp({
    email,
    password: pCheck.password,
    options: {
      data: {
        username: uCheck.username,
        display_name: dCheck.displayName,
      },
    },
  });

  if (error) {
    if (/already registered/i.test(error.message)) {
      return { ok: false, error: '该用户名已被注册' };
    }
    return { ok: false, error: `注册失败：${error.message}` };
  }
  if (!data.session || !data.user) {
    return { ok: false, error: '注册已提交，但服务端需关闭邮箱验证或配置 Secret Key 才能免验证登录' };
  }

  authState.user = { id: data.user.id, email: data.user.email };
  authState.isAdmin = data.user.app_metadata?.role === 'admin';
  await sb.from('profiles').update({ avatar_card_key: avatarCardKey }).eq('id', data.user.id);
  await refreshProfile(data.user.id);
  return { ok: true };
}

export async function signOutAccount(): Promise<void> {
  const cfg = getCachedRuntimeConfig();
  if (cfg.backend === 'sqlite') {
    writeLocalToken(null);
    fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    applySqliteUserPayload(null);
    return;
  }
  if (!supabaseClient) return;
  try {
    await supabaseClient.auth.signOut();
  } finally {
    authState.user = null;
    authState.profile = null;
    authState.isAdmin = false;
    notifyAuth();
  }
}

export async function updatePlayerProfileSettings(patch: {
  displayName?: string;
  bio?: string;
  archivePublic?: boolean;
  acceptGifts?: boolean;
}): Promise<{ ok: true; profile: PlayerProfile } | { ok: false; error: string }> {
  const cfg = getCachedRuntimeConfig();
  const uid = authState.user?.id;
  if (!uid) return { ok: false, error: '请先登录' };

  const cleanBody: Record<string, unknown> = {};
  const sbPatch: Record<string, unknown> = {};

  if (patch.displayName !== undefined) {
    const dCheck = validateDisplayName(patch.displayName);
    if (!dCheck.ok) return { ok: false, error: dCheck.error };
    cleanBody.displayName = dCheck.displayName;
    sbPatch.display_name = dCheck.displayName;
  }
  if (patch.bio !== undefined) {
    const cleanBio = patch.bio.trim().slice(0, 120);
    cleanBody.bio = cleanBio;
    sbPatch.bio = cleanBio;
  }
  if (typeof patch.archivePublic === 'boolean') {
    cleanBody.archivePublic = patch.archivePublic;
    sbPatch.archive_public = patch.archivePublic;
  }
  if (typeof patch.acceptGifts === 'boolean') {
    cleanBody.acceptGifts = patch.acceptGifts;
    sbPatch.accept_gifts = patch.acceptGifts;
  }

  if (cfg.backend === 'sqlite') {
    const token = readLocalToken();
    if (!token) return { ok: false, error: '请先登录' };
    try {
      const res = await fetch('/api/auth/profile', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(cleanBody),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: payload.error || '保存资料失败' };
      applySqliteUserPayload(payload.user);
      return { ok: true, profile: authState.profile! };
    } catch {
      return { ok: false, error: '网络连接失败，请稍后重试' };
    }
  }

  const sb = supabaseClient;
  if (!sb) return { ok: false, error: '未连接数据库' };

  const { error } = await sb.from('profiles').update(sbPatch).eq('id', uid);
  if (error) return { ok: false, error: `保存资料失败：${error.message}` };
  if (authState.profile) {
    authState.profile = {
      ...authState.profile,
      displayName: (cleanBody.displayName as string | undefined) ?? authState.profile.displayName,
      bio: (cleanBody.bio as string | undefined) ?? authState.profile.bio,
      archivePublic: (cleanBody.archivePublic as boolean | undefined) ?? authState.profile.archivePublic,
      acceptGifts: (cleanBody.acceptGifts as boolean | undefined) ?? authState.profile.acceptGifts,
    };
    notifyAuth();
  }
  return { ok: true, profile: authState.profile! };
}

export async function updatePlayerDisplayName(
  nextName: string,
): Promise<{ ok: true; displayName: string } | { ok: false; error: string }> {
  const cfg = getCachedRuntimeConfig();
  const uid = authState.user?.id;
  if (!uid) return { ok: false, error: '请先登录' };

  const dCheck = validateDisplayName(nextName);
  if (!dCheck.ok) return { ok: false, error: dCheck.error };

  if (cfg.backend === 'sqlite') {
    const token = readLocalToken();
    if (!token) return { ok: false, error: '请先登录' };
    try {
      const res = await fetch('/api/auth/profile', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ displayName: dCheck.displayName }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: payload.error || '保存昵称失败' };
      applySqliteUserPayload(payload.user);
      return { ok: true, displayName: dCheck.displayName };
    } catch {
      return { ok: false, error: '网络连接失败，请稍后重试' };
    }
  }

  const sb = supabaseClient;
  if (!sb) return { ok: false, error: '未连接数据库' };

  const { error } = await sb
    .from('profiles')
    .update({ display_name: dCheck.displayName })
    .eq('id', uid);

  if (error) return { ok: false, error: `保存昵称失败：${error.message}` };
  if (authState.profile) {
    authState.profile = { ...authState.profile, displayName: dCheck.displayName };
    notifyAuth();
  }
  return { ok: true, displayName: dCheck.displayName };
}

export async function updatePlayerAvatar(
  avatarKeyInput?: string | null,
): Promise<{ ok: true; avatarCardKey: string } | { ok: false; error: string }> {
  const cfg = getCachedRuntimeConfig();
  const uid = authState.user?.id;
  if (!uid) return { ok: false, error: '请先登录' };

  const nextAvatar = normalizeAvatarKey(avatarKeyInput) ?? generateRandomAvatarSeed();

  if (cfg.backend === 'sqlite') {
    const token = readLocalToken();
    if (!token) return { ok: false, error: '请先登录' };
    try {
      const res = await fetch('/api/auth/profile', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ avatarCardKey: nextAvatar }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: payload.error || '更新头像失败' };
      applySqliteUserPayload(payload.user);
      return { ok: true, avatarCardKey: nextAvatar };
    } catch {
      return { ok: false, error: '网络连接失败，请稍后重试' };
    }
  }

  const sb = supabaseClient;
  if (!sb) return { ok: false, error: '未连接数据库' };

  const { error } = await sb
    .from('profiles')
    .update({ avatar_card_key: nextAvatar })
    .eq('id', uid);

  if (error) return { ok: false, error: `更新头像失败：${error.message}` };
  if (authState.profile) {
    authState.profile = { ...authState.profile, avatarCardKey: nextAvatar };
    notifyAuth();
  }
  return { ok: true, avatarCardKey: nextAvatar };
}

export async function changePlayerPassword(
  currentPassword: string,
  newPassword: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const cfg = getCachedRuntimeConfig();
  const user = authState.user;
  const profile = authState.profile;
  if (!user || !profile) return { ok: false, error: '请先登录' };

  const currCheck = validatePassword(currentPassword);
  if (!currCheck.ok) return { ok: false, error: '请输入当前密码' };
  const nextCheck = validatePassword(newPassword);
  if (!nextCheck.ok) return { ok: false, error: nextCheck.error };

  if (cfg.backend === 'sqlite') {
    const token = readLocalToken();
    if (!token) return { ok: false, error: '请先登录' };
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          currentPassword: currCheck.password,
          newPassword: nextCheck.password,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: payload.error || '修改密码失败' };
      if (typeof payload.token === 'string') writeLocalToken(payload.token);
      return { ok: true };
    } catch {
      return { ok: false, error: '网络连接失败，请稍后重试' };
    }
  }

  const sb = supabaseClient;
  if (!sb) return { ok: false, error: '未连接数据库' };

  const email = user.email || usernameToSyntheticEmail(profile.username, cfg.authEmailDomain);
  const { error: verifyErr } = await sb.auth.signInWithPassword({
    email,
    password: currCheck.password,
  });
  if (verifyErr) {
    return { ok: false, error: '当前密码验证失败' };
  }

  const { error: updateErr } = await sb.auth.updateUser({ password: nextCheck.password });
  if (updateErr) {
    return { ok: false, error: `修改密码失败：${updateErr.message}` };
  }
  return { ok: true };
}
