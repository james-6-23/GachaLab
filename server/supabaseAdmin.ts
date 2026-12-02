import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { ServerConfig } from './config.js';
import { normalizeUsername } from '../src/core/username.js';

export interface VerifiedAdmin {
  id: string;
  username: string;
  displayName: string;
}

export function createSupabaseAdminClient(cfg: ServerConfig): SupabaseClient | null {
  if (cfg.mode !== 'full' || !cfg.supabaseUrl || !cfg.supabaseSecretKey) {
    return null;
  }
  return createClient(cfg.supabaseUrl, cfg.supabaseSecretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export function isAuthUserBanned(user: Pick<User, 'banned_until'> | null | undefined): boolean {
  const until = (user as { banned_until?: string | null } | null | undefined)?.banned_until;
  if (!until) return false;
  const ts = Date.parse(until);
  return Number.isFinite(ts) && ts > Date.now();
}

export function extractBearerToken(authorizationHeader: string | string[] | undefined): string | null {
  const raw = Array.isArray(authorizationHeader) ? authorizationHeader[0] : authorizationHeader;
  if (!raw) return null;
  const match = raw.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : null;
}

/**
 * Verifies an admin request using live GoTrue verification (`auth.getUser(token)`),
 * `app_metadata.role === 'admin'` (never user_metadata!), and non-banned status.
 */
export async function verifyAdminRequest(
  adminClient: SupabaseClient,
  cfg: ServerConfig,
  authorizationHeader: string | string[] | undefined,
): Promise<{ ok: true; admin: VerifiedAdmin } | { ok: false; status: number; error: string }> {
  const token = extractBearerToken(authorizationHeader);
  if (!token) {
    return { ok: false, status: 401, error: '未提供身份凭证，请先登录管理员账号' };
  }

  const { data: userData, error: userError } = await adminClient.auth.getUser(token);
  if (userError || !userData?.user) {
    return { ok: false, status: 401, error: '登录凭证无效或已过期，请重新登录' };
  }

  const user = userData.user;
  if (isAuthUserBanned(user)) {
    return { ok: false, status: 403, error: '该账号已被封禁' };
  }

  const { data: profile } = await adminClient
    .from('profiles')
    .select('username, display_name, is_banned')
    .eq('id', user.id)
    .maybeSingle();

  if (profile?.is_banned) {
    return { ok: false, status: 403, error: '该账号已被封禁' };
  }

  const username = normalizeUsername(
    profile?.username || (typeof user.email === 'string' ? user.email.split('@')[0] : ''),
  );
  const displayName = profile?.display_name || username || 'Admin';

  const currentRole = typeof user.app_metadata?.role === 'string' ? user.app_metadata.role : 'player';
  let isAdmin = currentRole === 'admin';

  // Bootstrap initial admin strictly from server-side config allowlist
  if (!isAdmin && username && cfg.bootstrapAdminUsernames.includes(username)) {
    const { error: promoteError } = await adminClient.auth.admin.updateUserById(user.id, {
      app_metadata: { ...(user.app_metadata ?? {}), role: 'admin' },
    });
    if (!promoteError) {
      isAdmin = true;
    }
  }

  if (!isAdmin) {
    return { ok: false, status: 403, error: '当前账号无管理员权限' };
  }

  return {
    ok: true,
    admin: {
      id: user.id,
      username,
      displayName,
    },
  };
}

export async function writeAuditLog(
  adminClient: SupabaseClient,
  admin: VerifiedAdmin,
  action: string,
  target: { id?: string | null; username?: string | null },
  detail: Record<string, unknown> = {},
): Promise<void> {
  try {
    await adminClient.from('admin_audit_logs').insert({
      admin_user_id: admin.id,
      admin_username: admin.username,
      action,
      target_user_id: target.id ?? null,
      target_username: target.username ?? null,
      detail,
    });
  } catch (err) {
    console.warn('[gachalab] Failed to write admin audit log:', (err as Error).message);
  }
}
