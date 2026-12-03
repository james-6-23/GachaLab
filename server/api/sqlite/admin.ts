import { validateDisplayName, validatePassword } from '../../../src/core/username.js';
import type { SqliteUserRow } from '../../sqliteDb.js';
import { utcDayKey } from '../../trafficTracker.js';
import { dispatch, sendTooManyRequests, type ApiContext, type Route } from '../context.js';
import { UUID_REGEX, generateTempPassword, pageParams, sanitizeSearchLike } from '../validation.js';
import { requireUser, type SqliteDeps } from './shared.js';

type AdminRef = { id: string; username: string; displayName: string };

const ADMIN_USER_PATH = /^\/api\/admin\/users\/([^/]+)(?:\/([^/]+))?$/;

/**
 * /api/admin/* for the SQLite backend. Every request is rate-limited and must come
 * from an admin; unknown admin paths get a 404 here rather than falling through.
 */
export function createSqliteAdminHandler(deps: SqliteDeps): (ctx: ApiContext) => Promise<void> {
  const { store, realtimeHub, trafficTracker, limiters } = deps;

  /** Live presence merged into a user row for the admin console. */
  function withPresence<T extends { id: string; lastSignInAt: string | null }>(user: T) {
    const p = realtimeHub.getUserPresence(user.id);
    return {
      ...user,
      isOnline: Boolean(p),
      sseConnected: p?.sseConnected ?? false,
      onlineConnections: p?.connections ?? 0,
      lastActiveAt: p?.lastActiveAt ?? user.lastSignInAt,
      device: p?.device ?? null,
      ipMasked: p?.ipMasked ?? null,
    };
  }

  function buildAnalytics() {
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

  const listRoutes = (admin: AdminRef): Route[] => [
    { method: 'GET', path: '/api/admin/me', handle: (ctx) => ctx.json(200, { ok: true, admin }) },
    { method: 'GET', path: '/api/admin/stats', handle: (ctx) => ctx.json(200, store.getAdminStats()) },
    { method: 'GET', path: '/api/admin/analytics', handle: (ctx) => ctx.json(200, buildAnalytics()) },
    {
      method: 'GET',
      path: '/api/admin/users',
      handle(ctx) {
        const q = sanitizeSearchLike(ctx.url.searchParams.get('q') ?? '');
        const filter = (ctx.url.searchParams.get('filter') ?? 'all').trim();
        const { page, pageSize } = pageParams(ctx.url, 20, 50);
        const presenceSnap = realtimeHub.getPresenceSnapshot();
        const presenceById = new Map(presenceSnap.onlineUsers.map((p) => [p.userId, p]));
        const list = store.listAdminUsers({ q, filter, page, pageSize, onlineUserIds: presenceSnap.onlineUserIds });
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
        ctx.json(200, { ...list, users });
      },
    },
    {
      method: 'GET',
      path: '/api/admin/audit-logs',
      handle(ctx) {
        const { page, pageSize } = pageParams(ctx.url, 30, 100);
        ctx.json(200, store.listAuditLogs(page, pageSize));
      },
    },
  ];

  /** Actions on one user; returns false for an unsupported method/action. */
  async function handleUserAction(
    ctx: ApiContext,
    admin: AdminRef,
    targetId: string,
    action: string,
    targetUser: SqliteUserRow,
  ): Promise<boolean> {
    const target = { id: targetId, username: targetUser.username };

    if (action === 'reset-password' && ctx.method === 'POST') {
      const body = await ctx.readBody();
      if (!body) return true;
      const shouldGenerate = body.generate === true || !body.password;
      const p = validatePassword(shouldGenerate ? generateTempPassword(12) : String(body.password));
      if (!p.ok) {
        ctx.json(400, { error: p.error });
        return true;
      }
      store.adminResetPassword(targetId, p.password);
      store.writeAuditLog(admin, 'reset_password', target, {
        mode: shouldGenerate ? 'generated_temp_password' : 'manual_password',
      });
      ctx.json(200, { ok: true, temporaryPassword: shouldGenerate ? p.password : undefined });
      return true;
    }

    if (!action && ctx.method === 'PATCH') {
      const body = await ctx.readBody();
      if (!body) return true;
      const patch: { displayName?: string; leaderboardHidden?: boolean; role?: 'admin' | 'player' } = {};
      if (body.displayName !== undefined) {
        const d = validateDisplayName(String(body.displayName));
        if (!d.ok) {
          ctx.json(400, { error: d.error });
          return true;
        }
        patch.displayName = d.displayName;
      }
      if (typeof body.leaderboardHidden === 'boolean') patch.leaderboardHidden = body.leaderboardHidden;
      if (body.role !== undefined) {
        const nextRole = body.role === 'admin' ? 'admin' : body.role === 'player' ? 'player' : null;
        if (!nextRole) {
          ctx.json(400, { error: '无效的角色值（仅支持 admin 或 player）' });
          return true;
        }
        if (targetId === admin.id && nextRole !== 'admin') {
          ctx.json(400, { error: '不能撤销当前登录管理员自身的权限' });
          return true;
        }
        patch.role = nextRole;
      }
      store.adminUpdateUser(targetId, patch);
      store.writeAuditLog(admin, 'update_user', target, patch);
      ctx.json(200, { ok: true });
      return true;
    }

    if (action === 'ban' && ctx.method === 'POST') {
      const body = await ctx.readBody();
      if (!body) return true;
      const banned = body.banned === true;
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 200) : '';
      if (targetId === admin.id && banned) {
        ctx.json(400, { error: '不能封禁当前登录管理员自身' });
        return true;
      }
      store.adminSetBan(targetId, banned);
      if (banned) realtimeHub.disconnectUser(targetId);
      store.writeAuditLog(admin, banned ? 'ban_user' : 'unban_user', target, reason ? { reason } : {});
      ctx.json(200, { ok: true, banned });
      return true;
    }

    if (action === 'reset-progress' && ctx.method === 'POST') {
      const body = await ctx.readBody();
      if (!body) return true;
      const clearLeaderboard = body.clearLeaderboard !== false;
      const clearSave = body.clearSave === true;
      store.adminResetProgress(targetId, { clearLeaderboard, clearSave });
      store.writeAuditLog(admin, 'reset_progress', target, { clearLeaderboard, clearSave });
      ctx.json(200, { ok: true });
      return true;
    }

    if (!action && ctx.method === 'DELETE') {
      if (targetId === admin.id) {
        ctx.json(400, { error: '不能删除当前登录管理员自身' });
        return true;
      }
      realtimeHub.disconnectUser(targetId);
      store.adminDeleteUser(targetId);
      store.writeAuditLog(admin, 'delete_user', target, {});
      ctx.json(200, { ok: true });
      return true;
    }

    return false;
  }

  /** /api/admin/users/:id[/:action]; returns false when nothing handled it. */
  async function handleUserRoute(ctx: ApiContext, admin: AdminRef): Promise<boolean> {
    const match = ADMIN_USER_PATH.exec(ctx.pathname);
    if (!match) return false;
    const [, targetId, action = ''] = match;
    if (!UUID_REGEX.test(targetId)) {
      ctx.json(400, { error: '无效的用户 ID 格式' });
      return true;
    }

    if (!action && ctx.method === 'GET') {
      const detail = store.getAdminUserDetail(targetId);
      if (!detail) {
        ctx.json(404, { error: '未找到该用户' });
        return true;
      }
      ctx.json(200, { ...detail, user: withPresence(detail.user) });
      return true;
    }

    const targetUser = store.getUserById(targetId);
    if (!targetUser) {
      ctx.json(404, { error: '未找到目标玩家' });
      return true;
    }
    return handleUserAction(ctx, admin, targetId, action, targetUser);
  }

  return async (ctx) => {
    const limit = limiters.admin.check(`admin:${ctx.ip}`);
    if (!limit.allowed) return sendTooManyRequests(ctx, '请求过于频繁，请稍后再试', limit.retryAfterSec);
    const user = requireUser(ctx, deps);
    if (!user) return;
    if (user.role !== 'admin') return ctx.json(403, { error: '当前账号无管理员权限' });
    const admin: AdminRef = { id: user.id, username: user.username, displayName: user.display_name };

    if (await dispatch(listRoutes(admin), ctx)) return;
    if (await handleUserRoute(ctx, admin)) return;
    ctx.json(404, { error: '未找到管理接口' });
  };
}
