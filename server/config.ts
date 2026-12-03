import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_AUTH_EMAIL_DOMAIN,
  normalizeUsername,
  sanitizeEmailDomain,
  USERNAME_REGEX,
} from '../src/core/username.js';

export type RuntimeMode = 'standalone' | 'online' | 'full';
export type DatabaseBackend = 'none' | 'sqlite' | 'supabase';
export type DatabaseDriverOption = 'auto' | 'sqlite' | 'supabase' | 'none';
export type TrustProxyOption = 'auto' | 'true' | 'false';

export interface PublicRuntimeConfig {
  mode: RuntimeMode;
  backend: DatabaseBackend;
  supabase: {
    url: string;
    publishableKey: string;
  } | null;
  authEmailDomain: string;
  features: {
    auth: boolean;
    leaderboard: boolean;
    cloudSave: boolean;
    social: boolean;
    admin: boolean;
    serverRegister: boolean;
  };
  social: {
    dailySendLimit: number;
    dailyReceiveLimit: number;
  };
}

export interface ServerConfig {
  host: string;
  port: number;
  staticDir: string;
  configPath: string | null;
  envPath: string | null;
  dbDriver: DatabaseDriverOption;
  backend: DatabaseBackend;
  sqlitePath: string;
  authSecret: string | null;
  supabaseUrl: string | null;
  supabasePublishableKey: string | null;
  supabaseSecretKey: string | null;
  authEmailDomain: string;
  bootstrapAdminUsernames: string[];
  dailySendLimit: number;
  dailyReceiveLimit: number;
  trustProxy: TrustProxyOption;
  mode: RuntimeMode;
}

interface RawFileConfig {
  server?: {
    host?: string;
    port?: number;
  };
  database?: {
    driver?: string;
    sqlitePath?: string;
  };
  supabase?: {
    url?: string;
    publishableKey?: string;
    anonKey?: string;
    secretKey?: string;
    serviceRoleKey?: string;
  };
  auth?: {
    emailDomain?: string;
    secret?: string;
  };
  admin?: {
    bootstrapUsernames?: string[];
  };
  social?: {
    dailySendLimit?: number;
    dailyReceiveLimit?: number;
  };
}

function cleanString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function validateHttpUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function parseDriver(raw: string | null): DatabaseDriverOption {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === 'sqlite') return 'sqlite';
  if (v === 'supabase') return 'supabase';
  if (v === 'none' || v === 'standalone' || v === 'off' || v === 'disabled') return 'none';
  return 'auto';
}

function parseLimit(raw: string | number | undefined | null, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(50, Math.trunc(n)));
}

function parseTrustProxy(raw: string | null): TrustProxyOption {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === 'true' || v === '1' || v === 'yes' || v === 'always') return 'true';
  if (v === 'false' || v === '0' || v === 'no' || v === 'never') return 'false';
  return 'auto';
}

function parseAdminUsernames(envRaw: string | undefined, fileList: unknown): string[] {
  const rawList: string[] = [];
  if (envRaw && envRaw.trim().length > 0) {
    rawList.push(...envRaw.split(','));
  } else if (Array.isArray(fileList)) {
    for (const item of fileList) {
      if (typeof item === 'string') rawList.push(item);
    }
  }
  const seen = new Set<string>();
  for (const item of rawList) {
    const norm = normalizeUsername(item);
    if (USERNAME_REGEX.test(norm)) seen.add(norm);
  }
  return seen.size > 0 ? [...seen] : ['admin'];
}

/**
 * Minimal zero-dependency `.env` file parser.
 * Existing process environment variables always take precedence over `.env`.
 */
export function parseDotEnv(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim().replace(/^export\s+/, '');
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    } else {
      const hashIdx = val.indexOf(' #');
      if (hashIdx >= 0) val = val.slice(0, hashIdx).trim();
    }
    out[key] = val;
  }
  return out;
}

function resolveEnvFilePath(explicitPath?: string | null): string | null {
  if (explicitPath === null) return null;
  const candidates = explicitPath
    ? [explicitPath]
    : [path.resolve(process.cwd(), '.env')];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function resolveConfigFilePath(explicitPath?: string | null): string | null {
  if (explicitPath === null) return null;
  const candidates = explicitPath
    ? [explicitPath]
    : [
        '/app/config/config.json',
        path.resolve(process.cwd(), 'config/config.json'),
        path.resolve(process.cwd(), 'config.json'),
      ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

export interface LoadConfigOptions {
  env?: NodeJS.ProcessEnv;
  envPath?: string | null;
  configPath?: string | null;
  staticDir?: string;
}

export function loadServerConfig(options: LoadConfigOptions = {}): ServerConfig {
  // Only auto-load local `.env` when caller didn't pass an explicit mock `env`
  const envPath =
    options.envPath !== undefined
      ? resolveEnvFilePath(options.envPath)
      : options.env === undefined
        ? resolveEnvFilePath()
        : null;

  let dotEnvVars: Record<string, string> = {};
  if (envPath) {
    try {
      dotEnvVars = parseDotEnv(fs.readFileSync(envPath, 'utf8'));
    } catch (err) {
      console.warn(`[gachalab] Failed to parse .env at ${envPath}:`, (err as Error).message);
    }
  }

  const baseEnv = options.env ?? process.env;
  const env: NodeJS.ProcessEnv = { ...dotEnvVars, ...baseEnv };

  const explicitPath = options.configPath !== undefined ? options.configPath : env.CONFIG_PATH;
  const configPath = resolveConfigFilePath(explicitPath);

  let fileCfg: RawFileConfig = {};
  if (configPath) {
    try {
      const content = fs.readFileSync(configPath, 'utf8');
      const parsed = JSON.parse(content);
      if (parsed && typeof parsed === 'object') {
        fileCfg = parsed as RawFileConfig;
      }
    } catch (err) {
      console.warn(`[gachalab] Failed to parse config file at ${configPath}:`, (err as Error).message);
    }
  }

  const host = cleanString(env.HOST) ?? cleanString(fileCfg.server?.host) ?? '0.0.0.0';
  const rawPort = cleanString(env.PORT) ?? (fileCfg.server?.port != null ? String(fileCfg.server.port) : '3000');
  const portNum = Number(rawPort);
  const port = Number.isInteger(portNum) && portNum > 0 && portNum <= 65535 ? portNum : 3000;

  const staticDir = options.staticDir ?? cleanString(env.STATIC_DIR) ?? path.resolve(process.cwd(), 'dist');

  const supabaseUrl = validateHttpUrl(cleanString(env.SUPABASE_URL) ?? cleanString(fileCfg.supabase?.url));
  const supabasePublishableKey =
    cleanString(env.SUPABASE_PUBLISHABLE_KEY) ??
    cleanString(env.SUPABASE_ANON_KEY) ??
    cleanString(fileCfg.supabase?.publishableKey) ??
    cleanString(fileCfg.supabase?.anonKey);
  const supabaseSecretKey =
    cleanString(env.SUPABASE_SECRET_KEY) ??
    cleanString(env.SUPABASE_SERVICE_ROLE_KEY) ??
    cleanString(fileCfg.supabase?.secretKey) ??
    cleanString(fileCfg.supabase?.serviceRoleKey);

  const dbDriver = parseDriver(cleanString(env.DB_DRIVER) ?? cleanString(fileCfg.database?.driver));
  const sqlitePath =
    cleanString(env.SQLITE_PATH) ??
    cleanString(fileCfg.database?.sqlitePath) ??
    path.resolve(process.cwd(), 'data/gachalab.db');
  const authSecret = cleanString(env.AUTH_SECRET) ?? cleanString(fileCfg.auth?.secret);

  const authEmailDomain = sanitizeEmailDomain(
    cleanString(env.AUTH_EMAIL_DOMAIN) ?? cleanString(fileCfg.auth?.emailDomain) ?? DEFAULT_AUTH_EMAIL_DOMAIN,
  );
  const bootstrapAdminUsernames = parseAdminUsernames(env.ADMIN_USERNAMES, fileCfg.admin?.bootstrapUsernames);
  const dailySendLimit = parseLimit(env.GIFT_DAILY_SEND_LIMIT ?? fileCfg.social?.dailySendLimit, 5);
  const dailyReceiveLimit = parseLimit(env.GIFT_DAILY_RECEIVE_LIMIT ?? fileCfg.social?.dailyReceiveLimit, 5);
  const trustProxy = parseTrustProxy(cleanString(env.TRUST_PROXY));

  const hasSupabasePublic = Boolean(supabaseUrl && supabasePublishableKey);

  let backend: DatabaseBackend;
  let mode: RuntimeMode;

  if (dbDriver === 'none') {
    backend = 'none';
    mode = 'standalone';
  } else if (dbDriver === 'supabase') {
    if (hasSupabasePublic) {
      backend = 'supabase';
      mode = supabaseSecretKey ? 'full' : 'online';
    } else {
      console.warn(
        '[gachalab] DB_DRIVER=supabase was requested but SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY are missing; falling back to standalone mode.',
      );
      backend = 'none';
      mode = 'standalone';
    }
  } else if (dbDriver === 'sqlite') {
    backend = 'sqlite';
    mode = 'full';
  } else {
    // auto: use Supabase whenever configured; otherwise default to built-in SQLite!
    if (hasSupabasePublic) {
      backend = 'supabase';
      mode = supabaseSecretKey ? 'full' : 'online';
    } else {
      backend = 'sqlite';
      mode = 'full';
    }
  }

  return {
    host,
    port,
    staticDir,
    configPath,
    envPath,
    dbDriver,
    backend,
    sqlitePath,
    authSecret,
    supabaseUrl,
    supabasePublishableKey,
    supabaseSecretKey,
    authEmailDomain,
    bootstrapAdminUsernames,
    dailySendLimit,
    dailyReceiveLimit,
    trustProxy,
    mode,
  };
}

/**
 * Produces strictly public runtime config for `/api/config`.
 * Never leaks secrets, SQLite paths, or admin allowlists.
 */
export function toPublicConfig(cfg: ServerConfig): PublicRuntimeConfig {
  const social = {
    dailySendLimit: cfg.dailySendLimit,
    dailyReceiveLimit: cfg.dailyReceiveLimit,
  };

  if (cfg.backend === 'sqlite') {
    return {
      mode: 'full',
      backend: 'sqlite',
      supabase: null,
      authEmailDomain: cfg.authEmailDomain,
      features: {
        auth: true,
        leaderboard: true,
        cloudSave: true,
        social: true,
        admin: true,
        serverRegister: true,
      },
      social,
    };
  }

  if (cfg.backend === 'supabase' && cfg.supabaseUrl && cfg.supabasePublishableKey) {
    const hasAdmin = cfg.mode === 'full' && !!cfg.supabaseSecretKey;
    return {
      mode: hasAdmin ? 'full' : 'online',
      backend: 'supabase',
      supabase: {
        url: cfg.supabaseUrl,
        publishableKey: cfg.supabasePublishableKey,
      },
      authEmailDomain: cfg.authEmailDomain,
      features: {
        auth: true,
        leaderboard: true,
        cloudSave: true,
        social: true,
        admin: hasAdmin,
        serverRegister: hasAdmin,
      },
      social,
    };
  }

  return {
    mode: 'standalone',
    backend: 'none',
    supabase: null,
    authEmailDomain: cfg.authEmailDomain,
    features: {
      auth: false,
      leaderboard: false,
      cloudSave: false,
      social: false,
      admin: false,
      serverRegister: false,
    },
    social,
  };
}
