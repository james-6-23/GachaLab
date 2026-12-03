import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ServerConfig } from '../config.js';
import { readJsonBody } from '../http/request.js';
import { sendJson } from '../http/response.js';
import type { SlidingWindowRateLimiter } from '../rateLimit.js';
import type { RealtimeHub } from '../realtimeHub.js';
import type { GiftLimits } from '../sqliteDb.js';
import type { TrafficTracker } from '../trafficTracker.js';

/** Per-request state handed to every API handler. */
export interface ApiContext {
  req: IncomingMessage;
  res: ServerResponse;
  method: string;
  pathname: string;
  url: URL;
  ip: string;
  userAgent: string;
  json(status: number, payload: unknown, extraHeaders?: Record<string, string>): void;
  /** Parsed JSON body, or null after an error response has already been sent. */
  readBody(maxBytes?: number): Promise<Record<string, unknown> | null>;
}

/** Long-lived services shared by all handlers, built once per server. */
export interface ApiServices {
  cfg: ServerConfig;
  realtimeHub: RealtimeHub;
  trafficTracker: TrafficTracker;
  limiters: {
    register: SlidingWindowRateLimiter;
    login: SlidingWindowRateLimiter;
    admin: SlidingWindowRateLimiter;
    gift: SlidingWindowRateLimiter;
  };
  giftLimits: GiftLimits;
}

export function createApiContext(
  req: IncomingMessage,
  res: ServerResponse,
  init: { method: string; url: URL; ip: string; userAgent: string },
): ApiContext {
  return {
    req,
    res,
    method: init.method,
    pathname: init.url.pathname,
    url: init.url,
    ip: init.ip,
    userAgent: init.userAgent,
    json: (status, payload, extraHeaders) => sendJson(res, status, payload, extraHeaders),
    async readBody(maxBytes) {
      const parsed = await readJsonBody(req, maxBytes);
      if (parsed.ok) return parsed.data;
      sendJson(res, parsed.status, { error: parsed.error });
      return null;
    },
  };
}

export function sendTooManyRequests(ctx: ApiContext, error: string, retryAfterSec: number): void {
  ctx.json(429, { error }, { 'Retry-After': String(retryAfterSec) });
}

export interface Route {
  method: string;
  /** Exact pathname, or a pattern whose capture groups are passed as `params`. */
  path: string | RegExp;
  handle(ctx: ApiContext, params: string[]): void | Promise<void>;
}

/** Runs the first route matching method + path. Returns false when none matched. */
export async function dispatch(routes: readonly Route[], ctx: ApiContext): Promise<boolean> {
  for (const route of routes) {
    if (route.method !== ctx.method) continue;
    if (typeof route.path === 'string') {
      if (route.path !== ctx.pathname) continue;
      await route.handle(ctx, []);
      return true;
    }
    const match = route.path.exec(ctx.pathname);
    if (!match) continue;
    await route.handle(ctx, match.slice(1));
    return true;
  }
  return false;
}
