import crypto from 'node:crypto';
import type { LeaderboardBoardId } from '../../src/core/leaderboardFormula.js';
import { validateDisplayName, validatePassword, validateUsername } from '../../src/core/username.js';

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TEMP_PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
const VALID_BOARDS = new Set<LeaderboardBoardId>(['composite', 'cards', 'famous', 'topCard', 'luck']);

export function generateTempPassword(length = 12): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += TEMP_PASSWORD_ALPHABET[bytes[i] % TEMP_PASSWORD_ALPHABET.length];
  }
  return out;
}

export function sanitizeSearchLike(raw: string): string {
  return raw.trim().replace(/[,()'"*%_\\]/g, '').slice(0, 40);
}

export function sanitizePlayerQuery(raw: string): string {
  return raw.trim().replace(/^@+/, '').replace(/[,()'"*%\\]/g, '').slice(0, 40);
}

export function parseBoardParam(raw: string | null): LeaderboardBoardId {
  const candidate = (raw ?? 'composite') as LeaderboardBoardId;
  return VALID_BOARDS.has(candidate) ? candidate : 'composite';
}

/** Integer query param; missing, unparsable or 0 all give `fallback`. */
export function intParam(url: URL, name: string, fallback: number): number {
  return Number.parseInt(url.searchParams.get(name) ?? String(fallback), 10) || fallback;
}

/** `page` (≥1) and `pageSize` (clamped to 5..maxPageSize) query params. */
export function pageParams(url: URL, defaultPageSize: number, maxPageSize: number): { page: number; pageSize: number } {
  const page = Math.max(1, intParam(url, 'page', 1));
  const pageSize = Math.min(maxPageSize, Math.max(5, intParam(url, 'pageSize', defaultPageSize)));
  return { page, pageSize };
}

type Checked<T> = ({ ok: true } & T) | { ok: false; error: string };

/** Username + password from a login/register body. */
export function checkCredentials(body: Record<string, unknown>): Checked<{ username: string; password: string }> {
  const u = validateUsername(String(body.username ?? ''));
  if (!u.ok) return u;
  const p = validatePassword(String(body.password ?? ''));
  if (!p.ok) return p;
  return { ok: true, username: u.username, password: p.password };
}

/** Credentials plus display name (defaulting from the username) from a register body. */
export function checkRegistration(
  body: Record<string, unknown>,
): Checked<{ username: string; password: string; displayName: string }> {
  const creds = checkCredentials(body);
  if (!creds.ok) return creds;
  const d = validateDisplayName(String(body.displayName ?? ''), creds.username);
  if (!d.ok) return d;
  return { ...creds, displayName: d.displayName };
}
