import { MAX_SAVE_BODY_BYTES } from '../../http/request.js';
import type { Route } from '../context.js';
import { requireUser, touchPlayer, type SqliteDeps } from './shared.js';

/** Cloud save sync and the realtime (SSE) channel that announces new revisions. */
export function sqliteSaveRoutes(deps: SqliteDeps): Route[] {
  const { store, realtimeHub } = deps;

  return [
    {
      method: 'GET',
      path: '/api/save',
      handle(ctx) {
        const user = requireUser(ctx, deps);
        if (!user) return;
        touchPlayer(ctx, deps, user.id);
        ctx.json(200, { save: store.getPlayerSave(user.id) });
      },
    },
    {
      method: 'PUT',
      path: '/api/save',
      async handle(ctx) {
        const user = requireUser(ctx, deps);
        if (!user) return;
        touchPlayer(ctx, deps, user.id);
        const body = await ctx.readBody(MAX_SAVE_BODY_BYTES);
        if (!body) return;

        const saveData = body.saveData;
        if (!saveData || typeof saveData !== 'object' || Array.isArray(saveData)) {
          return ctx.json(400, { error: '无效的存档数据' });
        }
        const clientUpdatedAt =
          typeof body.clientUpdatedAt === 'string' ? body.clientUpdatedAt : new Date().toISOString();
        const snapshot =
          body.snapshot && typeof body.snapshot === 'object' ? (body.snapshot as Record<string, any>) : null;

        const out = store.upsertPlayerSaveAndLeaderboard(
          user.id,
          saveData as Record<string, unknown>,
          clientUpdatedAt,
          snapshot,
        );
        if (!out.ok) return ctx.json(out.status, { error: out.error });

        // Other tabs/devices reload unless the event came from themselves.
        const originClientId = typeof body.clientId === 'string' ? body.clientId.slice(0, 64) : null;
        realtimeHub.publishToUser(user.id, 'save_updated', {
          revision: out.revision,
          updatedAt: out.updatedAt,
          clientId: originClientId,
        });
        ctx.json(200, out);
      },
    },
    {
      // Short-lived one-time ticket, since EventSource cannot send an Authorization header.
      method: 'POST',
      path: '/api/realtime/ticket',
      handle(ctx) {
        const user = requireUser(ctx, deps);
        if (!user) return;
        touchPlayer(ctx, deps, user.id);
        ctx.json(200, { ok: true, ticket: realtimeHub.issueTicket(user.id) });
      },
    },
    {
      method: 'GET',
      path: '/api/events',
      handle(ctx) {
        const userId = realtimeHub.consumeTicket(ctx.url.searchParams.get('ticket'));
        if (!userId) return ctx.json(401, { error: '实时通道票据无效或已过期' });
        realtimeHub.attachClient(userId, ctx.req, ctx.res, { ip: ctx.ip, userAgent: ctx.userAgent });
      },
    },
  ];
}
