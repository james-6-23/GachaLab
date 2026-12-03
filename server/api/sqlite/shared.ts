import type { SqliteStore, SqliteUserRow } from '../../sqliteDb.js';
import { extractBearerToken } from '../../supabaseAdmin.js';
import type { ApiContext, ApiServices } from '../context.js';

export interface SqliteDeps extends ApiServices {
  store: SqliteStore;
}

/** Verifies the bearer token; sends the 401/403 itself and returns null on failure. */
export function requireUser(ctx: ApiContext, deps: SqliteDeps): SqliteUserRow | null {
  const auth = deps.store.verifyAuthToken(
    extractBearerToken(ctx.req.headers.authorization),
    deps.cfg.bootstrapAdminUsernames,
  );
  if (!auth.ok) {
    ctx.json(auth.status, { error: auth.error });
    return null;
  }
  return auth.user;
}

/** The signed-in user if a valid token was sent; never responds. */
export function optionalUser(ctx: ApiContext, deps: SqliteDeps): SqliteUserRow | null {
  const token = extractBearerToken(ctx.req.headers.authorization);
  if (!token) return null;
  const verified = deps.store.verifyAuthToken(token, deps.cfg.bootstrapAdminUsernames);
  return verified.ok ? verified.user : null;
}

/** Marks the player active for presence / admin analytics. */
export function touchPlayer(ctx: ApiContext, deps: SqliteDeps, userId: string): void {
  deps.realtimeHub.touchUserActivity(userId, ctx.ip, ctx.userAgent, ctx.pathname);
}
