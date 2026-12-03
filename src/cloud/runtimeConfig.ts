import { DEFAULT_AUTH_EMAIL_DOMAIN, sanitizeEmailDomain } from '@/core/username';

export type RuntimeMode = 'standalone' | 'online' | 'full';
export type DatabaseBackend = 'none' | 'sqlite' | 'supabase';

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

export const STANDALONE_CONFIG: PublicRuntimeConfig = {
  mode: 'standalone',
  backend: 'none',
  supabase: null,
  authEmailDomain: DEFAULT_AUTH_EMAIL_DOMAIN,
  features: {
    auth: false,
    leaderboard: false,
    cloudSave: false,
    social: false,
    admin: false,
    serverRegister: false,
  },
  social: {
    dailySendLimit: 5,
    dailyReceiveLimit: 5,
  },
};

let cachedConfig: PublicRuntimeConfig | null = null;
let inflightLoad: Promise<PublicRuntimeConfig> | null = null;

function cleanStr(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;
}

function parseLimit(v: unknown, fallback = 5): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(50, Math.trunc(n)));
}

function parsePublicPayload(raw: any): PublicRuntimeConfig | null {
  if (!raw || typeof raw !== 'object') return null;

  const authEmailDomain = sanitizeEmailDomain(
    cleanStr(raw.authEmailDomain) ?? cleanStr(raw.auth?.emailDomain) ?? DEFAULT_AUTH_EMAIL_DOMAIN,
  );
  const social = {
    dailySendLimit: parseLimit(raw.social?.dailySendLimit, 5),
    dailyReceiveLimit: parseLimit(raw.social?.dailyReceiveLimit, 5),
  };

  // Built-in SQLite server backend (zero external DB config required)
  if (raw.backend === 'sqlite') {
    return {
      mode: 'full',
      backend: 'sqlite',
      supabase: null,
      authEmailDomain,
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

  // Supabase backend (from `/api/config` or static `public/config.json`)
  const url = cleanStr(raw.supabase?.url);
  const publishableKey =
    cleanStr(raw.supabase?.publishableKey) ?? cleanStr(raw.supabase?.anonKey);

  if (!url || !publishableKey) {
    return {
      ...STANDALONE_CONFIG,
      authEmailDomain,
      social,
    };
  }

  const isFull = raw.mode === 'full' || raw.features?.admin === true;
  return {
    mode: isFull ? 'full' : 'online',
    backend: 'supabase',
    supabase: { url, publishableKey },
    authEmailDomain,
    features: {
      auth: true,
      leaderboard: true,
      cloudSave: true,
      social: true,
      admin: isFull,
      serverRegister: raw.features?.serverRegister === true,
    },
    social,
  };
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 2500): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function readBuildEnvConfig(): PublicRuntimeConfig | null {
  const env = (import.meta as any).env ?? {};
  const url = cleanStr(env.VITE_SUPABASE_URL);
  const publishableKey =
    cleanStr(env.VITE_SUPABASE_PUBLISHABLE_KEY) ?? cleanStr(env.VITE_SUPABASE_ANON_KEY);
  if (!url || !publishableKey) return null;
  const authEmailDomain = sanitizeEmailDomain(cleanStr(env.VITE_AUTH_EMAIL_DOMAIN) ?? DEFAULT_AUTH_EMAIL_DOMAIN);
  return {
    mode: 'online',
    backend: 'supabase',
    supabase: { url, publishableKey },
    authEmailDomain,
    features: {
      auth: true,
      leaderboard: true,
      cloudSave: true,
      social: true,
      admin: false,
      serverRegister: false,
    },
    social: {
      dailySendLimit: parseLimit(env.VITE_GIFT_DAILY_SEND_LIMIT, 5),
      dailyReceiveLimit: parseLimit(env.VITE_GIFT_DAILY_RECEIVE_LIMIT, 5),
    },
  };
}

export function getCachedRuntimeConfig(): PublicRuntimeConfig {
  return cachedConfig ?? STANDALONE_CONFIG;
}

/**
 * Loads runtime database configuration cleanly across Docker/Node, CF Pages, and Vercel:
 *   1. `/api/config` (Docker/Node server: SQLite default, Supabase when configured, or Standalone)
 *   2. `/config.json` (Optional static hosting config file)
 *   3. `VITE_SUPABASE_*` build-time env vars (CF Pages / Vercel static + Supabase)
 *   4. Fallback to pure `standalone` mode (100bcards.com style)
 */
export async function loadRuntimeConfig(force = false): Promise<PublicRuntimeConfig> {
  if (cachedConfig && !force) return cachedConfig;
  if (inflightLoad && !force) return inflightLoad;

  inflightLoad = (async () => {
    const apiPayload = await fetchJsonWithTimeout('/api/config');
    if (apiPayload && typeof apiPayload === 'object' && 'mode' in apiPayload) {
      const parsed = parsePublicPayload(apiPayload);
      cachedConfig = parsed ?? STANDALONE_CONFIG;
      return cachedConfig;
    }

    const staticPayload = await fetchJsonWithTimeout('/config.json');
    if (staticPayload) {
      const parsed = parsePublicPayload(staticPayload);
      if (parsed && parsed.mode !== 'standalone') {
        cachedConfig = parsed;
        return cachedConfig;
      }
    }

    const envCfg = readBuildEnvConfig();
    cachedConfig = envCfg ?? STANDALONE_CONFIG;
    return cachedConfig;
  })().finally(() => {
    inflightLoad = null;
  });

  return inflightLoad;
}
