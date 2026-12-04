import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  LUCK_MIN_CARDS,
  computeCompositeScore,
  type LeaderboardBoardId,
} from '../src/core/leaderboardFormula.js';
import { generateRandomAvatarSeed, normalizeAvatarKey } from '../src/core/pixelAvatar.js';
import { hashPassword, signSessionToken, verifyPassword, verifySessionToken } from './sqliteAuth.js';

export interface SqliteUserRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  role: 'player' | 'admin';
  avatar_card_key: string | null;
  bio: string;
  archive_public: number;
  accept_gifts: number;
  is_banned: number;
  leaderboard_hidden: number;
  token_version: number;
  created_at: string;
  updated_at: string;
  last_sign_in_at: string | null;
}

export interface GiftLimits {
  dailySendLimit: number;
  dailyReceiveLimit: number;
}

export interface GiftQuotaDto {
  day: string;
  sentToday: number;
  sendLimit: number;
  receivedToday: number;
  receiveLimit: number;
  pendingCount: number;
}

export interface GiftItemDto {
  id: string;
  senderId: string;
  senderUsername: string;
  senderDisplayName: string;
  senderAvatarCardKey: string | null;
  recipientId: string;
  recipientUsername: string;
  recipientDisplayName: string;
  recipientAvatarCardKey: string | null;
  cardKey: string;
  cardWish: number;
  cardName: string;
  cardTier: number;
  cardScore: number;
  message: string;
  status: 'pending' | 'claimed' | 'declined' | 'cancelled';
  sendDay: string;
  claimDay: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface SendGiftInput {
  recipientId: string;
  cardKey: string;
  cardWish?: number;
  cardName: string;
  cardTier: number;
  cardScore: number;
  message?: string;
}

export interface SqliteLeaderboardInput {
  level: number;
  totalCards: number;
  historicalUnique: number;
  draws: number;
  chronicles: number;
  urCount: number;
  ssrCount: number;
  srCount: number;
  litRegions: number;
  nationsCount: number;
  timeSpanYears: number;
  topCardScore: number;
  topCardTier: number;
  topCardKey: string | null;
  topCardName: string | null;
  luckRateBp: number;
  luckTitle: string;
}

export interface PublicUserDto {
  id: string;
  username: string;
  displayName: string;
  avatarCardKey: string | null;
  bio: string;
  archivePublic: boolean;
  acceptGifts: boolean;
  isBanned: boolean;
  leaderboardHidden: boolean;
  role: 'player' | 'admin';
  createdAt: string;
}

const CARD_KEY_REGEX = /^\d+:\d+$/;

function utcDayKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function toPublicUser(row: SqliteUserRow): PublicUserDto {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarCardKey: row.avatar_card_key,
    bio: typeof row.bio === 'string' ? row.bio : '',
    archivePublic: row.archive_public === undefined ? true : Boolean(row.archive_public),
    acceptGifts: row.accept_gifts === undefined ? true : Boolean(row.accept_gifts),
    isBanned: Boolean(row.is_banned),
    leaderboardHidden: Boolean(row.leaderboard_hidden),
    role: row.role === 'admin' ? 'admin' : 'player',
    createdAt: row.created_at,
  };
}

function formatGiftRow(raw: Record<string, any>): GiftItemDto {
  return {
    id: String(raw.id),
    senderId: String(raw.sender_id),
    senderUsername: String(raw.sender_username ?? ''),
    senderDisplayName: String(raw.sender_display_name ?? raw.sender_username ?? '玩家'),
    senderAvatarCardKey: (raw.sender_avatar_card_key as string | null) ?? null,
    recipientId: String(raw.recipient_id),
    recipientUsername: String(raw.recipient_username ?? ''),
    recipientDisplayName: String(raw.recipient_display_name ?? raw.recipient_username ?? '玩家'),
    recipientAvatarCardKey: (raw.recipient_avatar_card_key as string | null) ?? null,
    cardKey: String(raw.card_key),
    cardWish: Number(raw.card_wish ?? 0),
    cardName: String(raw.card_name ?? ''),
    cardTier: clampInt(raw.card_tier, 0, 4, 0),
    cardScore: clampInt(raw.card_score, 0, 500, 0),
    message: String(raw.message ?? ''),
    status: (raw.status as GiftItemDto['status']) ?? 'pending',
    sendDay: String(raw.send_day ?? ''),
    claimDay: (raw.claim_day as string | null) ?? null,
    createdAt: String(raw.created_at ?? ''),
    resolvedAt: (raw.resolved_at as string | null) ?? null,
  };
}

function extractSafeCollection(rawSaveData: unknown): {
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

export interface LeaderboardTaskQueryInput {
  day: string;
  birthdayIds: number[] | null;
  dailyGoals: number[] | null;
}

export interface LeaderboardTaskProgressDto {
  day: string;
  birthdayDone: number;
  birthdayTotal: number;
  birthdayComplete: boolean;
  dailyDone: number;
  dailyTotal: number;
  dailyBonus: boolean;
  dailyComplete: boolean;
}

function computeTaskProgressFromSave(
  rawSaveJson: unknown,
  taskQuery?: LeaderboardTaskQueryInput,
): LeaderboardTaskProgressDto {
  const day = taskQuery?.day || utcDayKey();
  const birthdayIds = taskQuery?.birthdayIds ?? [];
  const birthdayTotal = birthdayIds.length;
  const dailyTotal = 3;

  let parsed: Record<string, unknown> | null = null;
  if (typeof rawSaveJson === 'string' && rawSaveJson) {
    try {
      const candidate = JSON.parse(rawSaveJson);
      if (candidate && typeof candidate === 'object') parsed = candidate as Record<string, unknown>;
    } catch {}
  }

  let birthdayDone = 0;
  if (parsed && birthdayTotal > 0 && Array.isArray(parsed.keys)) {
    const target = new Set(birthdayIds);
    const matched = new Set<number>();
    for (const k of parsed.keys) {
      if (typeof k !== 'string') continue;
      const colon = k.indexOf(':');
      const id = Number.parseInt(colon === -1 ? k : k.slice(0, colon), 10);
      if (target.has(id)) matched.add(id);
    }
    birthdayDone = matched.size;
  }
  const birthdayComplete = birthdayTotal > 0 && birthdayDone >= birthdayTotal;

  let dailyDone = 0;
  let dailyBonus = false;
  const dailyRaw = parsed?.daily;
  if (dailyRaw && typeof dailyRaw === 'object') {
    const d = dailyRaw as Record<string, unknown>;
    if (d.day === day) {
      dailyBonus = Boolean(d.bonus);
      if (dailyBonus) {
        dailyDone = dailyTotal;
      } else if (taskQuery?.dailyGoals && taskQuery.dailyGoals.length === dailyTotal && Array.isArray(d.progress)) {
        dailyDone = taskQuery.dailyGoals.filter((goal, i) => Number(d.progress![i] ?? 0) >= goal).length;
      } else if (Array.isArray(d.claimed)) {
        dailyDone = d.claimed.slice(0, dailyTotal).filter(Boolean).length;
      }
    }
  }
  const dailyComplete = dailyBonus || dailyDone >= dailyTotal;

  return {
    day,
    birthdayDone,
    birthdayTotal,
    birthdayComplete,
    dailyDone,
    dailyTotal,
    dailyBonus,
    dailyComplete,
  };
}

function formatLeaderboardRow(raw: Record<string, any>, taskQuery?: LeaderboardTaskQueryInput) {
  return {
    userId: String(raw.user_id),
    username: String(raw.username ?? ''),
    displayName: String(raw.display_name ?? raw.username ?? '玩家'),
    avatarCardKey: (raw.avatar_card_key as string | null) ?? null,
    level: Number(raw.level ?? 1),
    totalCards: Number(raw.total_cards ?? 0),
    historicalUnique: Number(raw.historical_unique ?? 0),
    draws: Number(raw.draws ?? 0),
    chronicles: Number(raw.chronicles ?? 0),
    urCount: Number(raw.ur_count ?? 0),
    ssrCount: Number(raw.ssr_count ?? 0),
    srCount: Number(raw.sr_count ?? 0),
    litRegions: Number(raw.lit_regions ?? 0),
    nationsCount: Number(raw.nations_count ?? 0),
    timeSpanYears: Number(raw.time_span_years ?? 0),
    topCardScore: Number(raw.top_card_score ?? 0),
    topCardTier: Number(raw.top_card_tier ?? 0),
    topCardKey: (raw.top_card_key as string | null) ?? null,
    topCardName: (raw.top_card_name as string | null) ?? null,
    luckRateBp: Number(raw.luck_rate_bp ?? 0),
    luckTitle: String(raw.luck_title ?? '初入史册'),
    compositeScore: Number(raw.composite_score ?? 0),
    updatedAt: String(raw.updated_at ?? ''),
    tasks: computeTaskProgressFromSave(raw.save_data, taskQuery),
  };
}

function formatAdminUser(u: SqliteUserRow, e: Record<string, any> | undefined) {
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    avatarCardKey: u.avatar_card_key,
    bio: typeof u.bio === 'string' ? u.bio : '',
    archivePublic: u.archive_public === undefined ? true : Boolean(u.archive_public),
    acceptGifts: u.accept_gifts === undefined ? true : Boolean(u.accept_gifts),
    isBanned: Boolean(u.is_banned),
    leaderboardHidden: Boolean(u.leaderboard_hidden),
    role: u.role === 'admin' ? 'admin' : 'player',
    createdAt: u.created_at,
    updatedAt: u.updated_at,
    lastSignInAt: u.last_sign_in_at,
    stats: e
      ? {
          level: Number(e.level ?? 1),
          totalCards: Number(e.total_cards ?? 0),
          historicalUnique: Number(e.historical_unique ?? 0),
          draws: Number(e.draws ?? 0),
          chronicles: Number(e.chronicles ?? 0),
          urCount: Number(e.ur_count ?? 0),
          ssrCount: Number(e.ssr_count ?? 0),
          srCount: Number(e.sr_count ?? 0),
          litRegions: Number(e.lit_regions ?? 0),
          nationsCount: Number(e.nations_count ?? 0),
          timeSpanYears: Number(e.time_span_years ?? 0),
          topCardScore: Number(e.top_card_score ?? 0),
          topCardTier: Number(e.top_card_tier ?? 0),
          topCardKey: (e.top_card_key as string | null) ?? null,
          topCardName: (e.top_card_name as string | null) ?? null,
          luckRateBp: Number(e.luck_rate_bp ?? 0),
          luckTitle: String(e.luck_title ?? '初入史册'),
          compositeScore: Number(e.composite_score ?? 0),
          updatedAt: String(e.updated_at ?? ''),
        }
      : null,
  };
}

export class SqliteStore {
  readonly db: DatabaseSync;
  readonly dbPath: string;
  private readonly jwtSecret: string;

  constructor(dbPath: string, explicitSecret?: string | null) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
    `);
    this.initSchema();
    this.jwtSecret = this.resolveJwtSecret(explicitSecret);
  }

  close(): void {
    this.db.close();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS app_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'player',
        avatar_card_key TEXT,
        bio TEXT NOT NULL DEFAULT '',
        archive_public INTEGER NOT NULL DEFAULT 1,
        accept_gifts INTEGER NOT NULL DEFAULT 1,
        is_banned INTEGER NOT NULL DEFAULT 0,
        leaderboard_hidden INTEGER NOT NULL DEFAULT 0,
        token_version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_sign_in_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_users_created_at ON users (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_users_moderation ON users (is_banned, leaderboard_hidden);

      CREATE TABLE IF NOT EXISTS card_gifts (
        id TEXT PRIMARY KEY,
        sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        card_key TEXT NOT NULL,
        card_wish INTEGER NOT NULL DEFAULT 0,
        card_name TEXT NOT NULL,
        card_tier INTEGER NOT NULL DEFAULT 0,
        card_score INTEGER NOT NULL DEFAULT 0,
        message TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending',
        send_day TEXT NOT NULL,
        claim_day TEXT,
        created_at TEXT NOT NULL,
        resolved_at TEXT,
        CHECK (sender_id <> recipient_id),
        CHECK (status IN ('pending', 'claimed', 'declined', 'cancelled'))
      );

      CREATE INDEX IF NOT EXISTS idx_gifts_recipient_status
        ON card_gifts (recipient_id, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_gifts_sender_created
        ON card_gifts (sender_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_gifts_sender_day
        ON card_gifts (sender_id, send_day, status);
      CREATE INDEX IF NOT EXISTS idx_gifts_recipient_day
        ON card_gifts (recipient_id, claim_day, status);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_gifts_pending_unique
        ON card_gifts (recipient_id, card_key) WHERE status = 'pending';

      CREATE TABLE IF NOT EXISTS player_saves (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        save_data TEXT NOT NULL,
        save_version INTEGER NOT NULL DEFAULT 2,
        revision INTEGER NOT NULL DEFAULT 1,
        client_updated_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS leaderboard_entries (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        level INTEGER NOT NULL DEFAULT 1,
        total_cards INTEGER NOT NULL DEFAULT 0,
        historical_unique INTEGER NOT NULL DEFAULT 0,
        draws INTEGER NOT NULL DEFAULT 0,
        chronicles INTEGER NOT NULL DEFAULT 0,
        ur_count INTEGER NOT NULL DEFAULT 0,
        ssr_count INTEGER NOT NULL DEFAULT 0,
        sr_count INTEGER NOT NULL DEFAULT 0,
        lit_regions INTEGER NOT NULL DEFAULT 0,
        nations_count INTEGER NOT NULL DEFAULT 0,
        time_span_years INTEGER NOT NULL DEFAULT 0,
        top_card_score INTEGER NOT NULL DEFAULT 0,
        top_card_tier INTEGER NOT NULL DEFAULT 0,
        top_card_key TEXT,
        top_card_name TEXT,
        luck_rate_bp INTEGER NOT NULL DEFAULT 0,
        luck_title TEXT NOT NULL DEFAULT '初入史册',
        composite_score INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_lb_composite
        ON leaderboard_entries (composite_score DESC, level DESC, total_cards DESC, updated_at ASC);
      CREATE INDEX IF NOT EXISTS idx_lb_cards
        ON leaderboard_entries (total_cards DESC, level DESC, composite_score DESC);
      CREATE INDEX IF NOT EXISTS idx_lb_famous
        ON leaderboard_entries (historical_unique DESC, ur_count DESC, composite_score DESC);
      CREATE INDEX IF NOT EXISTS idx_lb_top_card
        ON leaderboard_entries (top_card_score DESC, top_card_tier DESC, composite_score DESC);
      CREATE INDEX IF NOT EXISTS idx_lb_luck_eligible
        ON leaderboard_entries (luck_rate_bp DESC, ur_count DESC, total_cards DESC)
        WHERE total_cards >= ${LUCK_MIN_CARDS};

      CREATE TABLE IF NOT EXISTS admin_audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        admin_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        admin_username TEXT NOT NULL,
        action TEXT NOT NULL,
        target_user_id TEXT,
        target_username TEXT,
        detail TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_audit_created_at ON admin_audit_logs (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_target ON admin_audit_logs (target_user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_admin ON admin_audit_logs (admin_user_id);

      CREATE TABLE IF NOT EXISTS traffic_hourly (
        hour_key TEXT PRIMARY KEY,
        page_views INTEGER NOT NULL DEFAULT 0,
        api_requests INTEGER NOT NULL DEFAULT 0,
        admin_requests INTEGER NOT NULL DEFAULT 0,
        error_4xx INTEGER NOT NULL DEFAULT 0,
        error_5xx INTEGER NOT NULL DEFAULT 0,
        latency_sum_ms INTEGER NOT NULL DEFAULT 0,
        latency_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS traffic_visitors (
        day_key TEXT NOT NULL,
        visitor_hash TEXT NOT NULL,
        is_authed INTEGER NOT NULL DEFAULT 0,
        first_seen TEXT NOT NULL,
        last_seen TEXT NOT NULL,
        hits INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (day_key, visitor_hash)
      );
      CREATE INDEX IF NOT EXISTS idx_traffic_visitors_day ON traffic_visitors (day_key);

      CREATE TABLE IF NOT EXISTS traffic_routes (
        day_key TEXT NOT NULL,
        route TEXT NOT NULL,
        hits INTEGER NOT NULL DEFAULT 0,
        errors INTEGER NOT NULL DEFAULT 0,
        latency_sum_ms INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day_key, route)
      );
      CREATE INDEX IF NOT EXISTS idx_traffic_routes_day ON traffic_routes (day_key, hits DESC);

      CREATE TABLE IF NOT EXISTS online_daily_peaks (
        day_key TEXT PRIMARY KEY,
        peak_users INTEGER NOT NULL DEFAULT 0,
        peak_connections INTEGER NOT NULL DEFAULT 0,
        peak_at TEXT NOT NULL
      );
    `);

    // Prune traffic telemetry older than 30 days on startup so DB remains compact
    const cutoffDay = utcDayKey(new Date(Date.now() - 30 * 86_400_000));
    const cutoffHour = `${cutoffDay}T00`;
    try {
      this.db.prepare(`DELETE FROM traffic_hourly WHERE hour_key < ?`).run(cutoffHour);
      this.db.prepare(`DELETE FROM traffic_visitors WHERE day_key < ?`).run(cutoffDay);
      this.db.prepare(`DELETE FROM traffic_routes WHERE day_key < ?`).run(cutoffDay);
      this.db.prepare(`DELETE FROM online_daily_peaks WHERE day_key < ?`).run(cutoffDay);
    } catch {}

    // Backfill newly added social columns for pre-existing SQLite databases
    const cols = this.db.prepare(`PRAGMA table_info(users)`).all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    if (!colNames.has('bio')) {
      this.db.exec(`ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT ''`);
    }
    if (!colNames.has('archive_public')) {
      this.db.exec(`ALTER TABLE users ADD COLUMN archive_public INTEGER NOT NULL DEFAULT 1`);
    }
    if (!colNames.has('accept_gifts')) {
      this.db.exec(`ALTER TABLE users ADD COLUMN accept_gifts INTEGER NOT NULL DEFAULT 1`);
    }

    // Administrators do not participate in the game leaderboard
    this.db.exec(`DELETE FROM leaderboard_entries WHERE user_id IN (SELECT id FROM users WHERE role = 'admin')`);
  }

  private resolveJwtSecret(explicitSecret?: string | null): string {
    if (explicitSecret && explicitSecret.trim().length >= 16) {
      return explicitSecret.trim();
    }
    const row = this.db.prepare(`SELECT value FROM app_meta WHERE key = 'jwt_secret'`).get() as
      | { value: string }
      | undefined;
    if (row?.value) return row.value;
    const generated = crypto.randomBytes(32).toString('hex');
    this.db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('jwt_secret', ?)`).run(generated);
    return generated;
  }

  /* ---------------- Player Auth ---------------- */

  registerUser(
    username: string,
    password: string,
    displayName: string,
    bootstrapAdminUsernames: string[],
    avatarCardKey?: string | null,
  ): { ok: true; token: string; user: PublicUserDto } | { ok: false; status: number; error: string } {
    const existing = this.db.prepare(`SELECT id FROM users WHERE username = ?`).get(username);
    if (existing) {
      return { ok: false, status: 409, error: '该用户名已被占用，请更换一个用户名' };
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const role: 'player' | 'admin' = bootstrapAdminUsernames.includes(username) ? 'admin' : 'player';
    const pwHash = hashPassword(password);
    const resolvedAvatar = normalizeAvatarKey(avatarCardKey) ?? generateRandomAvatarSeed();

    this.db
      .prepare(
        `INSERT INTO users (id, username, display_name, password_hash, role, avatar_card_key, created_at, updated_at, last_sign_in_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, username, displayName, pwHash, role, resolvedAvatar, now, now, now);

    const row = this.db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as unknown as SqliteUserRow;
    const token = signSessionToken(row.id, row.token_version, this.jwtSecret);
    return { ok: true, token, user: toPublicUser(row) };
  }

  loginUser(
    username: string,
    password: string,
    bootstrapAdminUsernames: string[],
  ): { ok: true; token: string; user: PublicUserDto } | { ok: false; status: number; error: string } {
    const row = this.db.prepare(`SELECT * FROM users WHERE username = ?`).get(username) as unknown as
      | SqliteUserRow
      | undefined;

    if (!row || !verifyPassword(password, row.password_hash)) {
      return { ok: false, status: 401, error: '用户名或密码错误' };
    }
    if (row.is_banned) {
      return { ok: false, status: 403, error: '该账号已被管理员封禁' };
    }

    const now = new Date().toISOString();
    let role = row.role;
    if (role !== 'admin' && bootstrapAdminUsernames.includes(row.username)) {
      role = 'admin';
      this.db
        .prepare(`UPDATE users SET role = 'admin', last_sign_in_at = ?, updated_at = ? WHERE id = ?`)
        .run(now, now, row.id);
      this.db.prepare(`DELETE FROM leaderboard_entries WHERE user_id = ?`).run(row.id);
    } else {
      this.db.prepare(`UPDATE users SET last_sign_in_at = ? WHERE id = ?`).run(now, row.id);
    }

    const updated = { ...row, role, last_sign_in_at: now };
    const token = signSessionToken(updated.id, updated.token_version, this.jwtSecret);
    return { ok: true, token, user: toPublicUser(updated) };
  }

  verifyAuthToken(
    token: string | null,
    bootstrapAdminUsernames: string[] = [],
  ): { ok: true; user: SqliteUserRow } | { ok: false; status: number; error: string } {
    if (!token) return { ok: false, status: 401, error: '未提供身份凭证，请先登录' };
    const payload = verifySessionToken(token, this.jwtSecret);
    if (!payload) return { ok: false, status: 401, error: '登录凭证无效或已过期，请重新登录' };

    const row = this.db.prepare(`SELECT * FROM users WHERE id = ?`).get(payload.sub) as unknown as
      | SqliteUserRow
      | undefined;
    if (!row || row.token_version !== payload.ver) {
      return { ok: false, status: 401, error: '登录会话已失效，请重新登录' };
    }
    if (row.is_banned) {
      return { ok: false, status: 403, error: '该账号已被封禁' };
    }

    if (row.role !== 'admin' && bootstrapAdminUsernames.includes(row.username)) {
      const now = new Date().toISOString();
      this.db.prepare(`UPDATE users SET role = 'admin', updated_at = ? WHERE id = ?`).run(now, row.id);
      this.db.prepare(`DELETE FROM leaderboard_entries WHERE user_id = ?`).run(row.id);
      row.role = 'admin';
    }

    return { ok: true, user: row };
  }

  updateSelfProfile(
    userId: string,
    patch: {
      displayName?: string;
      avatarCardKey?: string | null;
      bio?: string;
      archivePublic?: boolean;
      acceptGifts?: boolean;
    },
  ): PublicUserDto | null {
    const row = this.db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as unknown as
      | SqliteUserRow
      | undefined;
    if (!row) return null;
    const now = new Date().toISOString();
    const displayName = patch.displayName !== undefined ? patch.displayName : row.display_name;
    const avatarCardKey = patch.avatarCardKey !== undefined ? patch.avatarCardKey : row.avatar_card_key;
    const bio = patch.bio !== undefined ? patch.bio.trim().slice(0, 120) : (row.bio ?? '');
    const archivePublic =
      patch.archivePublic !== undefined ? (patch.archivePublic ? 1 : 0) : (row.archive_public ?? 1);
    const acceptGifts = patch.acceptGifts !== undefined ? (patch.acceptGifts ? 1 : 0) : (row.accept_gifts ?? 1);
    this.db
      .prepare(
        `UPDATE users
         SET display_name = ?, avatar_card_key = ?, bio = ?, archive_public = ?, accept_gifts = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(displayName, avatarCardKey, bio, archivePublic, acceptGifts, now, userId);
    const fresh = this.db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as unknown as SqliteUserRow;
    return toPublicUser(fresh);
  }

  changeSelfPassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): { ok: true; token: string } | { ok: false; status: number; error: string } {
    const row = this.db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as unknown as
      | SqliteUserRow
      | undefined;
    if (!row) return { ok: false, status: 404, error: '用户不存在' };
    if (!verifyPassword(currentPassword, row.password_hash)) {
      return { ok: false, status: 400, error: '当前密码验证失败' };
    }
    const nextVersion = row.token_version + 1;
    const now = new Date().toISOString();
    this.db
      .prepare(`UPDATE users SET password_hash = ?, token_version = ?, updated_at = ? WHERE id = ?`)
      .run(hashPassword(newPassword), nextVersion, now, userId);
    return { ok: true, token: signSessionToken(row.id, nextVersion, this.jwtSecret) };
  }

  /* ---------------- Cloud Save & Leaderboard ---------------- */

  getPlayerSave(userId: string): { saveData: unknown; revision: number; updatedAt: string } | null {
    const row = this.db
      .prepare(`SELECT save_data, revision, updated_at FROM player_saves WHERE user_id = ?`)
      .get(userId) as { save_data: string; revision: number; updated_at: string } | undefined;
    if (!row) return null;
    try {
      return {
        saveData: JSON.parse(row.save_data),
        revision: Number(row.revision ?? 1),
        updatedAt: row.updated_at,
      };
    } catch {
      return null;
    }
  }

  upsertPlayerSaveAndLeaderboard(
    userId: string,
    saveData: Record<string, unknown>,
    clientUpdatedAt: string,
    lb?: Partial<SqliteLeaderboardInput> | null,
  ): { ok: true; updatedAt: string; revision: number } | { ok: false; status: number; error: string } {
    const serialized = JSON.stringify(saveData);
    if (Buffer.byteLength(serialized, 'utf8') > 2 * 1024 * 1024) {
      return { ok: false, status: 413, error: '存档体积超过 2MB 上限' };
    }

    const now = new Date().toISOString();
    const userRow = this.db.prepare(`SELECT role FROM users WHERE id = ?`).get(userId) as
      | { role: string }
      | undefined;
    const isAdminAccount = userRow?.role === 'admin';
    const existing = this.db.prepare(`SELECT revision FROM player_saves WHERE user_id = ?`).get(userId) as
      | { revision: number }
      | undefined;
    const revision = existing ? Number(existing.revision) + 1 : 1;

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `INSERT INTO player_saves (user_id, save_data, save_version, revision, client_updated_at, updated_at)
           VALUES (?, ?, 2, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             save_data = excluded.save_data,
             save_version = excluded.save_version,
             revision = excluded.revision,
             client_updated_at = excluded.client_updated_at,
             updated_at = excluded.updated_at`,
        )
        .run(userId, serialized, revision, clientUpdatedAt || now, now);

      if (isAdminAccount) {
        this.db.prepare(`DELETE FROM leaderboard_entries WHERE user_id = ?`).run(userId);
      } else if (lb) {
        const level = clampInt(lb.level, 1, 100_000, 1);
        const totalCards = clampInt(lb.totalCards, 0, 500_000, 0);
        const historicalUnique = clampInt(lb.historicalUnique, 0, totalCards, 0);
        const draws = clampInt(lb.draws, 0, 10_000_000, 0);
        const chronicles = clampInt(lb.chronicles, 0, 10_000_000, 0);
        const urCount = clampInt(lb.urCount, 0, totalCards, 0);
        const ssrCount = clampInt(lb.ssrCount, 0, Math.max(0, totalCards - urCount), 0);
        const srCount = clampInt(lb.srCount, 0, Math.max(0, totalCards - urCount - ssrCount), 0);
        const litRegions = clampInt(lb.litRegions, 0, 20, 0);
        const nationsCount = clampInt(lb.nationsCount, 0, 1000, 0);
        const timeSpanYears = clampInt(lb.timeSpanYears, 0, 500_000, 0);
        const topCardScore = clampInt(lb.topCardScore, 0, 500, 0);
        const topCardTier = clampInt(lb.topCardTier, 0, 4, 0);
        const topCardKey = typeof lb.topCardKey === 'string' ? lb.topCardKey.slice(0, 48) : null;
        const topCardName = typeof lb.topCardName === 'string' ? lb.topCardName.slice(0, 40) : null;
        const luckRateBp = clampInt(lb.luckRateBp, 0, 10_000, 0);
        const luckTitle =
          typeof lb.luckTitle === 'string' && lb.luckTitle.trim() ? lb.luckTitle.trim().slice(0, 32) : '初入史册';

        const compositeScore = computeCompositeScore({
          level,
          totalCards,
          historicalUnique,
          urCount,
          ssrCount,
          srCount,
          litRegions,
          nationsCount,
          topCardScore,
        });

        this.db
          .prepare(
            `INSERT INTO leaderboard_entries (
               user_id, level, total_cards, historical_unique, draws, chronicles,
               ur_count, ssr_count, sr_count, lit_regions, nations_count, time_span_years,
               top_card_score, top_card_tier, top_card_key, top_card_name,
               luck_rate_bp, luck_title, composite_score, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET
               level = excluded.level,
               total_cards = excluded.total_cards,
               historical_unique = excluded.historical_unique,
               draws = excluded.draws,
               chronicles = excluded.chronicles,
               ur_count = excluded.ur_count,
               ssr_count = excluded.ssr_count,
               sr_count = excluded.sr_count,
               lit_regions = excluded.lit_regions,
               nations_count = excluded.nations_count,
               time_span_years = excluded.time_span_years,
               top_card_score = excluded.top_card_score,
               top_card_tier = excluded.top_card_tier,
               top_card_key = excluded.top_card_key,
               top_card_name = excluded.top_card_name,
               luck_rate_bp = excluded.luck_rate_bp,
               luck_title = excluded.luck_title,
               composite_score = excluded.composite_score,
               updated_at = excluded.updated_at`,
          )
          .run(
            userId,
            level,
            totalCards,
            historicalUnique,
            draws,
            chronicles,
            urCount,
            ssrCount,
            srCount,
            litRegions,
            nationsCount,
            timeSpanYears,
            topCardScore,
            topCardTier,
            topCardKey,
            topCardName,
            luckRateBp,
            luckTitle,
            compositeScore,
            now,
          );
      }

      this.db.exec('COMMIT');
      return { ok: true, updatedAt: now, revision };
    } catch (err) {
      this.db.exec('ROLLBACK');
      return { ok: false, status: 500, error: `写入 SQLite 失败：${(err as Error).message}` };
    }
  }

  getLeaderboard(
    board: LeaderboardBoardId,
    limit = 50,
    offset = 0,
    taskQuery?: LeaderboardTaskQueryInput,
  ) {
    const safeLimit = Math.min(100, Math.max(1, Math.trunc(limit)));
    const safeOffset = Math.max(0, Math.trunc(offset));

    let extraWhere = '';
    let orderBy = 'e.composite_score DESC, e.level DESC, e.total_cards DESC, e.updated_at ASC';
    if (board === 'cards') {
      orderBy = 'e.total_cards DESC, e.level DESC, e.composite_score DESC';
    } else if (board === 'famous') {
      orderBy = 'e.historical_unique DESC, e.ur_count DESC, e.composite_score DESC';
    } else if (board === 'topCard') {
      extraWhere = 'AND e.top_card_score > 0';
      orderBy = 'e.top_card_score DESC, e.top_card_tier DESC, e.composite_score DESC';
    } else if (board === 'luck') {
      extraWhere = `AND e.total_cards >= ${LUCK_MIN_CARDS}`;
      orderBy = 'e.luck_rate_bp DESC, e.ur_count DESC, e.total_cards DESC';
    }

    const totalRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM leaderboard_entries e
         JOIN users u ON u.id = e.user_id
         WHERE u.role <> 'admin' AND u.is_banned = 0 AND u.leaderboard_hidden = 0 ${extraWhere}`,
      )
      .get() as { cnt: number };

    const rows = this.db
      .prepare(
        `SELECT e.*, u.username, u.display_name, u.avatar_card_key, s.save_data
         FROM leaderboard_entries e
         JOIN users u ON u.id = e.user_id
         LEFT JOIN player_saves s ON s.user_id = e.user_id
         WHERE u.role <> 'admin' AND u.is_banned = 0 AND u.leaderboard_hidden = 0 ${extraWhere}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`,
      )
      .all(safeLimit, safeOffset) as Array<Record<string, any>>;

    return {
      rows: rows.map((row) => formatLeaderboardRow(row, taskQuery)),
      total: Number(totalRow?.cnt ?? 0),
    };
  }

  getMyRank(board: LeaderboardBoardId, userId: string, taskQuery?: LeaderboardTaskQueryInput) {
    const own = this.db
      .prepare(
        `SELECT e.*, u.username, u.display_name, u.avatar_card_key, s.save_data
         FROM leaderboard_entries e
         JOIN users u ON u.id = e.user_id
         LEFT JOIN player_saves s ON s.user_id = e.user_id
         WHERE e.user_id = ? AND u.role <> 'admin' AND u.is_banned = 0 AND u.leaderboard_hidden = 0`,
      )
      .get(userId) as Record<string, any> | undefined;

    if (!own) return { rank: null, eligible: false, entry: null };

    const entry = formatLeaderboardRow(own, taskQuery);
    if (board === 'luck' && entry.totalCards < LUCK_MIN_CARDS) {
      return { rank: null, eligible: false, entry };
    }
    if (board === 'topCard' && entry.topCardScore <= 0) {
      return { rank: null, eligible: false, entry };
    }

    const colMap: Record<LeaderboardBoardId, string> = {
      composite: 'composite_score',
      cards: 'total_cards',
      famous: 'historical_unique',
      topCard: 'top_card_score',
      luck: 'luck_rate_bp',
    };
    const col = colMap[board];
    const myVal = Number(own[col] ?? 0);
    const extraWhere =
      board === 'luck'
        ? `AND e.total_cards >= ${LUCK_MIN_CARDS}`
        : board === 'topCard'
          ? 'AND e.top_card_score > 0'
          : '';

    const higher = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM leaderboard_entries e
         JOIN users u ON u.id = e.user_id
         WHERE u.role <> 'admin' AND u.is_banned = 0 AND u.leaderboard_hidden = 0 ${extraWhere} AND e.${col} > ?`,
      )
      .get(myVal) as { cnt: number };

    return {
      rank: Number(higher?.cnt ?? 0) + 1,
      eligible: true,
      entry,
    };
  }

  /* ---------------- Public Player Profiles & Social Gifts ---------------- */

  searchPublicPlayers(query: string, limit = 20) {
    const safeLimit = Math.min(40, Math.max(1, Math.trunc(limit)));
    const q = query.trim().replace(/^@+/, '');
    const args: Array<string | number> = [];
    let filterSql = '';
    if (q) {
      filterSql = `AND (u.username LIKE ? ESCAPE '\\' OR u.display_name LIKE ? ESCAPE '\\')`;
      const escaped = q.replace(/[\\%_]/g, '\\$&');
      const pat = `%${escaped}%`;
      args.push(pat, pat);
    }
    const rows = this.db
      .prepare(
        `SELECT
           u.id AS user_id, u.username, u.display_name, u.avatar_card_key, u.bio,
           u.archive_public, u.accept_gifts, u.created_at,
           COALESCE(e.level, 1) AS level,
           COALESCE(e.total_cards, 0) AS total_cards,
           COALESCE(e.historical_unique, 0) AS historical_unique,
           COALESCE(e.ur_count, 0) AS ur_count,
           COALESCE(e.ssr_count, 0) AS ssr_count,
           COALESCE(e.sr_count, 0) AS sr_count,
           COALESCE(e.composite_score, 0) AS composite_score,
           COALESCE(e.luck_title, '初入史册') AS luck_title
         FROM users u
         LEFT JOIN leaderboard_entries e ON e.user_id = u.id
         WHERE u.role <> 'admin' AND u.is_banned = 0 AND u.leaderboard_hidden = 0 ${filterSql}
         ORDER BY COALESCE(e.composite_score, 0) DESC, u.created_at DESC
         LIMIT ?`,
      )
      .all(...args, safeLimit) as Array<Record<string, any>>;

    return rows.map((r) => ({
      userId: String(r.user_id),
      username: String(r.username),
      displayName: String(r.display_name ?? r.username),
      avatarCardKey: (r.avatar_card_key as string | null) ?? null,
      bio: String(r.bio ?? ''),
      archivePublic: Boolean(r.archive_public ?? 1),
      acceptGifts: Boolean(r.accept_gifts ?? 1),
      createdAt: String(r.created_at ?? ''),
      level: Number(r.level ?? 1),
      totalCards: Number(r.total_cards ?? 0),
      historicalUnique: Number(r.historical_unique ?? 0),
      urCount: Number(r.ur_count ?? 0),
      ssrCount: Number(r.ssr_count ?? 0),
      srCount: Number(r.sr_count ?? 0),
      compositeScore: Number(r.composite_score ?? 0),
      luckTitle: String(r.luck_title ?? '初入史册'),
    }));
  }

  getPublicPlayerArchive(targetId: string, viewerId: string | null) {
    const u = this.db.prepare(`SELECT * FROM users WHERE id = ?`).get(targetId) as unknown as
      | SqliteUserRow
      | undefined;
    if (!u || u.is_banned) return null;
    const isSelf = viewerId === u.id;
    if ((u.leaderboard_hidden || u.role === 'admin') && !isSelf) return null;

    const lb = this.db.prepare(`SELECT * FROM leaderboard_entries WHERE user_id = ?`).get(u.id) as
      | Record<string, any>
      | undefined;

    const archivePublic = u.archive_public === undefined ? true : Boolean(u.archive_public);
    const acceptGifts = u.accept_gifts === undefined ? true : Boolean(u.accept_gifts);

    let exhibitions: {week:string; cards:string[]}[] = [];
    let collection: {
      keys: string[];
      cardWishes: Record<string, number>;
      nameOverrides: Record<string, string>;
      favorites: string[];
    } | null = null;

    if (archivePublic || isSelf) {
      const saveRow = this.db.prepare(`SELECT save_data FROM player_saves WHERE user_id = ?`).get(u.id) as
        | { save_data: string }
        | undefined;
      if (saveRow?.save_data) {
        try {
          const raw = JSON.parse(saveRow.save_data);
          collection = extractSafeCollection(raw);
          const owned = new Set(collection.keys);
          exhibitions = Object.entries(raw.gallery?.shows ?? {}).flatMap(([week, entry]) => {
            const cards = (entry as {cards?: unknown})?.cards;
            return /^\d{4}-\d{2}-\d{2}$/.test(week) && Array.isArray(cards) && cards.length === 3 && cards.every(k => typeof k==='string' && owned.has(k)) && new Set(cards.map(k=>k.split(':')[0])).size===3 ? [{week,cards}] : [];
          }).sort((a,b)=>b.week.localeCompare(a.week)).slice(0,12);
        } catch {
          collection = { keys: [], cardWishes: {}, nameOverrides: {}, favorites: [] };
        }
      } else {
        collection = { keys: [], cardWishes: {}, nameOverrides: {}, favorites: [] };
      }
    }

    return {
      profile: {
        id: u.id,
        username: u.username,
        displayName: u.display_name,
        avatarCardKey: u.avatar_card_key,
        bio: u.bio ?? '',
        archivePublic,
        acceptGifts,
        createdAt: u.created_at,
      },
      stats: lb
        ? {
            level: Number(lb.level ?? 1),
            totalCards: Number(lb.total_cards ?? 0),
            historicalUnique: Number(lb.historical_unique ?? 0),
            draws: Number(lb.draws ?? 0),
            chronicles: Number(lb.chronicles ?? 0),
            urCount: Number(lb.ur_count ?? 0),
            ssrCount: Number(lb.ssr_count ?? 0),
            srCount: Number(lb.sr_count ?? 0),
            litRegions: Number(lb.lit_regions ?? 0),
            nationsCount: Number(lb.nations_count ?? 0),
            timeSpanYears: Number(lb.time_span_years ?? 0),
            topCardScore: Number(lb.top_card_score ?? 0),
            topCardTier: Number(lb.top_card_tier ?? 0),
            topCardKey: (lb.top_card_key as string | null) ?? null,
            topCardName: (lb.top_card_name as string | null) ?? null,
            luckRateBp: Number(lb.luck_rate_bp ?? 0),
            luckTitle: String(lb.luck_title ?? '初入史册'),
            compositeScore: Number(lb.composite_score ?? 0),
            updatedAt: String(lb.updated_at ?? ''),
          }
        : null,
      exhibitions,
      collection,
    };
  }

  getGiftQuota(userId: string, limits: GiftLimits): GiftQuotaDto {
    const day = utcDayKey();
    const sentRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM card_gifts
         WHERE sender_id = ? AND send_day = ? AND status IN ('pending', 'claimed')`,
      )
      .get(userId, day) as { cnt: number };
    const recvRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM card_gifts
         WHERE recipient_id = ? AND claim_day = ? AND status = 'claimed'`,
      )
      .get(userId, day) as { cnt: number };
    const pendRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM card_gifts WHERE recipient_id = ? AND status = 'pending'`)
      .get(userId) as { cnt: number };

    return {
      day,
      sentToday: Number(sentRow?.cnt ?? 0),
      sendLimit: limits.dailySendLimit,
      receivedToday: Number(recvRow?.cnt ?? 0),
      receiveLimit: limits.dailyReceiveLimit,
      pendingCount: Number(pendRow?.cnt ?? 0),
    };
  }

  private getGiftByIdJoined(giftId: string): GiftItemDto | null {
    const row = this.db
      .prepare(
        `SELECT g.*,
                su.username AS sender_username, su.display_name AS sender_display_name, su.avatar_card_key AS sender_avatar_card_key,
                ru.username AS recipient_username, ru.display_name AS recipient_display_name, ru.avatar_card_key AS recipient_avatar_card_key
         FROM card_gifts g
         JOIN users su ON su.id = g.sender_id
         JOIN users ru ON ru.id = g.recipient_id
         WHERE g.id = ?`,
      )
      .get(giftId) as Record<string, any> | undefined;
    return row ? formatGiftRow(row) : null;
  }

  getGiftInbox(userId: string, limits: GiftLimits) {
    const pendingRows = this.db
      .prepare(
        `SELECT g.*,
                su.username AS sender_username, su.display_name AS sender_display_name, su.avatar_card_key AS sender_avatar_card_key,
                ru.username AS recipient_username, ru.display_name AS recipient_display_name, ru.avatar_card_key AS recipient_avatar_card_key
         FROM card_gifts g
         JOIN users su ON su.id = g.sender_id
         JOIN users ru ON ru.id = g.recipient_id
         WHERE g.recipient_id = ? AND g.status = 'pending'
         ORDER BY g.created_at DESC
         LIMIT 60`,
      )
      .all(userId) as Array<Record<string, any>>;

    const claimedRows = this.db
      .prepare(
        `SELECT g.*,
                su.username AS sender_username, su.display_name AS sender_display_name, su.avatar_card_key AS sender_avatar_card_key,
                ru.username AS recipient_username, ru.display_name AS recipient_display_name, ru.avatar_card_key AS recipient_avatar_card_key
         FROM card_gifts g
         JOIN users su ON su.id = g.sender_id
         JOIN users ru ON ru.id = g.recipient_id
         WHERE g.recipient_id = ? AND g.status IN ('claimed', 'declined')
         ORDER BY COALESCE(g.resolved_at, g.created_at) DESC
         LIMIT 50`,
      )
      .all(userId) as Array<Record<string, any>>;

    const sentRows = this.db
      .prepare(
        `SELECT g.*,
                su.username AS sender_username, su.display_name AS sender_display_name, su.avatar_card_key AS sender_avatar_card_key,
                ru.username AS recipient_username, ru.display_name AS recipient_display_name, ru.avatar_card_key AS recipient_avatar_card_key
         FROM card_gifts g
         JOIN users su ON su.id = g.sender_id
         JOIN users ru ON ru.id = g.recipient_id
         WHERE g.sender_id = ?
         ORDER BY g.created_at DESC
         LIMIT 50`,
      )
      .all(userId) as Array<Record<string, any>>;

    return {
      pending: pendingRows.map(formatGiftRow),
      claimed: claimedRows.map(formatGiftRow),
      sent: sentRows.map(formatGiftRow),
      quota: this.getGiftQuota(userId, limits),
    };
  }

  sendCardGift(
    senderId: string,
    input: SendGiftInput,
    limits: GiftLimits,
  ):
    | { ok: true; gift: GiftItemDto; quota: GiftQuotaDto; recipientPendingCount: number }
    | { ok: false; status: number; error: string } {
    if (!input.recipientId || input.recipientId === senderId) {
      return { ok: false, status: 400, error: '不能将卡片赠送给自己' };
    }
    const cardKey = String(input.cardKey ?? '').trim();
    if (!CARD_KEY_REGEX.test(cardKey)) {
      return { ok: false, status: 400, error: '无效的卡片编号' };
    }
    const cardName = String(input.cardName ?? '').trim().slice(0, 40);
    if (!cardName) {
      return { ok: false, status: 400, error: '缺少卡片名称' };
    }
    const cardTier = clampInt(input.cardTier, 0, 4, 0);
    const cardScore = clampInt(input.cardScore, 0, 500, 0);
    const cardWish = clampInt(input.cardWish, 0, 999, 0);
    const message = String(input.message ?? '').trim().slice(0, 80);

    const recipient = this.getUserById(input.recipientId);
    if (!recipient || recipient.is_banned) {
      return { ok: false, status: 404, error: '未找到目标玩家或对方账号已受限' };
    }
    if (recipient.role === 'admin') {
      return { ok: false, status: 403, error: '管理员账号不参与游戏，无法接收赠卡' };
    }
    if (recipient.accept_gifts !== undefined && !recipient.accept_gifts) {
      return { ok: false, status: 403, error: '对方已关闭接收好友赠卡' };
    }

    // Verify sender owns the card in cloud save and it is giftable (not gifted / not namesake)
    const senderSaveRow = this.db
      .prepare(`SELECT save_data FROM player_saves WHERE user_id = ?`)
      .get(senderId) as { save_data: string } | undefined;
    if (!senderSaveRow) {
      return { ok: false, status: 400, error: '请先同步一次云端存档后再赠送卡片' };
    }
    let senderSave: Record<string, any> = {};
    try {
      senderSave = JSON.parse(senderSaveRow.save_data);
    } catch {
      return { ok: false, status: 500, error: '存档解析失败' };
    }
    const senderKeys = new Set<string>(Array.isArray(senderSave.keys) ? senderSave.keys : []);
    if (!senderKeys.has(cardKey)) {
      return { ok: false, status: 400, error: '你的云端图鉴中尚未收录这张卡片' };
    }
    const senderGifted = new Set<string>(Array.isArray(senderSave.gifted) ? senderSave.gifted : []);
    if (senderGifted.has(cardKey)) {
      return { ok: false, status: 400, error: '获赠的卡片不可二次转赠给其他玩家' };
    }
    if (senderSave.nameOverrides && typeof senderSave.nameOverrides === 'object' && senderSave.nameOverrides[cardKey]) {
      return { ok: false, status: 400, error: '同名之缘卡片不可赠送' };
    }

    // Check if recipient already owns this card
    const recipientSaveRow = this.db
      .prepare(`SELECT save_data FROM player_saves WHERE user_id = ?`)
      .get(recipient.id) as { save_data: string } | undefined;
    if (recipientSaveRow) {
      try {
        const recSave = JSON.parse(recipientSaveRow.save_data);
        if (Array.isArray(recSave.keys) && recSave.keys.includes(cardKey)) {
          return { ok: false, status: 409, error: '对方图鉴中已经收录了这张卡片' };
        }
      } catch {}
    }

    const day = utcDayKey();
    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const sentRow = this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM card_gifts
           WHERE sender_id = ? AND send_day = ? AND status IN ('pending', 'claimed')`,
        )
        .get(senderId, day) as { cnt: number };
      if (Number(sentRow?.cnt ?? 0) >= limits.dailySendLimit) {
        this.db.exec('ROLLBACK');
        return { ok: false, status: 429, error: `今日赠送次数已达上限（${limits.dailySendLimit}/${limits.dailySendLimit}）` };
      }

      const dup = this.db
        .prepare(`SELECT id FROM card_gifts WHERE recipient_id = ? AND card_key = ? AND status = 'pending'`)
        .get(recipient.id, cardKey);
      if (dup) {
        this.db.exec('ROLLBACK');
        return { ok: false, status: 409, error: '对方收件箱中已有一份相同的待领取卡片' };
      }

      this.db
        .prepare(
          `INSERT INTO card_gifts (
             id, sender_id, recipient_id, card_key, card_wish, card_name, card_tier, card_score,
             message, status, send_day, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
        )
        .run(id, senderId, recipient.id, cardKey, cardWish, cardName, cardTier, cardScore, message, day, now);

      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
      const msg = (err as Error).message ?? '';
      if (/UNIQUE constraint failed/i.test(msg)) {
        return { ok: false, status: 409, error: '对方收件箱中已有一份相同的待领取卡片' };
      }
      return { ok: false, status: 500, error: `发送赠礼失败：${msg}` };
    }

    const gift = this.getGiftByIdJoined(id)!;
    const quota = this.getGiftQuota(senderId, limits);
    const recPending = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM card_gifts WHERE recipient_id = ? AND status = 'pending'`)
      .get(recipient.id) as { cnt: number };

    return {
      ok: true,
      gift,
      quota,
      recipientPendingCount: Number(recPending?.cnt ?? 0),
    };
  }

  claimCardGift(
    recipientId: string,
    giftId: string,
    limits: GiftLimits,
  ):
    | { ok: true; gift: GiftItemDto; quota: GiftQuotaDto }
    | { ok: false; status: number; error: string } {
    const day = utcDayKey();
    const now = new Date().toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db.prepare(`SELECT * FROM card_gifts WHERE id = ?`).get(giftId) as
        | Record<string, any>
        | undefined;
      if (!row || row.recipient_id !== recipientId) {
        this.db.exec('ROLLBACK');
        return { ok: false, status: 404, error: '未找到该礼物' };
      }
      if (row.status !== 'pending') {
        this.db.exec('ROLLBACK');
        return { ok: false, status: 409, error: '该礼物已被处理或已撤回' };
      }

      const recvRow = this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM card_gifts
           WHERE recipient_id = ? AND claim_day = ? AND status = 'claimed'`,
        )
        .get(recipientId, day) as { cnt: number };
      if (Number(recvRow?.cnt ?? 0) >= limits.dailyReceiveLimit) {
        this.db.exec('ROLLBACK');
        return { ok: false, status: 429, error: `今日领取次数已达上限（${limits.dailyReceiveLimit}/${limits.dailyReceiveLimit}）` };
      }

      const saveRow = this.db
        .prepare(`SELECT save_data FROM player_saves WHERE user_id = ?`)
        .get(recipientId) as { save_data: string } | undefined;
      if (saveRow) {
        try {
          const parsed = JSON.parse(saveRow.save_data);
          if (Array.isArray(parsed.keys) && parsed.keys.includes(String(row.card_key))) {
            this.db.exec('ROLLBACK');
            return { ok: false, status: 409, error: '你的图鉴已拥有此卡，可点击「婉拒」退还额度给对方' };
          }
        } catch {}
      }

      this.db
        .prepare(
          `UPDATE card_gifts
           SET status = 'claimed', claim_day = ?, resolved_at = ?
           WHERE id = ? AND status = 'pending'`,
        )
        .run(day, now, giftId);

      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
      return { ok: false, status: 500, error: `领取礼物失败：${(err as Error).message}` };
    }

    const gift = this.getGiftByIdJoined(giftId)!;
    const quota = this.getGiftQuota(recipientId, limits);
    return { ok: true, gift, quota };
  }

  declineCardGift(
    recipientId: string,
    giftId: string,
    limits: GiftLimits,
  ):
    | { ok: true; gift: GiftItemDto; quota: GiftQuotaDto }
    | { ok: false; status: number; error: string } {
    const row = this.db.prepare(`SELECT * FROM card_gifts WHERE id = ?`).get(giftId) as
      | Record<string, any>
      | undefined;
    if (!row || row.recipient_id !== recipientId) {
      return { ok: false, status: 404, error: '未找到该礼物' };
    }
    if (row.status !== 'pending') {
      return { ok: false, status: 409, error: '该礼物已无法婉拒' };
    }
    const now = new Date().toISOString();
    this.db
      .prepare(`UPDATE card_gifts SET status = 'declined', resolved_at = ? WHERE id = ? AND status = 'pending'`)
      .run(now, giftId);
    return {
      ok: true,
      gift: this.getGiftByIdJoined(giftId)!,
      quota: this.getGiftQuota(recipientId, limits),
    };
  }

  cancelCardGift(
    senderId: string,
    giftId: string,
    limits: GiftLimits,
  ):
    | { ok: true; gift: GiftItemDto; quota: GiftQuotaDto; recipientPendingCount: number }
    | { ok: false; status: number; error: string } {
    const row = this.db.prepare(`SELECT * FROM card_gifts WHERE id = ?`).get(giftId) as
      | Record<string, any>
      | undefined;
    if (!row || row.sender_id !== senderId) {
      return { ok: false, status: 404, error: '未找到你送出的该礼物' };
    }
    if (row.status !== 'pending') {
      return { ok: false, status: 409, error: '对方已处理该礼物，无法撤回' };
    }
    const now = new Date().toISOString();
    this.db
      .prepare(`UPDATE card_gifts SET status = 'cancelled', resolved_at = ? WHERE id = ? AND status = 'pending'`)
      .run(now, giftId);
    const gift = this.getGiftByIdJoined(giftId)!;
    const recPending = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM card_gifts WHERE recipient_id = ? AND status = 'pending'`)
      .get(gift.recipientId) as { cnt: number };
    return {
      ok: true,
      gift,
      quota: this.getGiftQuota(senderId, limits),
      recipientPendingCount: Number(recPending?.cnt ?? 0),
    };
  }

  /* ---------------- Traffic & Presence Telemetry ---------------- */

  recordTrafficHit(input: {
    hourKey: string;
    dayKey: string;
    nowIso: string;
    visitorHash: string;
    isAuthed: boolean;
    isPageView: boolean;
    isPlayerApi: boolean;
    isAdminApi: boolean;
    is4xx: boolean;
    is5xx: boolean;
    durationMs: number;
    countLatency: boolean;
    route: string | null;
    routeError: boolean;
    trackVisitor: boolean;
  }): void {
    try {
      this.db
        .prepare(
          `INSERT INTO traffic_hourly (
             hour_key, page_views, api_requests, admin_requests, error_4xx, error_5xx, latency_sum_ms, latency_count
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(hour_key) DO UPDATE SET
             page_views = page_views + excluded.page_views,
             api_requests = api_requests + excluded.api_requests,
             admin_requests = admin_requests + excluded.admin_requests,
             error_4xx = error_4xx + excluded.error_4xx,
             error_5xx = error_5xx + excluded.error_5xx,
             latency_sum_ms = latency_sum_ms + excluded.latency_sum_ms,
             latency_count = latency_count + excluded.latency_count`,
        )
        .run(
          input.hourKey,
          input.isPageView ? 1 : 0,
          input.isPlayerApi ? 1 : 0,
          input.isAdminApi ? 1 : 0,
          input.is4xx ? 1 : 0,
          input.is5xx ? 1 : 0,
          input.countLatency ? input.durationMs : 0,
          input.countLatency ? 1 : 0,
        );

      if (input.trackVisitor) {
        this.db
          .prepare(
            `INSERT INTO traffic_visitors (day_key, visitor_hash, is_authed, first_seen, last_seen, hits)
             VALUES (?, ?, ?, ?, ?, 1)
             ON CONFLICT(day_key, visitor_hash) DO UPDATE SET
               is_authed = MAX(is_authed, excluded.is_authed),
               last_seen = excluded.last_seen,
               hits = hits + 1`,
          )
          .run(input.dayKey, input.visitorHash, input.isAuthed ? 1 : 0, input.nowIso, input.nowIso);
      }

      if (input.route) {
        this.db
          .prepare(
            `INSERT INTO traffic_routes (day_key, route, hits, errors, latency_sum_ms)
             VALUES (?, ?, 1, ?, ?)
             ON CONFLICT(day_key, route) DO UPDATE SET
               hits = hits + 1,
               errors = errors + excluded.errors,
               latency_sum_ms = latency_sum_ms + excluded.latency_sum_ms`,
          )
          .run(input.dayKey, input.route, input.routeError ? 1 : 0, input.durationMs);
      }
    } catch {
      // Telemetry must never interrupt player/admin traffic
    }
  }

  upsertOnlineDailyPeak(dayKey: string, users: number, connections: number, nowIso: string): void {
    try {
      this.db
        .prepare(
          `INSERT INTO online_daily_peaks (day_key, peak_users, peak_connections, peak_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(day_key) DO UPDATE SET
             peak_at = CASE
               WHEN excluded.peak_users > online_daily_peaks.peak_users
                 OR (excluded.peak_users = online_daily_peaks.peak_users AND excluded.peak_connections > online_daily_peaks.peak_connections)
               THEN excluded.peak_at
               ELSE online_daily_peaks.peak_at
             END,
             peak_users = MAX(online_daily_peaks.peak_users, excluded.peak_users),
             peak_connections = MAX(online_daily_peaks.peak_connections, excluded.peak_connections)`,
        )
        .run(dayKey, users, connections, nowIso);
    } catch {}
  }

  queryTrafficWindow(startDay: string, todayKey: string) {
    const startHour = `${startDay}T00`;
    const hourlyRows = this.db
      .prepare(`SELECT * FROM traffic_hourly WHERE hour_key >= ? ORDER BY hour_key ASC`)
      .all(startHour) as Array<Record<string, any>>;

    const hourlyByKey = new Map<
      string,
      {
        pageViews: number;
        apiRequests: number;
        adminRequests: number;
        error4xx: number;
        error5xx: number;
        latencySumMs: number;
        latencyCount: number;
      }
    >();
    for (const r of hourlyRows) {
      hourlyByKey.set(String(r.hour_key), {
        pageViews: Number(r.page_views ?? 0),
        apiRequests: Number(r.api_requests ?? 0),
        adminRequests: Number(r.admin_requests ?? 0),
        error4xx: Number(r.error_4xx ?? 0),
        error5xx: Number(r.error_5xx ?? 0),
        latencySumMs: Number(r.latency_sum_ms ?? 0),
        latencyCount: Number(r.latency_count ?? 0),
      });
    }

    const uvRows = this.db
      .prepare(`SELECT day_key, COUNT(*) AS cnt FROM traffic_visitors WHERE day_key >= ? GROUP BY day_key`)
      .all(startDay) as Array<{ day_key: string; cnt: number }>;
    const uvByDay = new Map<string, number>();
    for (const r of uvRows) uvByDay.set(String(r.day_key), Number(r.cnt ?? 0));

    const peakRows = this.db
      .prepare(`SELECT day_key, peak_users, peak_connections, peak_at FROM online_daily_peaks WHERE day_key >= ?`)
      .all(startDay) as Array<Record<string, any>>;
    const peakByDay = new Map<string, { peakUsers: number; peakConnections: number; peakAt: string }>();
    for (const r of peakRows) {
      peakByDay.set(String(r.day_key), {
        peakUsers: Number(r.peak_users ?? 0),
        peakConnections: Number(r.peak_connections ?? 0),
        peakAt: String(r.peak_at ?? ''),
      });
    }

    const routeRows = this.db
      .prepare(
        `SELECT route, hits, errors, latency_sum_ms
         FROM traffic_routes
         WHERE day_key = ?
         ORDER BY hits DESC
         LIMIT 8`,
      )
      .all(todayKey) as Array<Record<string, any>>;
    const topRoutesToday = routeRows.map((r) => {
      const hits = Number(r.hits ?? 0);
      return {
        route: String(r.route),
        hits,
        errors: Number(r.errors ?? 0),
        avgLatencyMs: hits > 0 ? Math.round(Number(r.latency_sum_ms ?? 0) / hits) : 0,
      };
    });

    return { hourlyByKey, uvByDay, peakByDay, topRoutesToday };
  }

  getUsersBriefByIds(ids: string[]) {
    const out = new Map<
      string,
      {
        id: string;
        username: string;
        displayName: string;
        avatarCardKey: string | null;
        role: string;
        level: number;
        totalCards: number;
        compositeScore: number;
      }
    >();
    if (ids.length === 0) return out;
    const placeholders = ids.map(() => '?').join(',');
    const rows = this.db
      .prepare(
        `SELECT u.id, u.username, u.display_name, u.avatar_card_key, u.role,
                e.level, e.total_cards, e.composite_score
         FROM users u
         LEFT JOIN leaderboard_entries e ON e.user_id = u.id
         WHERE u.id IN (${placeholders})`,
      )
      .all(...ids) as Array<Record<string, any>>;
    for (const r of rows) {
      out.set(String(r.id), {
        id: String(r.id),
        username: String(r.username),
        displayName: String(r.display_name),
        avatarCardKey: (r.avatar_card_key as string | null) ?? null,
        role: r.role === 'admin' ? 'admin' : 'player',
        level: Number(r.level ?? 1),
        totalCards: Number(r.total_cards ?? 0),
        compositeScore: Number(r.composite_score ?? 0),
      });
    }
    return out;
  }

  /* ---------------- Admin Operations ---------------- */

  getAdminStats() {
    const u = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_users,
           SUM(CASE WHEN is_banned = 1 THEN 1 ELSE 0 END) AS banned_users,
           SUM(CASE WHEN leaderboard_hidden = 1 THEN 1 ELSE 0 END) AS hidden_users
         FROM users`,
      )
      .get() as Record<string, number>;

    const lb = this.db
      .prepare(
        `SELECT
           COUNT(*) AS ranked_users,
           COALESCE(SUM(e.draws), 0) AS total_draws,
           COALESCE(SUM(e.total_cards), 0) AS total_cards
         FROM leaderboard_entries e
         JOIN users u ON u.id = e.user_id
         WHERE u.role <> 'admin'`,
      )
      .get() as Record<string, number>;

    return {
      totalUsers: Number(u?.total_users ?? 0),
      bannedUsers: Number(u?.banned_users ?? 0),
      hiddenUsers: Number(u?.hidden_users ?? 0),
      rankedUsers: Number(lb?.ranked_users ?? 0),
      totalDraws: Number(lb?.total_draws ?? 0),
      totalCollectedCards: Number(lb?.total_cards ?? 0),
    };
  }

  getAdminAnalyticsGameStats(startDay: string, todayKey: string) {
    const base = this.getAdminStats();
    const todayPrefix = `${todayKey}%`;
    const startIso = `${startDay}T00:00:00.000Z`;

    const regRows = this.db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS day_key, COUNT(*) AS cnt
         FROM users
         WHERE created_at >= ?
         GROUP BY substr(created_at, 1, 10)`,
      )
      .all(startIso) as Array<{ day_key: string; cnt: number }>;
    const newUsersByDay = new Map<string, number>();
    let newUsers7d = 0;
    for (const r of regRows) {
      const cnt = Number(r.cnt ?? 0);
      newUsersByDay.set(String(r.day_key), cnt);
      newUsers7d += cnt;
    }

    const dauRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM users
         WHERE (last_sign_in_at LIKE ? OR id IN (SELECT user_id FROM player_saves WHERE updated_at LIKE ?))`,
      )
      .get(todayPrefix, todayPrefix) as { cnt: number };

    const active7dRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM users
         WHERE (last_sign_in_at >= ? OR id IN (SELECT user_id FROM player_saves WHERE updated_at >= ?))`,
      )
      .get(startIso, startIso) as { cnt: number };

    const giftRow = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN send_day = ? THEN 1 ELSE 0 END) AS sent_today,
           SUM(CASE WHEN claim_day = ? AND status = 'claimed' THEN 1 ELSE 0 END) AS claimed_today,
           SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending
         FROM card_gifts`,
      )
      .get(todayKey, todayKey) as Record<string, number>;

    return {
      ...base,
      newUsersToday: newUsersByDay.get(todayKey) ?? 0,
      newUsers7d,
      newUsersByDay,
      dauToday: Number(dauRow?.cnt ?? 0),
      activeUsers7d: Number(active7dRow?.cnt ?? 0),
      giftsTotal: Number(giftRow?.total ?? 0),
      giftsToday: Number(giftRow?.sent_today ?? 0),
      giftsClaimedToday: Number(giftRow?.claimed_today ?? 0),
      giftsPending: Number(giftRow?.pending ?? 0),
    };
  }

  listAdminUsers(params: {
    q: string;
    filter: string;
    page: number;
    pageSize: number;
    onlineUserIds?: Set<string>;
  }) {
    const where: string[] = ['1 = 1'];
    const args: Array<string | number> = [];

    if (params.q) {
      where.push('(u.username LIKE ? OR u.display_name LIKE ?)');
      const pat = `%${params.q}%`;
      args.push(pat, pat);
    }
    if (params.filter === 'online') {
      const onlineIds = params.onlineUserIds ? [...params.onlineUserIds] : [];
      if (onlineIds.length === 0) {
        return { users: [], total: 0, page: params.page, pageSize: params.pageSize };
      }
      where.push(`u.id IN (${onlineIds.map(() => '?').join(',')})`);
      args.push(...onlineIds);
    } else if (params.filter === 'banned') where.push('u.is_banned = 1');
    else if (params.filter === 'hidden') where.push('u.leaderboard_hidden = 1');
    else if (params.filter === 'active') where.push('u.is_banned = 0');
    else if (params.filter === 'admins') where.push(`u.role = 'admin'`);

    const whereSql = where.join(' AND ');
    const countRow = this.db.prepare(`SELECT COUNT(*) AS cnt FROM users u WHERE ${whereSql}`).get(...args) as {
      cnt: number;
    };

    const offset = (params.page - 1) * params.pageSize;
    const userRows = this.db
      .prepare(`SELECT u.* FROM users u WHERE ${whereSql} ORDER BY u.created_at DESC LIMIT ? OFFSET ?`)
      .all(...args, params.pageSize, offset) as unknown as SqliteUserRow[];

    const entryById = new Map<string, Record<string, any>>();
    if (userRows.length > 0) {
      const placeholders = userRows.map(() => '?').join(',');
      const entries = this.db
        .prepare(`SELECT * FROM leaderboard_entries WHERE user_id IN (${placeholders})`)
        .all(...userRows.map((r) => r.id)) as Array<Record<string, any>>;
      for (const e of entries) entryById.set(String(e.user_id), e);
    }

    return {
      users: userRows.map((u) => formatAdminUser(u, entryById.get(u.id))),
      total: Number(countRow?.cnt ?? 0),
      page: params.page,
      pageSize: params.pageSize,
    };
  }

  getAdminUserDetail(userId: string) {
    const u = this.db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as unknown as
      | SqliteUserRow
      | undefined;
    if (!u) return null;

    const entry = this.db.prepare(`SELECT * FROM leaderboard_entries WHERE user_id = ?`).get(userId) as
      | Record<string, any>
      | undefined;
    const saveRow = this.db
      .prepare(`SELECT save_version, revision, client_updated_at, updated_at, save_data FROM player_saves WHERE user_id = ?`)
      .get(userId) as Record<string, any> | undefined;

    let saveMeta: {
      saveVersion: number;
      revision: number;
      clientUpdatedAt: string;
      updatedAt: string;
      sizeBytes: number;
      keysCount: number;
      favoritesCount: number;
    } | null = null;
    let collection = {
      keys: [] as string[],
      cardWishes: {} as Record<string, number>,
      nameOverrides: {} as Record<string, string>,
      favorites: [] as string[],
      gifted: [] as string[],
    };
    if (saveRow) {
      try {
        const parsed = JSON.parse(String(saveRow.save_data ?? '{}'));
        collection = extractSafeCollection(parsed);
      } catch {}
      saveMeta = {
        saveVersion: Number(saveRow.save_version ?? 2),
        revision: Number(saveRow.revision ?? 1),
        clientUpdatedAt: String(saveRow.client_updated_at ?? ''),
        updatedAt: String(saveRow.updated_at ?? ''),
        sizeBytes: Buffer.byteLength(String(saveRow.save_data ?? ''), 'utf8'),
        keysCount: collection.keys.length,
        favoritesCount: collection.favorites.length,
      };
    }

    const today = utcDayKey();
    const sentRow = this.db
      .prepare(
        `SELECT COUNT(*) AS total, SUM(CASE WHEN send_day = ? AND status <> 'cancelled' THEN 1 ELSE 0 END) AS today
         FROM card_gifts WHERE sender_id = ?`,
      )
      .get(today, userId) as Record<string, number>;
    const recvRow = this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'claimed' THEN 1 ELSE 0 END) AS claimed,
           SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN claim_day = ? AND status = 'claimed' THEN 1 ELSE 0 END) AS today
         FROM card_gifts WHERE recipient_id = ?`,
      )
      .get(today, userId) as Record<string, number>;

    return {
      user: formatAdminUser(u, entry),
      saveMeta,
      collection,
      giftStats: {
        sentTotal: Number(sentRow?.total ?? 0),
        sentToday: Number(sentRow?.today ?? 0),
        claimedReceived: Number(recvRow?.claimed ?? 0),
        pendingReceived: Number(recvRow?.pending ?? 0),
        receivedToday: Number(recvRow?.today ?? 0),
      },
    };
  }

  getUserById(userId: string): SqliteUserRow | null {
    return (
      (this.db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as unknown as SqliteUserRow | undefined) ?? null
    );
  }

  adminResetPassword(targetId: string, newPassword: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(`UPDATE users SET password_hash = ?, token_version = token_version + 1, updated_at = ? WHERE id = ?`)
      .run(hashPassword(newPassword), now, targetId);
  }

  adminUpdateUser(
    targetId: string,
    patch: { displayName?: string; leaderboardHidden?: boolean; role?: 'admin' | 'player' },
  ): void {
    const row = this.getUserById(targetId);
    if (!row) return;
    const now = new Date().toISOString();
    const displayName = patch.displayName !== undefined ? patch.displayName : row.display_name;
    const leaderboardHidden =
      patch.leaderboardHidden !== undefined ? (patch.leaderboardHidden ? 1 : 0) : row.leaderboard_hidden;
    const role = patch.role !== undefined ? patch.role : row.role;
    this.db
      .prepare(`UPDATE users SET display_name = ?, leaderboard_hidden = ?, role = ?, updated_at = ? WHERE id = ?`)
      .run(displayName, leaderboardHidden, role, now, targetId);
    if (role === 'admin') {
      this.db.prepare(`DELETE FROM leaderboard_entries WHERE user_id = ?`).run(targetId);
    }
  }

  adminSetBan(targetId: string, banned: boolean): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE users
         SET is_banned = ?,
             token_version = CASE WHEN ? = 1 THEN token_version + 1 ELSE token_version END,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(banned ? 1 : 0, banned ? 1 : 0, now, targetId);
  }

  adminResetProgress(targetId: string, opts: { clearLeaderboard: boolean; clearSave: boolean }): void {
    if (opts.clearLeaderboard) {
      this.db.prepare(`DELETE FROM leaderboard_entries WHERE user_id = ?`).run(targetId);
    }
    if (opts.clearSave) {
      this.db.prepare(`DELETE FROM player_saves WHERE user_id = ?`).run(targetId);
    }
  }

  adminDeleteUser(targetId: string): void {
    this.db.prepare(`DELETE FROM users WHERE id = ?`).run(targetId);
  }

  writeAuditLog(
    admin: { id: string; username: string },
    action: string,
    target: { id?: string | null; username?: string | null },
    detail: Record<string, unknown> = {},
  ): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO admin_audit_logs (admin_user_id, admin_username, action, target_user_id, target_username, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(admin.id, admin.username, action, target.id ?? null, target.username ?? null, JSON.stringify(detail), now);
  }

  listAuditLogs(page = 1, pageSize = 30) {
    const countRow = this.db.prepare(`SELECT COUNT(*) AS cnt FROM admin_audit_logs`).get() as { cnt: number };
    const offset = (page - 1) * pageSize;
    const rows = this.db
      .prepare(`SELECT * FROM admin_audit_logs ORDER BY id DESC LIMIT ? OFFSET ?`)
      .all(pageSize, offset) as Array<Record<string, any>>;

    const logs = rows.map((r) => {
      let detail: Record<string, unknown> = {};
      try {
        detail = JSON.parse(String(r.detail ?? '{}'));
      } catch {}
      return {
        id: Number(r.id),
        admin_user_id: (r.admin_user_id as string | null) ?? null,
        admin_username: String(r.admin_username),
        action: String(r.action),
        target_user_id: (r.target_user_id as string | null) ?? null,
        target_username: (r.target_username as string | null) ?? null,
        detail,
        created_at: String(r.created_at),
      };
    });

    return {
      logs,
      total: Number(countRow?.cnt ?? 0),
      page,
      pageSize,
    };
  }
}
