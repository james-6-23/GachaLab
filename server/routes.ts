import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createApiContext, type ApiServices } from './api/context.js';
import { createSqliteApi } from './api/sqlite/index.js';
import { createSupabaseAdminHandler } from './api/supabase/admin.js';
import { createSupabaseRegisterHandler } from './api/supabase/register.js';
import { toPublicConfig, type ServerConfig } from './config.js';
import { getClientIp } from './http/request.js';
import { applySecurityHeaders, sendJson } from './http/response.js';
import { serveStaticFile } from './http/staticFiles.js';
import { SlidingWindowRateLimiter } from './rateLimit.js';
import { RealtimeHub } from './realtimeHub.js';
import { SqliteStore } from './sqliteDb.js';
import { createSupabaseAdminClient } from './supabaseAdmin.js';
import { TrafficTracker } from './trafficTracker.js';

/**
 * HTTP entry point. Request flow:
 *   /healthz, /api/config            → answered here
 *   /api/* on the SQLite backend     → api/sqlite (auth, save, players, gifts, admin)
 *   /api/auth/register, /api/admin/* → api/supabase (503 unless Supabase is fully configured)
 *   other /api/*                     → 404
 *   everything else                  → built frontend from cfg.staticDir
 */

export interface RequestHandlerDeps {
  adminClient?: SupabaseClient | null;
  sqliteStore?: SqliteStore | null;
  registerRateLimiter?: SlidingWindowRateLimiter;
  loginRateLimiter?: SlidingWindowRateLimiter;
  adminRateLimiter?: SlidingWindowRateLimiter;
}

function originOf(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    return new URL(rawUrl).origin;
  } catch {
    return null;
  }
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

  const realtimeHub = new RealtimeHub();
  const trafficTracker = new TrafficTracker(sqliteStore);
  realtimeHub.setPeakObserver((users, connections) => {
    trafficTracker.recordOnlinePeak(users, connections);
  });

  const services: ApiServices = {
    cfg,
    realtimeHub,
    trafficTracker,
    limiters: {
      register: deps.registerRateLimiter ?? new SlidingWindowRateLimiter(10 * 60_000, 15),
      login: deps.loginRateLimiter ?? new SlidingWindowRateLimiter(5 * 60_000, 30),
      admin: deps.adminRateLimiter ?? new SlidingWindowRateLimiter(60_000, 180),
      gift: new SlidingWindowRateLimiter(60_000, 30),
    },
    giftLimits: {
      dailySendLimit: cfg.dailySendLimit,
      dailyReceiveLimit: cfg.dailyReceiveLimit,
    },
  };

  const sqliteApi = cfg.backend === 'sqlite' && sqliteStore ? createSqliteApi({ ...services, store: sqliteStore }) : null;
  const supabaseRegister = createSupabaseRegisterHandler({ ...services, adminClient });
  const supabaseAdmin = createSupabaseAdminHandler({ ...services, adminClient });
  const supabaseOrigin = originOf(cfg.supabaseUrl);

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

      if (pathname === '/api/config' && method === 'GET') {
        sendJson(res, 200, toPublicConfig(cfg));
        return;
      }

      if (pathname.startsWith('/api/')) {
        const ctx = createApiContext(req, res, { method, url, ip: clientIp, userAgent: clientUa });
        if (sqliteApi && (await sqliteApi(ctx))) return;
        if (pathname === '/api/auth/register' && method === 'POST') return await supabaseRegister(ctx);
        if (pathname.startsWith('/api/admin/')) return await supabaseAdmin(ctx);
        sendJson(res, 404, { error: 'API Not Found' });
        return;
      }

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
