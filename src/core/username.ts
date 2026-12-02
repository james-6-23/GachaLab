export const DEFAULT_AUTH_EMAIL_DOMAIN = 'users.gachalab.app';

export const USERNAME_REGEX = /^[a-z0-9_-]{3,24}$/;

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateUsername(raw: string): { ok: true; username: string } | { ok: false; error: string } {
  const username = normalizeUsername(raw);
  if (!username) return { ok: false, error: '请输入用户名' };
  if (username.length < 3 || username.length > 24) {
    return { ok: false, error: '用户名长度需为 3–24 位' };
  }
  if (!USERNAME_REGEX.test(username)) {
    return { ok: false, error: '用户名仅支持英文字母、数字、下划线和连字符' };
  }
  return { ok: true, username };
}

export function validateDisplayName(
  raw: string,
  fallbackUsername?: string,
): { ok: true; displayName: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    if (fallbackUsername) return { ok: true, displayName: fallbackUsername };
    return { ok: false, error: '请输入玩家昵称' };
  }
  if ([...trimmed].length > 24 || trimmed.length > 48) {
    return { ok: false, error: '昵称长度不能超过 24 个字符' };
  }
  return { ok: true, displayName: trimmed };
}

export function validatePassword(raw: string): { ok: true; password: string } | { ok: false; error: string } {
  if (!raw || raw.length < 6) {
    return { ok: false, error: '密码长度至少需要 6 位' };
  }
  if (raw.length > 128) {
    return { ok: false, error: '密码长度不能超过 128 位' };
  }
  return { ok: true, password: raw };
}

export function sanitizeEmailDomain(raw?: string | null): string {
  const cleaned = (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9.-]/g, '');
  if (!cleaned || !cleaned.includes('.') || cleaned.startsWith('.') || cleaned.endsWith('.')) {
    return DEFAULT_AUTH_EMAIL_DOMAIN;
  }
  // Avoid RFC 2606 / GoTrue rejected TLDs
  if (/\.(local|invalid|example|localhost|test)$/.test(cleaned)) {
    return DEFAULT_AUTH_EMAIL_DOMAIN;
  }
  return cleaned;
}

export function usernameToSyntheticEmail(username: string, domain?: string | null): string {
  const norm = normalizeUsername(username);
  return `${norm}@${sanitizeEmailDomain(domain)}`;
}
