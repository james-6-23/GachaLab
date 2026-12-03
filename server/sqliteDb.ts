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
  is_banned: number;
  leaderboard_hidden: number;
  token_version: number;
  created_at: string;
  updated_at: string;
  last_sign_in_at: string | null;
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
  isBanned: boolean;
  leaderboardHidden: boolean;
  role: 'player' | 'admin';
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
    isBanned: Boolean(row.is_banned),
    leaderboardHidden: Boolean(row.leaderboard_hidden),
    role: row.role === 'admin' ? 'admin' : 'player',
  };
}

function formatLeaderboardRow(raw: Record<string, any>) {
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
  };
}

function formatAdminUser(u: SqliteUserRow, e: Record<string, any> | undefined) {
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    avatarCardKey: u.avatar_card_key,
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
        is_banned INTEGER NOT NULL DEFAULT 0,
        leaderboard_hidden INTEGER NOT NULL DEFAULT 0,
        token_version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_sign_in_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_users_created_at ON users (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_users_moderation ON users (is_banned, leaderboard_hidden);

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
    `);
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
      row.role = 'admin';
    }

    return { ok: true, user: row };
  }

  updateSelfProfile(userId: string, patch: { displayName?: string; avatarCardKey?: string | null }): PublicUserDto | null {
    const row = this.db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as unknown as
      | SqliteUserRow
      | undefined;
    if (!row) return null;
    const now = new Date().toISOString();
    const displayName = patch.displayName !== undefined ? patch.displayName : row.display_name;
    const avatarCardKey = patch.avatarCardKey !== undefined ? patch.avatarCardKey : row.avatar_card_key;
    this.db
      .prepare(`UPDATE users SET display_name = ?, avatar_card_key = ?, updated_at = ? WHERE id = ?`)
      .run(displayName, avatarCardKey, now, userId);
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

      if (lb) {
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

  getLeaderboard(board: LeaderboardBoardId, limit = 50, offset = 0) {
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
         WHERE u.is_banned = 0 AND u.leaderboard_hidden = 0 ${extraWhere}`,
      )
      .get() as { cnt: number };

    const rows = this.db
      .prepare(
        `SELECT e.*, u.username, u.display_name, u.avatar_card_key
         FROM leaderboard_entries e
         JOIN users u ON u.id = e.user_id
         WHERE u.is_banned = 0 AND u.leaderboard_hidden = 0 ${extraWhere}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`,
      )
      .all(safeLimit, safeOffset) as Array<Record<string, any>>;

    return {
      rows: rows.map(formatLeaderboardRow),
      total: Number(totalRow?.cnt ?? 0),
    };
  }

  getMyRank(board: LeaderboardBoardId, userId: string) {
    const own = this.db
      .prepare(
        `SELECT e.*, u.username, u.display_name, u.avatar_card_key
         FROM leaderboard_entries e
         JOIN users u ON u.id = e.user_id
         WHERE e.user_id = ? AND u.is_banned = 0 AND u.leaderboard_hidden = 0`,
      )
      .get(userId) as Record<string, any> | undefined;

    if (!own) return { rank: null, eligible: false, entry: null };

    const entry = formatLeaderboardRow(own);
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
         WHERE u.is_banned = 0 AND u.leaderboard_hidden = 0 ${extraWhere} AND e.${col} > ?`,
      )
      .get(myVal) as { cnt: number };

    return {
      rank: Number(higher?.cnt ?? 0) + 1,
      eligible: true,
      entry,
    };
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
           COALESCE(SUM(draws), 0) AS total_draws,
           COALESCE(SUM(total_cards), 0) AS total_cards
         FROM leaderboard_entries`,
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

  listAdminUsers(params: { q: string; filter: string; page: number; pageSize: number }) {
    const where: string[] = ['1 = 1'];
    const args: Array<string | number> = [];

    if (params.q) {
      where.push('(u.username LIKE ? OR u.display_name LIKE ?)');
      const pat = `%${params.q}%`;
      args.push(pat, pat);
    }
    if (params.filter === 'banned') where.push('u.is_banned = 1');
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
    if (saveRow) {
      let keysCount = 0;
      let favoritesCount = 0;
      try {
        const parsed = JSON.parse(String(saveRow.save_data ?? '{}'));
        if (Array.isArray(parsed.keys)) keysCount = parsed.keys.length;
        if (Array.isArray(parsed.favorites)) favoritesCount = parsed.favorites.length;
      } catch {}
      saveMeta = {
        saveVersion: Number(saveRow.save_version ?? 2),
        revision: Number(saveRow.revision ?? 1),
        clientUpdatedAt: String(saveRow.client_updated_at ?? ''),
        updatedAt: String(saveRow.updated_at ?? ''),
        sizeBytes: Buffer.byteLength(String(saveRow.save_data ?? ''), 'utf8'),
        keysCount,
        favoritesCount,
      };
    }

    return {
      user: formatAdminUser(u, entry),
      saveMeta,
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
