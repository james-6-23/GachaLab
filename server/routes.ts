import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import type { LeaderboardBoardId } from '../src/core/leaderboardFormula.js';
import { generateRandomAvatarSeed, normalizeAvatarKey } from '../src/core/pixelAvatar.js';
import {
  usernameToSyntheticEmail,
  validateDisplayName,
  validatePassword,
  validateUsername,
} from '../src/core/username.js';
import { toPublicConfig, type ServerConfig, type TrustProxyOption } from './config.js';
import { SlidingWindowRateLimiter } from './rateLimit.js';
import { RealtimeHub } from './realtimeHub.js';
import { SqliteStore } from './sqliteDb.js';
import { TrafficTracker, utcDayKey } from './trafficTracker.js';
import {
  createSupabaseAdminClient,
  extractBearerToken,
  isAuthUserBanned,
  verifyAdminRequest,
  writeAuditLog,
} from './supabaseAdmin.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_JSON_BODY_BYTES = 64 * 1024;
const MAX_SAVE_BODY_BYTES = 2.5 * 1024 * 1024;
const TEMP_PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';

const VALID_BOARDS = new Set<LeaderboardBoardId>(['composite', 'cards', 'famous', 'topCard', 'luck']);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.webmanifest']);
const MIN_COMPRESS_BYTES = 1024;
const MAX_COMPRESSED_CACHE_ENTRIES = 48;
const compressedAssetCache = new Map<string, Buffer>();

function pickEncoding(req: IncomingMessage | undefined): 'br' | 'gzip' | null {
  const raw = req?.headers['accept-encoding'];
  if (typeof raw !== 'string') return null;
  if (/\bbr\b/i.test(raw)) return 'br';
  if (/\bgzip\b/i.test(raw)) return 'gzip';
  return null;
}

function compressBuffer(input: Buffer, encoding: 'br' | 'gzip'): Buffer {
  if (encoding === 'br') {
    return zlib.brotliCompressSync(input, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
    });
  }
  return zlib.gzipSync(input, { level: 6 });
}

function isTrustedProxyAddress(rawAddr: string | undefined): boolean {
  if (!rawAddr) return false;
  const addr = rawAddr.startsWith('::ffff:') ? rawAddr.slice(7) : rawAddr;
  if (addr === '127.0.0.1' || addr === '::1') return true;
  if (addr.startsWith('10.') || addr.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(addr)) return true;
  if (addr.startsWith('fc') || addr.startsWith('fd') || addr.startsWith('fe80:')) return true;
  return false;
}

function generateTempPassword(length = 12): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += TEMP_PASSWORD_ALPHABET[bytes[i] % TEMP_PASSWORD_ALPHABET.length];
  }
  return out;
}

function getClientIp(req: IncomingMessage, trustProxy: TrustProxyOption = 'auto'): string {
  const remote = req.socket.remoteAddress ?? 'unknown';
  const allowForwarded =
    trustProxy === 'true' || (trustProxy === 'auto' && isTrustedProxyAddress(req.socket.remoteAddress));
  if (allowForwarded) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      const first = forwarded.split(',')[0].trim();
      if (first) return first;
    }
  }
  return remote;
}

function buildCspHeader(supabaseOrigin?: string | null): string {
  const connectSources = ["'self'"];
  if (supabaseOrigin) {
    connectSources.push(supabaseOrigin);
    connectSources.push(supabaseOrigin.replace(/^http/, 'ws'));
  }
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connectSources.join(' ')}`,
    "media-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

function applySecurityHeaders(res: ServerResponse, supabaseOrigin?: string | null): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', buildCspHeader(supabaseOrigin));
}

function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string>,
): void {
  const raw = Buffer.from(JSON.stringify(payload), 'utf8');
  applySecurityHeaders(res);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  }
  const encoding = raw.length >= MIN_COMPRESS_BYTES ? pickEncoding(res.req) : null;
  if (encoding) {
    const compressed = compressBuffer(raw, encoding);
    res.setHeader('Content-Encoding', encoding);
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Length', String(compressed.length));
    res.end(compressed);
    return;
  }
  res.setHeader('Content-Length', String(raw.length));
  res.end(raw);
}

async function readJsonBody(
  req: IncomingMessage,
  maxBytes = MAX_JSON_BODY_BYTES,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const fail = (status: number, error: string) => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, status, error });
    };

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        fail(413, '请求体过大');
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (total === 0) {
        resolve({ ok: true, data: {} });
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          resolve({ ok: false, status: 400, error: '请求体必须为 JSON 对象' });
          return;
        }
        resolve({ ok: true, data: parsed as Record<string, unknown> });
      } catch {
        resolve({ ok: false, status: 400, error: '无效的 JSON 格式' });
      }
    });

    req.on('error', () => fail(400, '读取请求失败'));
  });
}

function sanitizeSearchLike(raw: string): string {
  return raw.trim().replace(/[,()'"*%_\\]/g, '').slice(0, 40);
}

function sanitizePlayerQuery(raw: string): string {
  return raw.trim().replace(/^@+/, '').replace(/[,()'"*%\\]/g, '').slice(0, 40);
}

function parseBoardParam(raw: string | null): LeaderboardBoardId {
  const candidate = (raw ?? 'composite') as LeaderboardBoardId;
  return VALID_BOARDS.has(candidate) ? candidate : 'composite';
}

const CARD_KEY_REGEX = /^\d+:\d+$/;

function extractSafeCollectionFromSave(rawSaveData: unknown): {
  keys: string[];
  cardWishes: Record<string, number>;
  nameOverrides: Record<string, string>;
  favorites: string[];
  gifted: string[];
} {
  const empty = { keys: [], cardWishes: {}, nameOverrides: {}, favorites: [], gifted: [] };
  if (!rawSaveData || typeof rawSaveData !== 'object') return empty;
  const obj = rawSaveData as Record<string, unknown>;
  const keys = Array.isArray(obj.keys)
    ? [...new Set(obj.keys.filter((k): k is string => typeof k === 'string' && CARD_KEY_REGEX.test(k)))]
    : [];
  const present = new Set(keys);
  const favorites = Array.isArray(obj.favorites)
    ? [...new Set(obj.favorites.filter((k): k is string => typeof k === 'string' && present.has(k)))]
    : [];
  const gifted = Array.isArray(obj.gifted)
    ? [...new Set(obj.gifted.filter((k): k is string => typeof k === 'string' && present.has(k)))]
    : [];
  const cardWishes: Record<string, number> = {};
  if (obj.cardWishes && typeof obj.cardWishes === 'object') {
    for (const [k, v] of Object.entries(obj.cardWishes as Record<string, unknown>)) {
      if (present.has(k) && Number.isInteger(v) && (v as number) > 0 && (v as number) < 1000) {
        cardWishes[k] = v as number;
      }
    }
  }
  const nameOverrides: Record<string, string> = {};
  if (obj.nameOverrides && typeof obj.nameOverrides === 'object') {
    for (const [k, v] of Object.entries(obj.nameOverrides as Record<string, unknown>)) {
      if (present.has(k) && typeof v === 'string' && v.trim()) {
        nameOverrides[k] = v.trim().slice(0, 24);
      }
    }
  }
  return { keys, cardWishes, nameOverrides, favorites, gifted };
}

function formatSupabaseAdminUserSummary(
  profile: Record<string, any>,
  entry: Record<string, any> | undefined,
  authUser: User | null | undefined,
) {
  const role = typeof authUser?.app_metadata?.role === 'string' ? authUser.app_metadata.role : 'player';
  const authBanned = isAuthUserBanned(authUser);
  const lastSignInAt = authUser?.last_sign_in_at ?? null;
  const recentMs = 5 * 60_000;
  const activeTs = Math.max(
    lastSignInAt ? Date.parse(lastSignInAt) || 0 : 0,
    entry?.updated_at ? Date.parse(String(entry.updated_at)) || 0 : 0,
  );
  const isRecentlyActive = activeTs > 0 && Date.now() - activeTs <= recentMs;
  return {
    id: profile.id as string,
    username: profile.username as string,
    displayName: profile.display_name as string,
    avatarCardKey: (profile.avatar_card_key as string | null) ?? null,
    bio: typeof profile.bio === 'string' ? profile.bio : '',
    archivePublic: profile.archive_public === undefined ? true : Boolean(profile.archive_public),
    acceptGifts: profile.accept_gifts === undefined ? true : Boolean(profile.accept_gifts),
    isBanned: Boolean(profile.is_banned) || authBanned,
    leaderboardHidden: Boolean(profile.leaderboard_hidden),
    role,
    createdAt: (profile.created_at as string) ?? authUser?.created_at ?? null,
    updatedAt: (profile.updated_at as string) ?? null,
    lastSignInAt,
    isOnline: isRecentlyActive,
    sseConnected: false,
    onlineConnections: 0,
    lastActiveAt: activeTs > 0 ? new Date(activeTs).toISOString() : lastSignInAt,
    device: null as string | null,
    ipMasked: null as string | null,
    stats: entry
      ? {
          level: Number(entry.level ?? 1),
          totalCards: Number(entry.total_cards ?? 0),
          historicalUnique: Number(entry.historical_unique ?? 0),
          draws: Number(entry.draws ?? 0),
          chronicles: Number(entry.chronicles ?? 0),
          urCount: Number(entry.ur_count ?? 0),
          ssrCount: Number(entry.ssr_count ?? 0),
          srCount: Number(entry.sr_count ?? 0),
          litRegions: Number(entry.lit_regions ?? 0),
          nationsCount: Number(entry.nations_count ?? 0),
          timeSpanYears: Number(entry.time_span_years ?? 0),
          topCardScore: Number(entry.top_card_score ?? 0),
          topCardTier: Number(entry.top_card_tier ?? 0),
          topCardKey: (entry.top_card_key as string | null) ?? null,
          topCardName: (entry.top_card_name as string | null) ?? null,
          luckRateBp: Number(entry.luck_rate_bp ?? 0),
          luckTitle: String(entry.luck_title ?? '初入史册'),
          compositeScore: Number(entry.composite_score ?? 0),
          updatedAt: (entry.updated_at as string) ?? null,
        }
      : null,
  };
}

async function statIfExists(filePath: string): Promise<fs.Stats | null> {
  try {
    return await fs.promises.stat(filePath);
  } catch {
    return null;
  }
}

function sendPlainError(
  res: ServerResponse,
  status: number,
  message: string,
  supabaseOrigin?: string | null,
): void {
  applySecurityHeaders(res, supabaseOrigin);
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(message);
}

async function serveStaticFile(
  req: IncomingMessage,
  res: ServerResponse,
  staticDir: string,
  pathname: string,
  supabaseOrigin?: string | null,
): Promise<void> {
  const root = path.resolve(staticDir);
  const rootStat = await statIfExists(root);
  if (!rootStat || !rootStat.isDirectory()) {
    sendPlainError(res, 503, 'Frontend build directory not found. Run `pnpm build` first.', supabaseOrigin);
    return;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    sendPlainError(res, 400, 'Bad Request', supabaseOrigin);
    return;
  }

  if (decoded.includes('\0') || decoded.includes('\\')) {
    sendPlainError(res, 403, 'Forbidden', supabaseOrigin);
    return;
  }

  let relativeTarget: string;
  if (decoded === '/admin' || decoded === '/admin/' || decoded.startsWith('/admin/')) {
    relativeTarget = 'admin.html';
  } else if (decoded === '/' || decoded === '') {
    relativeTarget = 'index.html';
  } else {
    relativeTarget = decoded.replace(/^\/+/, '');
  }

  let filePath = path.resolve(root, relativeTarget);
  if (!filePath.startsWith(root + path.sep) && filePath !== root) {
    sendPlainError(res, 403, 'Forbidden', supabaseOrigin);
    return;
  }

  let stat = await statIfExists(filePath);
  if (!stat || stat.isDirectory()) {
    const ext = path.extname(relativeTarget);
    if (ext && ext !== '.html') {
      sendPlainError(res, 404, 'Not Found', supabaseOrigin);
      return;
    }
    filePath = path.resolve(root, 'index.html');
    stat = await statIfExists(filePath);
    if (!stat || stat.isDirectory()) {
      sendPlainError(res, 404, 'Not Found', supabaseOrigin);
      return;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const etag = `W/"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;

  applySecurityHeaders(res, supabaseOrigin);
  res.setHeader('Content-Type', contentType);
  res.setHeader('ETag', etag);
  res.setHeader('Last-Modified', stat.mtime.toUTCString());

  if (ext === '.html' || path.basename(filePath) === 'config.json') {
    res.setHeader('Cache-Control', 'no-cache');
  } else if (relativeTarget.startsWith('assets/') || relativeTarget.startsWith('fonts/')) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else {
    res.setHeader('Cache-Control', 'public, max-age=86400');
  }

  const ifNoneMatch = req.headers['if-none-match'];
  if (typeof ifNoneMatch === 'string' && ifNoneMatch.split(',').some((t) => t.trim() === etag)) {
    res.statusCode = 304;
    res.end();
    return;
  }

  const shouldCompress = COMPRESSIBLE_EXTS.has(ext) && stat.size >= MIN_COMPRESS_BYTES;
  const encoding = shouldCompress ? pickEncoding(req) : null;

  if (encoding) {
    const cacheKey = `${filePath}:${Math.trunc(stat.mtimeMs)}:${encoding}`;
    let compressed = compressedAssetCache.get(cacheKey);
    if (!compressed) {
      const raw = await fs.promises.readFile(filePath);
      compressed = compressBuffer(raw, encoding);
      if (compressedAssetCache.size >= MAX_COMPRESSED_CACHE_ENTRIES) {
        const oldest = compressedAssetCache.keys().next().value;
        if (oldest) compressedAssetCache.delete(oldest);
      }
      compressedAssetCache.set(cacheKey, compressed);
    }
    res.statusCode = 200;
    res.setHeader('Content-Encoding', encoding);
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Length', String(compressed.length));
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(compressed);
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Length', String(stat.size));
  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.statusCode = 500;
    res.end();
  });
  stream.pipe(res);
}

async function revokeSupabaseUserSessions(adminClient: SupabaseClient, userId: string): Promise<void> {
  try {
    await adminClient.rpc('admin_revoke_user_sessions', { p_user_id: userId });
  } catch {}
}

export interface RequestHandlerDeps {
  adminClient?: SupabaseClient | null;
  sqliteStore?: SqliteStore | null;
  registerRateLimiter?: SlidingWindowRateLimiter;
  loginRateLimiter?: SlidingWindowRateLimiter;
  adminRateLimiter?: SlidingWindowRateLimiter;
}

export function createRequestHandler(cfg: ServerConfig, deps: RequestHandlerDeps = {}) {
  const sqliteStore =
    deps.sqliteStore !== undefined
      ? deps.sqliteStore
      : cfg.backend === 'sqlite'
        ? new SqliteStore(cfg.sqlitePath, cfg.authSecret)
        : null;
  const adminClient =
    deps.adminClient !== undefined
      ? deps.adminClient
      : cfg.backend === 'supabase'
        ? createSupabaseAdminClient(cfg)
        : null;

  const registerLimiter = deps.registerRateLimiter ?? new SlidingWindowRateLimiter(10 * 60_000, 15);
  const loginLimiter = deps.loginRateLimiter ?? new SlidingWindowRateLimiter(5 * 60_000, 30);
  const adminLimiter = deps.adminRateLimiter ?? new SlidingWindowRateLimiter(60_000, 180);
  const giftLimiter = new SlidingWindowRateLimiter(60_000, 30);
  const realtimeHub = new RealtimeHub();
  const trafficTracker = new TrafficTracker(sqliteStore);
  realtimeHub.setPeakObserver((users, connections) => {
    trafficTracker.recordOnlinePeak(users, connections);
  });
  const giftLimits = {
    dailySendLimit: cfg.dailySendLimit,
    dailyReceiveLimit: cfg.dailyReceiveLimit,
  };

  function buildSqliteAnalytics(store: SqliteStore) {
    const todayKey = utcDayKey();
    const startDay = utcDayKey(new Date(Date.now() - 6 * 86_400_000));
    const presenceSnap = realtimeHub.getPresenceSnapshot();
    const game = store.getAdminAnalyticsGameStats(startDay, todayKey);
    const traffic = trafficTracker.getAnalytics(
      game.newUsersByDay,
      presenceSnap.onlineUsersCount,
      presenceSnap.sseConnections,
    );
    const briefMap = store.getUsersBriefByIds(presenceSnap.onlineUsers.map((u) => u.userId));
    const onlineUsers = presenceSnap.onlineUsers
      .map((p) => {
        const u = briefMap.get(p.userId);
        if (!u) return null;
        return {
          ...u,
          sseConnected: p.sseConnected,
          connections: p.connections,
          connectedAt: p.connectedAt,
          lastActiveAt: p.lastActiveAt,
          device: p.device,
          ipMasked: p.ipMasked,
          currentRoute: p.currentRoute,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return {
      generatedAt: new Date().toISOString(),
      uptimeSeconds: trafficTracker.uptimeSeconds(),
      presence: {
        onlineUsersCount: onlineUsers.length,
        sseConnections: presenceSnap.sseConnections,
        activeVisitors5m: presenceSnap.activeVisitors5m,
        peakOnlineToday: traffic.peakOnlineToday,
        peakConnectionsToday: traffic.peakConnectionsToday,
        peakAt: traffic.peakAt,
        onlineUsers,
      },
      traffic,
      game: {
        totalUsers: game.totalUsers,
        newUsersToday: game.newUsersToday,
        newUsers7d: game.newUsers7d,
        dauToday: Math.max(game.dauToday, onlineUsers.length),
        activeUsers7d: Math.max(game.activeUsers7d, onlineUsers.length),
        bannedUsers: game.bannedUsers,
        hiddenUsers: game.hiddenUsers,
        rankedUsers: game.rankedUsers,
        totalDraws: game.totalDraws,
        totalCollectedCards: game.totalCollectedCards,
        giftsTotal: game.giftsTotal,
        giftsToday: game.giftsToday,
        giftsClaimedToday: game.giftsClaimedToday,
        giftsPending: game.giftsPending,
      },
    };
  }

  async function handleSqliteRoutes(
    req: IncomingMessage,
    res: ServerResponse,
    method: string,
    pathname: string,
    url: URL,
    store: SqliteStore,
  ): Promise<boolean> {
    const ip = getClientIp(req, cfg.trustProxy);
    const ua = String(req.headers['user-agent'] ?? '');
    const touchPlayer = (userId: string) => {
      realtimeHub.touchUserActivity(userId, ip, ua, pathname);
    };

    // POST /api/auth/register
    if (pathname === '/api/auth/register' && method === 'POST') {
      const limit = registerLimiter.check(`reg:${ip}`);
      if (!limit.allowed) {
        sendJson(res, 429, { error: `注册请求过于频繁，请 ${limit.retryAfterSec} 秒后再试` }, { 'Retry-After': String(limit.retryAfterSec) });
        return true;
      }
      const parsed = await readJsonBody(req);
      if (!parsed.ok) {
        sendJson(res, parsed.status, { error: parsed.error });
        return true;
      }
      const uCheck = validateUsername(String(parsed.data.username ?? ''));
      if (!uCheck.ok) {
        sendJson(res, 400, { error: uCheck.error });
        return true;
      }
      const pCheck = validatePassword(String(parsed.data.password ?? ''));
      if (!pCheck.ok) {
        sendJson(res, 400, { error: pCheck.error });
        return true;
      }
      const dCheck = validateDisplayName(String(parsed.data.displayName ?? ''), uCheck.username);
      if (!dCheck.ok) {
        sendJson(res, 400, { error: dCheck.error });
        return true;
      }
      const avatarKey = normalizeAvatarKey(parsed.data.avatarCardKey) ?? generateRandomAvatarSeed();
      const out = store.registerUser(
        uCheck.username,
        pCheck.password,
        dCheck.displayName,
        cfg.bootstrapAdminUsernames,
        avatarKey,
      );
      if (!out.ok) {
        sendJson(res, out.status, { error: out.error });
        return true;
      }
      if (out.user.role !== 'admin') {
        touchPlayer(out.user.id);
      }
      sendJson(res, 201, { ok: true, token: out.token, user: out.user });
      return true;
    }

    // POST /api/auth/login
    if (pathname === '/api/auth/login' && method === 'POST') {
      const limit = loginLimiter.check(`login:${ip}`);
      if (!limit.allowed) {
        sendJson(res, 429, { error: `登录尝试过于频繁，请 ${limit.retryAfterSec} 秒后再试` }, { 'Retry-After': String(limit.retryAfterSec) });
        return true;
      }
      const parsed = await readJsonBody(req);
      if (!parsed.ok) {
        sendJson(res, parsed.status, { error: parsed.error });
        return true;
      }
      const uCheck = validateUsername(String(parsed.data.username ?? ''));
      if (!uCheck.ok) {
        sendJson(res, 400, { error: uCheck.error });
        return true;
      }
      const pCheck = validatePassword(String(parsed.data.password ?? ''));
      if (!pCheck.ok) {
        sendJson(res, 400, { error: pCheck.error });
        return true;
      }
      const out = store.loginUser(uCheck.username, pCheck.password, cfg.bootstrapAdminUsernames);
      if (!out.ok) {
        sendJson(res, out.status, { error: out.error });
        return true;
      }
      if (out.user.role !== 'admin') {
        touchPlayer(out.user.id);
      }
      sendJson(res, 200, { ok: true, token: out.token, user: out.user });
      return true;
    }

    // GET /api/auth/me
    if (pathname === '/api/auth/me' && method === 'GET') {
      const auth = store.verifyAuthToken(extractBearerToken(req.headers.authorization), cfg.bootstrapAdminUsernames);
      if (!auth.ok) {
        sendJson(res, auth.status, { error: auth.error });
        return true;
      }
      touchPlayer(auth.user.id);
      sendJson(res, 200, {
        ok: true,
        user: {
          id: auth.user.id,
          username: auth.user.username,
          displayName: auth.user.display_name,
          avatarCardKey: auth.user.avatar_card_key,
          bio: auth.user.bio ?? '',
          archivePublic: auth.user.archive_public === undefined ? true : Boolean(auth.user.archive_public),
          acceptGifts: auth.user.accept_gifts === undefined ? true : Boolean(auth.user.accept_gifts),
          isBanned: Boolean(auth.user.is_banned),
          leaderboardHidden: Boolean(auth.user.leaderboard_hidden),
          role: auth.user.role,
          createdAt: auth.user.created_at,
        },
      });
      return true;
    }

    // POST /api/auth/logout
    if (pathname === '/api/auth/logout' && method === 'POST') {
      const token = extractBearerToken(req.headers.authorization);
      if (token) {
        const verified = store.verifyAuthToken(token, cfg.bootstrapAdminUsernames);
        if (verified.ok) {
          realtimeHub.disconnectUser(verified.user.id);
        }
      }
      sendJson(res, 200, { ok: true });
      return true;
    }

    // PATCH /api/auth/profile
    if (pathname === '/api/auth/profile' && method === 'PATCH') {
      const auth = store.verifyAuthToken(extractBearerToken(req.headers.authorization), cfg.bootstrapAdminUsernames);
      if (!auth.ok) {
        sendJson(res, auth.status, { error: auth.error });
        return true;
      }
      touchPlayer(auth.user.id);
      const parsed = await readJsonBody(req);
      if (!parsed.ok) {
        sendJson(res, parsed.status, { error: parsed.error });
        return true;
      }
      const patch: {
        displayName?: string;
        avatarCardKey?: string | null;
        bio?: string;
        archivePublic?: boolean;
        acceptGifts?: boolean;
      } = {};
      if (parsed.data.displayName !== undefined) {
        const dCheck = validateDisplayName(String(parsed.data.displayName));
        if (!dCheck.ok) {
          sendJson(res, 400, { error: dCheck.error });
          return true;
        }
        patch.displayName = dCheck.displayName;
      }
      if (parsed.data.avatarCardKey !== undefined) {
        patch.avatarCardKey =
          typeof parsed.data.avatarCardKey === 'string' && parsed.data.avatarCardKey.trim()
            ? parsed.data.avatarCardKey.trim().slice(0, 48)
            : null;
      }
      if (parsed.data.bio !== undefined) {
        patch.bio = String(parsed.data.bio ?? '').trim().slice(0, 120);
      }
      if (typeof parsed.data.archivePublic === 'boolean') {
        patch.archivePublic = parsed.data.archivePublic;
      }
      if (typeof parsed.data.acceptGifts === 'boolean') {
        patch.acceptGifts = parsed.data.acceptGifts;
      }
      const updated = store.updateSelfProfile(auth.user.id, patch);
      if (updated) {
        realtimeHub?.publishToUser(auth.user.id, 'profile_updated', { user: updated });
      }
      sendJson(res, 200, { ok: true, user: updated });
      return true;
    }

    // POST /api/auth/change-password
    if (pathname === '/api/auth/change-password' && method === 'POST') {
      const auth = store.verifyAuthToken(extractBearerToken(req.headers.authorization), cfg.bootstrapAdminUsernames);
      if (!auth.ok) {
        sendJson(res, auth.status, { error: auth.error });
        return true;
      }
      const parsed = await readJsonBody(req);
      if (!parsed.ok) {
        sendJson(res, parsed.status, { error: parsed.error });
        return true;
      }
      const currCheck = validatePassword(String(parsed.data.currentPassword ?? ''));
      if (!currCheck.ok) {
        sendJson(res, 400, { error: '请输入当前密码' });
        return true;
      }
      const nextCheck = validatePassword(String(parsed.data.newPassword ?? ''));
      if (!nextCheck.ok) {
        sendJson(res, 400, { error: nextCheck.error });
        return true;
      }
      const out = store.changeSelfPassword(auth.user.id, currCheck.password, nextCheck.password);
      if (!out.ok) {
        sendJson(res, out.status, { error: out.error });
        return true;
      }
      sendJson(res, 200, { ok: true, token: out.token });
      return true;
    }

    // GET /api/save & PUT /api/save
    if (pathname === '/api/save' && (method === 'GET' || method === 'PUT')) {
      const auth = store.verifyAuthToken(extractBearerToken(req.headers.authorization), cfg.bootstrapAdminUsernames);
      if (!auth.ok) {
        sendJson(res, auth.status, { error: auth.error });
        return true;
      }
      touchPlayer(auth.user.id);
      if (method === 'GET') {
        const saved = store.getPlayerSave(auth.user.id);
        sendJson(res, 200, { save: saved });
        return true;
      }
      const parsed = await readJsonBody(req, MAX_SAVE_BODY_BYTES);
      if (!parsed.ok) {
        sendJson(res, parsed.status, { error: parsed.error });
        return true;
      }
      const saveData = parsed.data.saveData;
      if (!saveData || typeof saveData !== 'object' || Array.isArray(saveData)) {
        sendJson(res, 400, { error: '无效的存档数据' });
        return true;
      }
      const clientUpdatedAt =
        typeof parsed.data.clientUpdatedAt === 'string' ? parsed.data.clientUpdatedAt : new Date().toISOString();
      const snapshot =
        parsed.data.snapshot && typeof parsed.data.snapshot === 'object'
          ? (parsed.data.snapshot as Record<string, any>)
          : null;
      const out = store.upsertPlayerSaveAndLeaderboard(
        auth.user.id,
        saveData as Record<string, unknown>,
        clientUpdatedAt,
        snapshot,
      );
      if (!out.ok) {
        sendJson(res, out.status, { error: out.error });
        return true;
      }
      const originClientId = typeof parsed.data.clientId === 'string' ? parsed.data.clientId.slice(0, 64) : null;
      realtimeHub.publishToUser(auth.user.id, 'save_updated', {
        revision: out.revision,
        updatedAt: out.updatedAt,
        clientId: originClientId,
      });
      sendJson(res, 200, out);
      return true;
    }

    // POST /api/realtime/ticket -> issues short-lived one-time SSE ticket
    if (pathname === '/api/realtime/ticket' && method === 'POST') {
      const auth = store.verifyAuthToken(extractBearerToken(req.headers.authorization), cfg.bootstrapAdminUsernames);
      if (!auth.ok) {
        sendJson(res, auth.status, { error: auth.error });
        return true;
      }
      touchPlayer(auth.user.id);
      const ticket = realtimeHub.issueTicket(auth.user.id);
      sendJson(res, 200, { ok: true, ticket });
      return true;
    }

    // GET /api/events?ticket=... -> SSE realtime event stream
    if (pathname === '/api/events' && method === 'GET') {
      const ticket = url.searchParams.get('ticket');
      const userId = realtimeHub.consumeTicket(ticket);
      if (!userId) {
        sendJson(res, 401, { error: '实时通道票据无效或已过期' });
        return true;
      }
      realtimeHub.attachClient(userId, req, res, { ip, userAgent: ua });
      return true;
    }

    // GET /api/players?q=&limit= -> search public players
    if (pathname === '/api/players' && method === 'GET') {
      const q = sanitizePlayerQuery(url.searchParams.get('q') ?? '');
      const limit = Number.parseInt(url.searchParams.get('limit') ?? '20', 10) || 20;
      sendJson(res, 200, { players: store.searchPublicPlayers(q, limit) });
      return true;
    }

    // GET /api/players/:id/archive -> read-only public profile & binder projection
    const archiveMatch = pathname.match(/^\/api\/players\/([^/]+)\/archive$/);
    if (archiveMatch && method === 'GET') {
      const targetId = archiveMatch[1];
      if (!UUID_REGEX.test(targetId)) {
        sendJson(res, 400, { error: '无效的玩家 ID' });
        return true;
      }
      let viewerId: string | null = null;
      const token = extractBearerToken(req.headers.authorization);
      if (token) {
        const verified = store.verifyAuthToken(token, cfg.bootstrapAdminUsernames);
        if (verified.ok) {
          viewerId = verified.user.id;
          touchPlayer(verified.user.id);
        }
      }
      const archive = store.getPublicPlayerArchive(targetId, viewerId);
      if (!archive) {
        sendJson(res, 404, { error: '未找到该玩家档案或对方已隐藏' });
        return true;
      }
      sendJson(res, 200, archive);
      return true;
    }

    // GET /api/gifts/inbox -> player's pending, claimed, sent gifts & daily quotas
    if (pathname === '/api/gifts/inbox' && method === 'GET') {
      const auth = store.verifyAuthToken(extractBearerToken(req.headers.authorization), cfg.bootstrapAdminUsernames);
      if (!auth.ok) {
        sendJson(res, auth.status, { error: auth.error });
        return true;
      }
      touchPlayer(auth.user.id);
      sendJson(res, 200, store.getGiftInbox(auth.user.id, giftLimits));
      return true;
    }

    // POST /api/gifts -> send a card gift to another player
    if (pathname === '/api/gifts' && method === 'POST') {
      const auth = store.verifyAuthToken(extractBearerToken(req.headers.authorization), cfg.bootstrapAdminUsernames);
      if (!auth.ok) {
        sendJson(res, auth.status, { error: auth.error });
        return true;
      }
      touchPlayer(auth.user.id);
      const rate = giftLimiter.check(`gift:${auth.user.id}`);
      if (!rate.allowed) {
        sendJson(res, 429, { error: '赠送操作过于频繁，请稍后再试' }, { 'Retry-After': String(rate.retryAfterSec) });
        return true;
      }
      const parsed = await readJsonBody(req);
      if (!parsed.ok) {
        sendJson(res, parsed.status, { error: parsed.error });
        return true;
      }
      const recipientId = String(parsed.data.recipientId ?? '').trim();
      if (!UUID_REGEX.test(recipientId)) {
        sendJson(res, 400, { error: '无效的目标玩家 ID' });
        return true;
      }
      const out = store.sendCardGift(
        auth.user.id,
        {
          recipientId,
          cardKey: String(parsed.data.cardKey ?? ''),
          cardWish: Number(parsed.data.cardWish ?? 0),
          cardName: String(parsed.data.cardName ?? ''),
          cardTier: Number(parsed.data.cardTier ?? 0),
          cardScore: Number(parsed.data.cardScore ?? 0),
          message: typeof parsed.data.message === 'string' ? parsed.data.message : '',
        },
        giftLimits,
      );
      if (!out.ok) {
        sendJson(res, out.status, { error: out.error });
        return true;
      }
      realtimeHub?.publishToUser(out.gift.recipientId, 'gift_received', {
        giftId: out.gift.id,
        senderId: out.gift.senderId,
        senderName: out.gift.senderDisplayName,
        senderAvatarCardKey: out.gift.senderAvatarCardKey,
        cardKey: out.gift.cardKey,
        cardName: out.gift.cardName,
        cardTier: out.gift.cardTier,
        message: out.gift.message,
        pendingCount: out.recipientPendingCount,
      });
      realtimeHub?.publishToUser(auth.user.id, 'gift_updated', {
        giftId: out.gift.id,
        status: out.gift.status,
      });
      sendJson(res, 201, { ok: true, gift: out.gift, quota: out.quota });
      return true;
    }

    // POST /api/gifts/:id/(claim|decline|cancel)
    const giftActionMatch = pathname.match(/^\/api\/gifts\/([^/]+)\/(claim|decline|cancel)$/);
    if (giftActionMatch && method === 'POST') {
      const auth = store.verifyAuthToken(extractBearerToken(req.headers.authorization), cfg.bootstrapAdminUsernames);
      if (!auth.ok) {
        sendJson(res, auth.status, { error: auth.error });
        return true;
      }
      touchPlayer(auth.user.id);
      const giftId = giftActionMatch[1];
      const action = giftActionMatch[2] as 'claim' | 'decline' | 'cancel';
      if (!UUID_REGEX.test(giftId)) {
        sendJson(res, 400, { error: '无效的礼物 ID' });
        return true;
      }
      if (action === 'claim') {
        const out = store.claimCardGift(auth.user.id, giftId, giftLimits);
        if (!out.ok) {
          sendJson(res, out.status, { error: out.error });
          return true;
        }
        realtimeHub?.publishToUser(out.gift.senderId, 'gift_updated', { giftId: out.gift.id, status: 'claimed' });
        realtimeHub?.publishToUser(auth.user.id, 'gift_updated', {
          giftId: out.gift.id,
          status: 'claimed',
          pendingCount: out.quota.pendingCount,
        });
        sendJson(res, 200, out);
        return true;
      }
      if (action === 'decline') {
        const out = store.declineCardGift(auth.user.id, giftId, giftLimits);
        if (!out.ok) {
          sendJson(res, out.status, { error: out.error });
          return true;
        }
        realtimeHub?.publishToUser(out.gift.senderId, 'gift_updated', { giftId: out.gift.id, status: 'declined' });
        realtimeHub?.publishToUser(auth.user.id, 'gift_updated', {
          giftId: out.gift.id,
          status: 'declined',
          pendingCount: out.quota.pendingCount,
        });
        sendJson(res, 200, out);
        return true;
      }
      const out = store.cancelCardGift(auth.user.id, giftId, giftLimits);
      if (!out.ok) {
        sendJson(res, out.status, { error: out.error });
        return true;
      }
      realtimeHub?.publishToUser(out.gift.recipientId, 'gift_updated', {
        giftId: out.gift.id,
        status: 'cancelled',
        pendingCount: out.recipientPendingCount,
      });
      realtimeHub?.publishToUser(auth.user.id, 'gift_updated', { giftId: out.gift.id, status: 'cancelled' });
      sendJson(res, 200, { ok: true, gift: out.gift, quota: out.quota });
      return true;
    }

    // GET /api/leaderboard
    if (pathname === '/api/leaderboard' && method === 'GET') {
      const board = parseBoardParam(url.searchParams.get('board'));
      const limit = Number.parseInt(url.searchParams.get('limit') ?? '50', 10) || 50;
      const offset = Number.parseInt(url.searchParams.get('offset') ?? '0', 10) || 0;
      sendJson(res, 200, store.getLeaderboard(board, limit, offset));
      return true;
    }

    // GET /api/leaderboard/me
    if (pathname === '/api/leaderboard/me' && method === 'GET') {
      const auth = store.verifyAuthToken(extractBearerToken(req.headers.authorization), cfg.bootstrapAdminUsernames);
      if (!auth.ok) {
        sendJson(res, auth.status, { error: auth.error });
        return true;
      }
      touchPlayer(auth.user.id);
      const board = parseBoardParam(url.searchParams.get('board'));
      sendJson(res, 200, store.getMyRank(board, auth.user.id));
      return true;
    }

    // Admin routes (/api/admin/*) backed by SQLite
    if (pathname.startsWith('/api/admin/')) {
      const limit = adminLimiter.check(`admin:${ip}`);
      if (!limit.allowed) {
        sendJson(res, 429, { error: '请求过于频繁，请稍后再试' }, { 'Retry-After': String(limit.retryAfterSec) });
        return true;
      }
      const auth = store.verifyAuthToken(extractBearerToken(req.headers.authorization), cfg.bootstrapAdminUsernames);
      if (!auth.ok) {
        sendJson(res, auth.status, { error: auth.error });
        return true;
      }
      if (auth.user.role !== 'admin') {
        sendJson(res, 403, { error: '当前账号无管理员权限' });
        return true;
      }
      const admin = {
        id: auth.user.id,
        username: auth.user.username,
        displayName: auth.user.display_name,
      };

      if (pathname === '/api/admin/me' && method === 'GET') {
        sendJson(res, 200, { ok: true, admin });
        return true;
      }
      if (pathname === '/api/admin/stats' && method === 'GET') {
        sendJson(res, 200, store.getAdminStats());
        return true;
      }
      if (pathname === '/api/admin/analytics' && method === 'GET') {
        sendJson(res, 200, buildSqliteAnalytics(store));
        return true;
      }
      if (pathname === '/api/admin/users' && method === 'GET') {
        const q = sanitizeSearchLike(url.searchParams.get('q') ?? '');
        const filter = (url.searchParams.get('filter') ?? 'all').trim();
        const page = Math.max(1, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
        const pageSize = Math.min(50, Math.max(5, Number.parseInt(url.searchParams.get('pageSize') ?? '20', 10) || 20));
        const presenceSnap = realtimeHub.getPresenceSnapshot();
        const presenceById = new Map(presenceSnap.onlineUsers.map((p) => [p.userId, p]));
        const list = store.listAdminUsers({
          q,
          filter,
          page,
          pageSize,
          onlineUserIds: presenceSnap.onlineUserIds,
        });
        const users = list.users.map((u) => {
          const p = presenceById.get(u.id);
          return {
            ...u,
            isOnline: Boolean(p),
            sseConnected: p?.sseConnected ?? false,
            onlineConnections: p?.connections ?? 0,
            lastActiveAt: p?.lastActiveAt ?? u.lastSignInAt,
            device: p?.device ?? null,
            ipMasked: p?.ipMasked ?? null,
          };
        });
        sendJson(res, 200, { ...list, users });
        return true;
      }
      if (pathname === '/api/admin/audit-logs' && method === 'GET') {
        const page = Math.max(1, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
        const pageSize = Math.min(100, Math.max(5, Number.parseInt(url.searchParams.get('pageSize') ?? '30', 10) || 30));
        sendJson(res, 200, store.listAuditLogs(page, pageSize));
        return true;
      }

      const userMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)(?:\/([^/]+))?$/);
      if (userMatch) {
        const targetId = userMatch[1];
        const action = userMatch[2] ?? '';
        if (!UUID_REGEX.test(targetId)) {
          sendJson(res, 400, { error: '无效的用户 ID 格式' });
          return true;
        }

        if (!action && method === 'GET') {
          const detail = store.getAdminUserDetail(targetId);
          if (!detail) {
            sendJson(res, 404, { error: '未找到该用户' });
            return true;
          }
          const p = realtimeHub.getUserPresence(targetId);
          sendJson(res, 200, {
            ...detail,
            user: {
              ...detail.user,
              isOnline: Boolean(p),
              sseConnected: p?.sseConnected ?? false,
              onlineConnections: p?.connections ?? 0,
              lastActiveAt: p?.lastActiveAt ?? detail.user.lastSignInAt,
              device: p?.device ?? null,
              ipMasked: p?.ipMasked ?? null,
            },
          });
          return true;
        }

        const targetUser = store.getUserById(targetId);
        if (!targetUser) {
          sendJson(res, 404, { error: '未找到目标玩家' });
          return true;
        }

        if (action === 'reset-password' && method === 'POST') {
          const parsed = await readJsonBody(req);
          if (!parsed.ok) {
            sendJson(res, parsed.status, { error: parsed.error });
            return true;
          }
          const shouldGenerate = parsed.data.generate === true || !parsed.data.password;
          const nextPassword = shouldGenerate ? generateTempPassword(12) : String(parsed.data.password);
          const pCheck = validatePassword(nextPassword);
          if (!pCheck.ok) {
            sendJson(res, 400, { error: pCheck.error });
            return true;
          }
          store.adminResetPassword(targetId, pCheck.password);
          store.writeAuditLog(
            admin,
            'reset_password',
            { id: targetId, username: targetUser.username },
            { mode: shouldGenerate ? 'generated_temp_password' : 'manual_password' },
          );
          sendJson(res, 200, {
            ok: true,
            temporaryPassword: shouldGenerate ? pCheck.password : undefined,
          });
          return true;
        }

        if (!action && method === 'PATCH') {
          const parsed = await readJsonBody(req);
          if (!parsed.ok) {
            sendJson(res, parsed.status, { error: parsed.error });
            return true;
          }
          const patch: { displayName?: string; leaderboardHidden?: boolean; role?: 'admin' | 'player' } = {};
          if (parsed.data.displayName !== undefined) {
            const dCheck = validateDisplayName(String(parsed.data.displayName));
            if (!dCheck.ok) {
              sendJson(res, 400, { error: dCheck.error });
              return true;
            }
            patch.displayName = dCheck.displayName;
          }
          if (typeof parsed.data.leaderboardHidden === 'boolean') {
            patch.leaderboardHidden = parsed.data.leaderboardHidden;
          }
          if (parsed.data.role !== undefined) {
            const nextRole = parsed.data.role === 'admin' ? 'admin' : parsed.data.role === 'player' ? 'player' : null;
            if (!nextRole) {
              sendJson(res, 400, { error: '无效的角色值（仅支持 admin 或 player）' });
              return true;
            }
            if (targetId === admin.id && nextRole !== 'admin') {
              sendJson(res, 400, { error: '不能撤销当前登录管理员自身的权限' });
              return true;
            }
            patch.role = nextRole;
          }
          store.adminUpdateUser(targetId, patch);
          store.writeAuditLog(admin, 'update_user', { id: targetId, username: targetUser.username }, patch);
          sendJson(res, 200, { ok: true });
          return true;
        }

        if (action === 'ban' && method === 'POST') {
          const parsed = await readJsonBody(req);
          if (!parsed.ok) {
            sendJson(res, parsed.status, { error: parsed.error });
            return true;
          }
          const banned = parsed.data.banned === true;
          const reason = typeof parsed.data.reason === 'string' ? parsed.data.reason.trim().slice(0, 200) : '';
          if (targetId === admin.id && banned) {
            sendJson(res, 400, { error: '不能封禁当前登录管理员自身' });
            return true;
          }
          store.adminSetBan(targetId, banned);
          if (banned) {
            realtimeHub.disconnectUser(targetId);
          }
          store.writeAuditLog(
            admin,
            banned ? 'ban_user' : 'unban_user',
            { id: targetId, username: targetUser.username },
            reason ? { reason } : {},
          );
          sendJson(res, 200, { ok: true, banned });
          return true;
        }

        if (action === 'reset-progress' && method === 'POST') {
          const parsed = await readJsonBody(req);
          if (!parsed.ok) {
            sendJson(res, parsed.status, { error: parsed.error });
            return true;
          }
          const clearLeaderboard = parsed.data.clearLeaderboard !== false;
          const clearSave = parsed.data.clearSave === true;
          store.adminResetProgress(targetId, { clearLeaderboard, clearSave });
          store.writeAuditLog(
            admin,
            'reset_progress',
            { id: targetId, username: targetUser.username },
            { clearLeaderboard, clearSave },
          );
          sendJson(res, 200, { ok: true });
          return true;
        }

        if (!action && method === 'DELETE') {
          if (targetId === admin.id) {
            sendJson(res, 400, { error: '不能删除当前登录管理员自身' });
            return true;
          }
          realtimeHub.disconnectUser(targetId);
          store.adminDeleteUser(targetId);
          store.writeAuditLog(admin, 'delete_user', { id: targetId, username: targetUser.username }, {});
          sendJson(res, 200, { ok: true });
          return true;
        }
      }

      sendJson(res, 404, { error: '未找到管理接口' });
      return true;
    }

    return false;
  }

  const supabaseOrigin = cfg.supabaseUrl ? (() => { try { return new URL(cfg.supabaseUrl).origin; } catch { return null; } })() : null;

  const handler = async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = (req.method ?? 'GET').toUpperCase();
    const reqStartMs = Date.now();
    const clientIp = getClientIp(req, cfg.trustProxy);
    const clientUa = String(req.headers['user-agent'] ?? '');
    const hasAuthHeader = Boolean(req.headers.authorization);

    let url: URL;
    try {
      const safeHost = typeof req.headers.host === 'string' && req.headers.host.trim() ? req.headers.host.trim() : 'localhost';
      url = new URL(req.url ?? '/', `http://${safeHost}`);
    } catch {
      sendJson(res, 400, { error: '无效的请求地址' });
      return;
    }
    const pathname = url.pathname;

    res.on('finish', () => {
      const out = trafficTracker.recordRequest({
        method,
        pathname,
        statusCode: res.statusCode,
        durationMs: Date.now() - reqStartMs,
        ip: clientIp,
        userAgent: clientUa,
        isAuthed: hasAuthHeader,
      });
      if (out.visitorHash) {
        realtimeHub.touchVisitor(out.visitorHash);
      }
    });

    try {
      // 1. Health check
      if (pathname === '/healthz' && (method === 'GET' || method === 'HEAD')) {
        if (method === 'HEAD') {
          applySecurityHeaders(res, supabaseOrigin);
          res.statusCode = 200;
          res.end();
          return;
        }
        sendJson(res, 200, { ok: true, mode: cfg.mode, backend: cfg.backend });
        return;
      }

      // 2. Public runtime config
      if (pathname === '/api/config' && method === 'GET') {
        sendJson(res, 200, toPublicConfig(cfg));
        return;
      }

      // 3. Built-in SQLite backend routes
      if (cfg.backend === 'sqlite' && sqliteStore && pathname.startsWith('/api/')) {
        const handled = await handleSqliteRoutes(req, res, method, pathname, url, sqliteStore);
        if (handled) return;
      }

      // 4. Supabase backend: server-confirmed username registration
      if (pathname === '/api/auth/register' && method === 'POST') {
        if (cfg.backend !== 'supabase' || !adminClient || cfg.mode !== 'full') {
          sendJson(res, 503, { error: '服务端注册未启用（未配置数据库或 Secret Key）' });
          return;
        }

        const ip = getClientIp(req, cfg.trustProxy);
        const limit = registerLimiter.check(`reg:${ip}`);
        if (!limit.allowed) {
          sendJson(
            res,
            429,
            { error: `注册请求过于频繁，请 ${limit.retryAfterSec} 秒后再试` },
            { 'Retry-After': String(limit.retryAfterSec) },
          );
          return;
        }

        const parsed = await readJsonBody(req);
        if (!parsed.ok) {
          sendJson(res, parsed.status, { error: parsed.error });
          return;
        }

        const uCheck = validateUsername(String(parsed.data.username ?? ''));
        if (!uCheck.ok) {
          sendJson(res, 400, { error: uCheck.error });
          return;
        }
        const pCheck = validatePassword(String(parsed.data.password ?? ''));
        if (!pCheck.ok) {
          sendJson(res, 400, { error: pCheck.error });
          return;
        }
        const dCheck = validateDisplayName(String(parsed.data.displayName ?? ''), uCheck.username);
        if (!dCheck.ok) {
          sendJson(res, 400, { error: dCheck.error });
          return;
        }

        const { data: existing } = await adminClient
          .from('profiles')
          .select('id')
          .eq('username', uCheck.username)
          .maybeSingle();

        if (existing) {
          sendJson(res, 409, { error: '该用户名已被占用，请更换一个用户名' });
          return;
        }

        const email = usernameToSyntheticEmail(uCheck.username, cfg.authEmailDomain);
        const isBootstrapAdmin = cfg.bootstrapAdminUsernames.includes(uCheck.username);
        const role = isBootstrapAdmin ? 'admin' : 'player';

        const { data: created, error: createError } = await adminClient.auth.admin.createUser({
          email,
          password: pCheck.password,
          email_confirm: true,
          app_metadata: { role },
          user_metadata: {
            username: uCheck.username,
            display_name: dCheck.displayName,
          },
        });

        if (createError || !created?.user) {
          const msg = createError?.message ?? '注册失败';
          const isDup = /already|exists|registered/i.test(msg);
          sendJson(res, isDup ? 409 : 400, {
            error: isDup ? '该用户名已被注册' : `注册失败：${msg}`,
          });
          return;
        }

        const avatarKey = normalizeAvatarKey(parsed.data.avatarCardKey) ?? generateRandomAvatarSeed();
        await adminClient.from('profiles').upsert(
          {
            id: created.user.id,
            username: uCheck.username,
            display_name: dCheck.displayName,
            avatar_card_key: avatarKey,
            leaderboard_hidden: role === 'admin',
          },
          { onConflict: 'id' },
        );

        sendJson(res, 201, {
          ok: true,
          user: {
            id: created.user.id,
            username: uCheck.username,
            displayName: dCheck.displayName,
            avatarCardKey: avatarKey,
            role,
          },
        });
        return;
      }

      // 5. Supabase backend: Admin API routes (/api/admin/*)
      if (pathname.startsWith('/api/admin/')) {
        if (cfg.backend !== 'supabase' || !adminClient || cfg.mode !== 'full') {
          sendJson(res, 503, { error: '管理后台未启用：请使用 SQLite 或配置 SUPABASE_SECRET_KEY' });
          return;
        }

        const ip = getClientIp(req, cfg.trustProxy);
        const limit = adminLimiter.check(`admin:${ip}`);
        if (!limit.allowed) {
          sendJson(
            res,
            429,
            { error: '请求过于频繁，请稍后再试' },
            { 'Retry-After': String(limit.retryAfterSec) },
          );
          return;
        }

        const authResult = await verifyAdminRequest(adminClient, cfg, req.headers.authorization);
        if (!authResult.ok) {
          sendJson(res, authResult.status, { error: authResult.error });
          return;
        }
        const admin = authResult.admin;

        if (pathname === '/api/admin/me' && method === 'GET') {
          sendJson(res, 200, { ok: true, admin });
          return;
        }

        if (pathname === '/api/admin/stats' && method === 'GET') {
          const [totalRes, bannedRes, hiddenRes, rankedRes, drawsSampleRes] = await Promise.all([
            adminClient.from('profiles').select('id', { count: 'exact', head: true }),
            adminClient.from('profiles').select('id', { count: 'exact', head: true }).eq('is_banned', true),
            adminClient.from('profiles').select('id', { count: 'exact', head: true }).eq('leaderboard_hidden', true),
            adminClient.from('leaderboard_entries').select('user_id', { count: 'exact', head: true }),
            adminClient.from('leaderboard_entries').select('draws, total_cards').limit(5000),
          ]);

          let totalDraws = 0;
          let totalCollectedCards = 0;
          for (const row of drawsSampleRes.data ?? []) {
            totalDraws += Number(row.draws ?? 0);
            totalCollectedCards += Number(row.total_cards ?? 0);
          }

          sendJson(res, 200, {
            totalUsers: totalRes.count ?? 0,
            bannedUsers: bannedRes.count ?? 0,
            hiddenUsers: hiddenRes.count ?? 0,
            rankedUsers: rankedRes.count ?? 0,
            totalDraws,
            totalCollectedCards,
          });
          return;
        }

        if (pathname === '/api/admin/analytics' && method === 'GET') {
          const todayKey = utcDayKey();
          const startDay = utcDayKey(new Date(Date.now() - 6 * 86_400_000));
          const startIso = `${startDay}T00:00:00.000Z`;
          const fiveMinAgoIso = new Date(Date.now() - 5 * 60_000).toISOString();

          const [totalRes, bannedRes, hiddenRes, rankedRes, drawsSampleRes, recentProfilesRes, recentSavesRes] =
            await Promise.all([
              adminClient.from('profiles').select('id', { count: 'exact', head: true }),
              adminClient.from('profiles').select('id', { count: 'exact', head: true }).eq('is_banned', true),
              adminClient.from('profiles').select('id', { count: 'exact', head: true }).eq('leaderboard_hidden', true),
              adminClient.from('leaderboard_entries').select('user_id', { count: 'exact', head: true }),
              adminClient.from('leaderboard_entries').select('draws, total_cards').limit(5000),
              adminClient.from('profiles').select('id, created_at').gte('created_at', startIso).limit(2000),
              adminClient
                .from('player_saves')
                .select('user_id, updated_at')
                .gte('updated_at', fiveMinAgoIso)
                .order('updated_at', { ascending: false })
                .limit(100),
            ]);

          let totalDraws = 0;
          let totalCollectedCards = 0;
          for (const row of drawsSampleRes.data ?? []) {
            totalDraws += Number(row.draws ?? 0);
            totalCollectedCards += Number(row.total_cards ?? 0);
          }
          const newUsersByDay = new Map<string, number>();
          let newUsers7d = 0;
          for (const row of recentProfilesRes.data ?? []) {
            const dk = String(row.created_at ?? '').slice(0, 10);
            if (dk) {
              newUsersByDay.set(dk, (newUsersByDay.get(dk) ?? 0) + 1);
              newUsers7d += 1;
            }
          }

          const activeIds = (recentSavesRes.data ?? []).map((r) => String(r.user_id));
          const activeUpdatedMap = new Map(
            (recentSavesRes.data ?? []).map((r) => [String(r.user_id), String(r.updated_at)]),
          );
          const [{ data: activeProfiles }, { data: activeEntries }] = activeIds.length
            ? await Promise.all([
                adminClient.from('profiles').select('id, username, display_name, avatar_card_key').in('id', activeIds),
                adminClient
                  .from('leaderboard_entries')
                  .select('user_id, level, total_cards, composite_score')
                  .in('user_id', activeIds),
              ])
            : [{ data: [] as any[] }, { data: [] as any[] }];
          const activeEntryById = new Map((activeEntries ?? []).map((e) => [String(e.user_id), e]));
          const onlineUsers = (activeProfiles ?? []).map((p) => {
            const e = activeEntryById.get(String(p.id));
            const ts = activeUpdatedMap.get(String(p.id)) ?? new Date().toISOString();
            return {
              id: String(p.id),
              username: String(p.username),
              displayName: String(p.display_name),
              avatarCardKey: (p.avatar_card_key as string | null) ?? null,
              role: 'player',
              level: Number(e?.level ?? 1),
              totalCards: Number(e?.total_cards ?? 0),
              compositeScore: Number(e?.composite_score ?? 0),
              sseConnected: false,
              connections: 0,
              connectedAt: ts,
              lastActiveAt: ts,
              device: '云端同步活跃',
              ipMasked: '-',
              currentRoute: 'Supabase 同步',
            };
          });

          const traffic = trafficTracker.getAnalytics(newUsersByDay, onlineUsers.length, 0);
          const presenceSnap = realtimeHub.getPresenceSnapshot();

          sendJson(res, 200, {
            generatedAt: new Date().toISOString(),
            uptimeSeconds: trafficTracker.uptimeSeconds(),
            presence: {
              onlineUsersCount: onlineUsers.length,
              sseConnections: 0,
              activeVisitors5m: Math.max(presenceSnap.activeVisitors5m, onlineUsers.length),
              peakOnlineToday: traffic.peakOnlineToday,
              peakConnectionsToday: 0,
              peakAt: traffic.peakAt,
              onlineUsers,
            },
            traffic,
            game: {
              totalUsers: totalRes.count ?? 0,
              newUsersToday: newUsersByDay.get(todayKey) ?? 0,
              newUsers7d,
              dauToday: onlineUsers.length,
              activeUsers7d: Math.max(onlineUsers.length, newUsers7d),
              bannedUsers: bannedRes.count ?? 0,
              hiddenUsers: hiddenRes.count ?? 0,
              rankedUsers: rankedRes.count ?? 0,
              totalDraws,
              totalCollectedCards,
              giftsTotal: 0,
              giftsToday: 0,
              giftsClaimedToday: 0,
              giftsPending: 0,
            },
          });
          return;
        }

        if (pathname === '/api/admin/users' && method === 'GET') {
          const q = sanitizeSearchLike(url.searchParams.get('q') ?? '');
          const filter = (url.searchParams.get('filter') ?? 'all').trim();
          const page = Math.max(1, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
          const pageSize = Math.min(50, Math.max(5, Number.parseInt(url.searchParams.get('pageSize') ?? '20', 10) || 20));
          const from = (page - 1) * pageSize;
          const to = from + pageSize - 1;

          if (filter === 'admins') {
            const { data: listData, error: listErr } = await adminClient.auth.admin.listUsers({
              page: 1,
              perPage: 1000,
            });
            if (listErr) {
              sendJson(res, 500, { error: `查询管理员失败：${listErr.message}` });
              return;
            }
            const adminAuthUsers = (listData?.users ?? []).filter(
              (u) => typeof u.app_metadata?.role === 'string' && u.app_metadata.role === 'admin',
            );
            const authById = new Map(adminAuthUsers.map((u) => [u.id, u]));
            const adminIds = adminAuthUsers.map((u) => u.id);
            if (!adminIds.length) {
              sendJson(res, 200, { users: [], total: 0, page, pageSize });
              return;
            }
            let query = adminClient
              .from('profiles')
              .select('*', { count: 'exact' })
              .in('id', adminIds)
              .order('created_at', { ascending: false });
            if (q) {
              query = query.or(`username.ilike.%${q}%,display_name.ilike.%${q}%`);
            }
            const { data: profiles, count, error: pErr } = await query.range(from, to);
            if (pErr) {
              sendJson(res, 500, { error: `查询玩家列表失败：${pErr.message}` });
              return;
            }
            const ids = (profiles ?? []).map((p) => p.id as string);
            const { data: entries } = ids.length
              ? await adminClient.from('leaderboard_entries').select('*').in('user_id', ids)
              : { data: [] };
            const entryById = new Map((entries ?? []).map((e) => [e.user_id as string, e]));
            const users = (profiles ?? []).map((p) =>
              formatSupabaseAdminUserSummary(p, entryById.get(p.id as string), authById.get(p.id as string)),
            );
            sendJson(res, 200, { users, total: count ?? users.length, page, pageSize });
            return;
          }

          let query = adminClient
            .from('profiles')
            .select('*', { count: 'exact' })
            .order('created_at', { ascending: false });

          if (q) {
            query = query.or(`username.ilike.%${q}%,display_name.ilike.%${q}%`);
          }
          if (filter === 'banned') query = query.eq('is_banned', true);
          else if (filter === 'hidden') query = query.eq('leaderboard_hidden', true);
          else if (filter === 'active') query = query.eq('is_banned', false);

          const { data: profiles, count, error: pErr } = await query.range(from, to);
          if (pErr) {
            sendJson(res, 500, { error: `查询玩家列表失败：${pErr.message}` });
            return;
          }

          const ids = (profiles ?? []).map((p) => p.id as string);
          const [{ data: entries }, authResults] = await Promise.all([
            ids.length
              ? adminClient.from('leaderboard_entries').select('*').in('user_id', ids)
              : Promise.resolve({ data: [] as Record<string, any>[] }),
            Promise.all(
              ids.map(async (id) => {
                const { data } = await adminClient.auth.admin.getUserById(id);
                return [id, data?.user ?? null] as const;
              }),
            ),
          ]);

          const entryById = new Map((entries ?? []).map((e) => [e.user_id as string, e]));
          const authById = new Map(authResults);
          const users = (profiles ?? []).map((p) =>
            formatSupabaseAdminUserSummary(p, entryById.get(p.id as string), authById.get(p.id as string)),
          );
          sendJson(res, 200, { users, total: count ?? users.length, page, pageSize });
          return;
        }

        if (pathname === '/api/admin/audit-logs' && method === 'GET') {
          const page = Math.max(1, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
          const pageSize = Math.min(100, Math.max(5, Number.parseInt(url.searchParams.get('pageSize') ?? '30', 10) || 30));
          const from = (page - 1) * pageSize;
          const to = from + pageSize - 1;

          const { data, count, error } = await adminClient
            .from('admin_audit_logs')
            .select('*', { count: 'exact' })
            .order('created_at', { ascending: false })
            .range(from, to);

          if (error) {
            sendJson(res, 500, { error: `查询审计日志失败：${error.message}` });
            return;
          }
          sendJson(res, 200, { logs: data ?? [], total: count ?? 0, page, pageSize });
          return;
        }

        const userMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)(?:\/([^/]+))?$/);
        if (userMatch) {
          const targetId = userMatch[1];
          const action = userMatch[2] ?? '';
          if (!UUID_REGEX.test(targetId)) {
            sendJson(res, 400, { error: '无效的用户 ID 格式' });
            return;
          }

          if (!action && method === 'GET') {
            const [{ data: profile }, { data: entry }, { data: saveRow }, { data: authData }] = await Promise.all([
              adminClient.from('profiles').select('*').eq('id', targetId).maybeSingle(),
              adminClient.from('leaderboard_entries').select('*').eq('user_id', targetId).maybeSingle(),
              adminClient
                .from('player_saves')
                .select('save_version, revision, client_updated_at, updated_at, save_data')
                .eq('user_id', targetId)
                .maybeSingle(),
              adminClient.auth.admin.getUserById(targetId),
            ]);

            if (!profile) {
              sendJson(res, 404, { error: '未找到该用户' });
              return;
            }

            const summary = formatSupabaseAdminUserSummary(profile, entry ?? undefined, authData?.user ?? null);
            const collection = extractSafeCollectionFromSave(saveRow?.save_data);
            const saveMeta = saveRow
              ? {
                  saveVersion: saveRow.save_version,
                  revision: saveRow.revision,
                  clientUpdatedAt: saveRow.client_updated_at,
                  updatedAt: saveRow.updated_at,
                  sizeBytes: Buffer.byteLength(JSON.stringify(saveRow.save_data ?? {}), 'utf8'),
                  keysCount: collection.keys.length,
                  favoritesCount: collection.favorites.length,
                }
              : null;

            sendJson(res, 200, {
              user: summary,
              saveMeta,
              collection,
              giftStats: {
                sentTotal: 0,
                sentToday: 0,
                claimedReceived: 0,
                pendingReceived: 0,
                receivedToday: 0,
              },
            });
            return;
          }

          const { data: targetProfile } = await adminClient
            .from('profiles')
            .select('id, username, display_name, is_banned, leaderboard_hidden')
            .eq('id', targetId)
            .maybeSingle();

          if (!targetProfile) {
            sendJson(res, 404, { error: '未找到目标玩家' });
            return;
          }

          if (action === 'reset-password' && method === 'POST') {
            const parsed = await readJsonBody(req);
            if (!parsed.ok) {
              sendJson(res, parsed.status, { error: parsed.error });
              return;
            }
            const shouldGenerate = parsed.data.generate === true || !parsed.data.password;
            const nextPassword = shouldGenerate ? generateTempPassword(12) : String(parsed.data.password);
            const pCheck = validatePassword(nextPassword);
            if (!pCheck.ok) {
              sendJson(res, 400, { error: pCheck.error });
              return;
            }

            const { error: updateErr } = await adminClient.auth.admin.updateUserById(targetId, {
              password: pCheck.password,
            });
            if (updateErr) {
              sendJson(res, 500, { error: `重置密码失败：${updateErr.message}` });
              return;
            }

            await revokeSupabaseUserSessions(adminClient, targetId);

            await writeAuditLog(
              adminClient,
              admin,
              'reset_password',
              { id: targetId, username: targetProfile.username },
              { mode: shouldGenerate ? 'generated_temp_password' : 'manual_password' },
            );

            sendJson(res, 200, {
              ok: true,
              temporaryPassword: shouldGenerate ? pCheck.password : undefined,
            });
            return;
          }

          if (!action && method === 'PATCH') {
            const parsed = await readJsonBody(req);
            if (!parsed.ok) {
              sendJson(res, parsed.status, { error: parsed.error });
              return;
            }

            const profilePatch: Record<string, unknown> = {};
            const auditDetail: Record<string, unknown> = {};

            if (parsed.data.displayName !== undefined) {
              const dCheck = validateDisplayName(String(parsed.data.displayName));
              if (!dCheck.ok) {
                sendJson(res, 400, { error: dCheck.error });
                return;
              }
              profilePatch.display_name = dCheck.displayName;
              auditDetail.displayName = dCheck.displayName;
            }

            if (typeof parsed.data.leaderboardHidden === 'boolean') {
              profilePatch.leaderboard_hidden = parsed.data.leaderboardHidden;
              auditDetail.leaderboardHidden = parsed.data.leaderboardHidden;
            }

            if (parsed.data.role !== undefined) {
              const nextRole = parsed.data.role === 'admin' ? 'admin' : parsed.data.role === 'player' ? 'player' : null;
              if (!nextRole) {
                sendJson(res, 400, { error: '无效的角色值（仅支持 admin 或 player）' });
                return;
              }
              if (targetId === admin.id && nextRole !== 'admin') {
                sendJson(res, 400, { error: '不能撤销当前登录管理员自身的权限' });
                return;
              }
              const { data: existingAuth } = await adminClient.auth.admin.getUserById(targetId);
              const { error: roleErr } = await adminClient.auth.admin.updateUserById(targetId, {
                app_metadata: { ...(existingAuth?.user?.app_metadata ?? {}), role: nextRole },
              });
              if (roleErr) {
                sendJson(res, 500, { error: `更新角色失败：${roleErr.message}` });
                return;
              }
              if (nextRole === 'admin') {
                profilePatch.leaderboard_hidden = true;
                await adminClient.from('leaderboard_entries').delete().eq('user_id', targetId);
              }
              auditDetail.role = nextRole;
            }

            if (Object.keys(profilePatch).length > 0) {
              const { error: pErr } = await adminClient
                .from('profiles')
                .update(profilePatch)
                .eq('id', targetId);
              if (pErr) {
                sendJson(res, 500, { error: `更新资料失败：${pErr.message}` });
                return;
              }
            }

            await writeAuditLog(
              adminClient,
              admin,
              'update_user',
              { id: targetId, username: targetProfile.username },
              auditDetail,
            );
            sendJson(res, 200, { ok: true });
            return;
          }

          if (action === 'ban' && method === 'POST') {
            const parsed = await readJsonBody(req);
            if (!parsed.ok) {
              sendJson(res, parsed.status, { error: parsed.error });
              return;
            }
            const banned = parsed.data.banned === true;
            const reason = typeof parsed.data.reason === 'string' ? parsed.data.reason.trim().slice(0, 200) : '';

            if (targetId === admin.id && banned) {
              sendJson(res, 400, { error: '不能封禁当前登录管理员自身' });
              return;
            }

            const { error: banErr } = await adminClient.auth.admin.updateUserById(targetId, {
              ban_duration: banned ? '876000h' : 'none',
            });
            if (banErr) {
              sendJson(res, 500, { error: `更新封禁状态失败：${banErr.message}` });
              return;
            }

            const { error: pErr } = await adminClient
              .from('profiles')
              .update({ is_banned: banned })
              .eq('id', targetId);
            if (pErr) {
              sendJson(res, 500, { error: `同步封禁标记失败：${pErr.message}` });
              return;
            }

            if (banned) {
              await revokeSupabaseUserSessions(adminClient, targetId);
            }

            await writeAuditLog(
              adminClient,
              admin,
              banned ? 'ban_user' : 'unban_user',
              { id: targetId, username: targetProfile.username },
              reason ? { reason } : {},
            );
            sendJson(res, 200, { ok: true, banned });
            return;
          }

          if (action === 'reset-progress' && method === 'POST') {
            const parsed = await readJsonBody(req);
            if (!parsed.ok) {
              sendJson(res, parsed.status, { error: parsed.error });
              return;
            }
            const clearLeaderboard = parsed.data.clearLeaderboard !== false;
            const clearSave = parsed.data.clearSave === true;

            if (clearLeaderboard) {
              const { error } = await adminClient.from('leaderboard_entries').delete().eq('user_id', targetId);
              if (error) {
                sendJson(res, 500, { error: `清空榜单记录失败：${error.message}` });
                return;
              }
            }
            if (clearSave) {
              const { error } = await adminClient.from('player_saves').delete().eq('user_id', targetId);
              if (error) {
                sendJson(res, 500, { error: `清空云端存档失败：${error.message}` });
                return;
              }
            }

            await writeAuditLog(
              adminClient,
              admin,
              'reset_progress',
              { id: targetId, username: targetProfile.username },
              { clearLeaderboard, clearSave },
            );
            sendJson(res, 200, { ok: true });
            return;
          }

          if (!action && method === 'DELETE') {
            if (targetId === admin.id) {
              sendJson(res, 400, { error: '不能删除当前登录管理员自身' });
              return;
            }

            await revokeSupabaseUserSessions(adminClient, targetId);

            const { error: delErr } = await adminClient.auth.admin.deleteUser(targetId);
            if (delErr) {
              sendJson(res, 500, { error: `删除账号失败：${delErr.message}` });
              return;
            }

            await writeAuditLog(
              adminClient,
              admin,
              'delete_user',
              { id: targetId, username: targetProfile.username },
              {},
            );
            sendJson(res, 200, { ok: true });
            return;
          }
        }

        sendJson(res, 404, { error: '未找到管理接口' });
        return;
      }

      // 6. Unknown API path
      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'API Not Found' });
        return;
      }

      // 7. Static asset hosting (dist/ with /admin multi-page & SPA fallback)
      if (method !== 'GET' && method !== 'HEAD') {
        applySecurityHeaders(res, supabaseOrigin);
        res.statusCode = 405;
        res.setHeader('Allow', 'GET, HEAD');
        res.setHeader('Cache-Control', 'no-store');
        res.end('Method Not Allowed');
        return;
      }
      await serveStaticFile(req, res, cfg.staticDir, pathname, supabaseOrigin);
    } catch (err) {
      console.error('[gachalab] Unhandled server error:', err);
      if (!res.headersSent) {
        sendJson(res, 500, { error: '服务器内部错误' });
      }
    }
  };

  return Object.assign(handler, {
    close: () => {
      realtimeHub?.closeAll();
      sqliteStore?.close();
    },
  });
}
