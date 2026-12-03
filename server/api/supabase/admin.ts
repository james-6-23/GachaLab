import type { SupabaseClient } from '@supabase/supabase-js';
import { validateDisplayName, validatePassword } from '../../../src/core/username.js';
import { verifyAdminRequest, writeAuditLog, type VerifiedAdmin } from '../../supabaseAdmin.js';
import { utcDayKey } from '../../trafficTracker.js';
import { dispatch, sendTooManyRequests, type ApiContext, type Route } from '../context.js';
import { UUID_REGEX, generateTempPassword, pageParams, sanitizeSearchLike } from '../validation.js';
import {
  extractSafeCollectionFromSave,
  formatSupabaseAdminUserSummary,
  isSupabaseAdminReady,
  revokeSupabaseUserSessions,
  type SupabaseDeps,
} from './shared.js';

const ADMIN_USER_PATH = /^\/api\/admin\/users\/([^/]+)(?:\/([^/]+))?$/;

type TargetProfile = { username: string };

/** Head-only counts plus a draws sample shared by the stats and analytics views. */
function fetchOverviewCounts(client: SupabaseClient) {
  return Promise.all([
    client.from('profiles').select('id', { count: 'exact', head: true }),
    client.from('profiles').select('id', { count: 'exact', head: true }).eq('is_banned', true),
    client.from('profiles').select('id', { count: 'exact', head: true }).eq('leaderboard_hidden', true),
    client.from('leaderboard_entries').select('user_id', { count: 'exact', head: true }),
    client.from('leaderboard_entries').select('draws, total_cards').limit(5000),
  ]);
}

function sumDraws(rows: Array<{ draws?: unknown; total_cards?: unknown }> | null) {
  let totalDraws = 0;
  let totalCollectedCards = 0;
  for (const row of rows ?? []) {
    totalDraws += Number(row.draws ?? 0);
    totalCollectedCards += Number(row.total_cards ?? 0);
  }
  return { totalDraws, totalCollectedCards };
}

/**
 * /api/admin/* for the Supabase backend. Same contract as the SQLite admin API, but
 * presence is approximated from recent cloud-save writes (no SSE on this backend).
 */
export function createSupabaseAdminHandler(deps: SupabaseDeps): (ctx: ApiContext) => Promise<void> {
  const { cfg, realtimeHub, trafficTracker, limiters } = deps;

  async function stats(ctx: ApiContext, client: SupabaseClient) {
    const [totalRes, bannedRes, hiddenRes, rankedRes, drawsSampleRes] = await fetchOverviewCounts(client);
    ctx.json(200, {
      totalUsers: totalRes.count ?? 0,
      bannedUsers: bannedRes.count ?? 0,
      hiddenUsers: hiddenRes.count ?? 0,
      rankedUsers: rankedRes.count ?? 0,
      ...sumDraws(drawsSampleRes.data),
    });
  }

  async function analytics(ctx: ApiContext, client: SupabaseClient) {
    const todayKey = utcDayKey();
    const startDay = utcDayKey(new Date(Date.now() - 6 * 86_400_000));
    const startIso = `${startDay}T00:00:00.000Z`;
    const fiveMinAgoIso = new Date(Date.now() - 5 * 60_000).toISOString();

    const [[totalRes, bannedRes, hiddenRes, rankedRes, drawsSampleRes], recentProfilesRes, recentSavesRes] =
      await Promise.all([
        fetchOverviewCounts(client),
        client.from('profiles').select('id, created_at').gte('created_at', startIso).limit(2000),
        client
          .from('player_saves')
          .select('user_id, updated_at')
          .gte('updated_at', fiveMinAgoIso)
          .order('updated_at', { ascending: false })
          .limit(100),
      ]);

    const newUsersByDay = new Map<string, number>();
    let newUsers7d = 0;
    for (const row of recentProfilesRes.data ?? []) {
      const dk = String(row.created_at ?? '').slice(0, 10);
      if (dk) {
        newUsersByDay.set(dk, (newUsersByDay.get(dk) ?? 0) + 1);
        newUsers7d += 1;
      }
    }

    // "Online" = saved to the cloud in the last five minutes.
    const activeIds = (recentSavesRes.data ?? []).map((r) => String(r.user_id));
    const activeUpdatedMap = new Map((recentSavesRes.data ?? []).map((r) => [String(r.user_id), String(r.updated_at)]));
    const [{ data: activeProfiles }, { data: activeEntries }] = activeIds.length
      ? await Promise.all([
          client.from('profiles').select('id, username, display_name, avatar_card_key').in('id', activeIds),
          client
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

    ctx.json(200, {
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
        ...sumDraws(drawsSampleRes.data),
        giftsTotal: 0,
        giftsToday: 0,
        giftsClaimedToday: 0,
        giftsPending: 0,
      },
    });
  }

  async function listUsers(ctx: ApiContext, client: SupabaseClient) {
    const q = sanitizeSearchLike(ctx.url.searchParams.get('q') ?? '');
    const filter = (ctx.url.searchParams.get('filter') ?? 'all').trim();
    const { page, pageSize } = pageParams(ctx.url, 20, 50);
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    if (filter === 'admins') {
      // Roles live in auth app_metadata, so admins are found via the auth API first.
      const { data: listData, error: listErr } = await client.auth.admin.listUsers({ page: 1, perPage: 1000 });
      if (listErr) return ctx.json(500, { error: `查询管理员失败：${listErr.message}` });
      const adminAuthUsers = (listData?.users ?? []).filter(
        (u) => typeof u.app_metadata?.role === 'string' && u.app_metadata.role === 'admin',
      );
      const authById = new Map(adminAuthUsers.map((u) => [u.id, u]));
      const adminIds = adminAuthUsers.map((u) => u.id);
      if (!adminIds.length) return ctx.json(200, { users: [], total: 0, page, pageSize });

      let query = client
        .from('profiles')
        .select('*', { count: 'exact' })
        .in('id', adminIds)
        .order('created_at', { ascending: false });
      if (q) query = query.or(`username.ilike.%${q}%,display_name.ilike.%${q}%`);
      const { data: profiles, count, error: pErr } = await query.range(from, to);
      if (pErr) return ctx.json(500, { error: `查询玩家列表失败：${pErr.message}` });

      const ids = (profiles ?? []).map((p) => p.id as string);
      const { data: entries } = ids.length
        ? await client.from('leaderboard_entries').select('*').in('user_id', ids)
        : { data: [] };
      const entryById = new Map((entries ?? []).map((e) => [e.user_id as string, e]));
      const users = (profiles ?? []).map((p) =>
        formatSupabaseAdminUserSummary(p, entryById.get(p.id as string), authById.get(p.id as string)),
      );
      return ctx.json(200, { users, total: count ?? users.length, page, pageSize });
    }

    let query = client.from('profiles').select('*', { count: 'exact' }).order('created_at', { ascending: false });
    if (q) query = query.or(`username.ilike.%${q}%,display_name.ilike.%${q}%`);
    if (filter === 'banned') query = query.eq('is_banned', true);
    else if (filter === 'hidden') query = query.eq('leaderboard_hidden', true);
    else if (filter === 'active') query = query.eq('is_banned', false);

    const { data: profiles, count, error: pErr } = await query.range(from, to);
    if (pErr) return ctx.json(500, { error: `查询玩家列表失败：${pErr.message}` });

    const ids = (profiles ?? []).map((p) => p.id as string);
    const [{ data: entries }, authResults] = await Promise.all([
      ids.length
        ? client.from('leaderboard_entries').select('*').in('user_id', ids)
        : Promise.resolve({ data: [] as Record<string, any>[] }),
      Promise.all(
        ids.map(async (id) => {
          const { data } = await client.auth.admin.getUserById(id);
          return [id, data?.user ?? null] as const;
        }),
      ),
    ]);
    const entryById = new Map((entries ?? []).map((e) => [e.user_id as string, e]));
    const authById = new Map(authResults);
    const users = (profiles ?? []).map((p) =>
      formatSupabaseAdminUserSummary(p, entryById.get(p.id as string), authById.get(p.id as string)),
    );
    ctx.json(200, { users, total: count ?? users.length, page, pageSize });
  }

  async function auditLogs(ctx: ApiContext, client: SupabaseClient) {
    const { page, pageSize } = pageParams(ctx.url, 30, 100);
    const from = (page - 1) * pageSize;
    const { data, count, error } = await client
      .from('admin_audit_logs')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, from + pageSize - 1);
    if (error) return ctx.json(500, { error: `查询审计日志失败：${error.message}` });
    ctx.json(200, { logs: data ?? [], total: count ?? 0, page, pageSize });
  }

  async function userDetail(ctx: ApiContext, client: SupabaseClient, targetId: string) {
    const [{ data: profile }, { data: entry }, { data: saveRow }, { data: authData }] = await Promise.all([
      client.from('profiles').select('*').eq('id', targetId).maybeSingle(),
      client.from('leaderboard_entries').select('*').eq('user_id', targetId).maybeSingle(),
      client
        .from('player_saves')
        .select('save_version, revision, client_updated_at, updated_at, save_data')
        .eq('user_id', targetId)
        .maybeSingle(),
      client.auth.admin.getUserById(targetId),
    ]);
    if (!profile) return ctx.json(404, { error: '未找到该用户' });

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
    ctx.json(200, {
      user: formatSupabaseAdminUserSummary(profile, entry ?? undefined, authData?.user ?? null),
      saveMeta,
      collection,
      // Gifts are a SQLite-only feature.
      giftStats: { sentTotal: 0, sentToday: 0, claimedReceived: 0, pendingReceived: 0, receivedToday: 0 },
    });
  }

  /** Actions on one user; returns false for an unsupported method/action. */
  async function userAction(
    ctx: ApiContext,
    client: SupabaseClient,
    admin: VerifiedAdmin,
    targetId: string,
    action: string,
    targetProfile: TargetProfile,
  ): Promise<boolean> {
    const target = { id: targetId, username: targetProfile.username };
    const fail = (message: string) => {
      ctx.json(500, { error: message });
      return true;
    };

    if (action === 'reset-password' && ctx.method === 'POST') {
      const body = await ctx.readBody();
      if (!body) return true;
      const shouldGenerate = body.generate === true || !body.password;
      const p = validatePassword(shouldGenerate ? generateTempPassword(12) : String(body.password));
      if (!p.ok) {
        ctx.json(400, { error: p.error });
        return true;
      }
      const { error: updateErr } = await client.auth.admin.updateUserById(targetId, { password: p.password });
      if (updateErr) return fail(`重置密码失败：${updateErr.message}`);
      await revokeSupabaseUserSessions(client, targetId);
      await writeAuditLog(client, admin, 'reset_password', target, {
        mode: shouldGenerate ? 'generated_temp_password' : 'manual_password',
      });
      ctx.json(200, { ok: true, temporaryPassword: shouldGenerate ? p.password : undefined });
      return true;
    }

    if (!action && ctx.method === 'PATCH') {
      const body = await ctx.readBody();
      if (!body) return true;
      const profilePatch: Record<string, unknown> = {};
      const auditDetail: Record<string, unknown> = {};

      if (body.displayName !== undefined) {
        const d = validateDisplayName(String(body.displayName));
        if (!d.ok) {
          ctx.json(400, { error: d.error });
          return true;
        }
        profilePatch.display_name = d.displayName;
        auditDetail.displayName = d.displayName;
      }
      if (typeof body.leaderboardHidden === 'boolean') {
        profilePatch.leaderboard_hidden = body.leaderboardHidden;
        auditDetail.leaderboardHidden = body.leaderboardHidden;
      }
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
        const { data: existingAuth } = await client.auth.admin.getUserById(targetId);
        const { error: roleErr } = await client.auth.admin.updateUserById(targetId, {
          app_metadata: { ...(existingAuth?.user?.app_metadata ?? {}), role: nextRole },
        });
        if (roleErr) return fail(`更新角色失败：${roleErr.message}`);
        if (nextRole === 'admin') {
          // Admins never appear on the public leaderboard.
          profilePatch.leaderboard_hidden = true;
          await client.from('leaderboard_entries').delete().eq('user_id', targetId);
        }
        auditDetail.role = nextRole;
      }
      if (Object.keys(profilePatch).length > 0) {
        const { error: pErr } = await client.from('profiles').update(profilePatch).eq('id', targetId);
        if (pErr) return fail(`更新资料失败：${pErr.message}`);
      }
      await writeAuditLog(client, admin, 'update_user', target, auditDetail);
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
      const { error: banErr } = await client.auth.admin.updateUserById(targetId, {
        ban_duration: banned ? '876000h' : 'none',
      });
      if (banErr) return fail(`更新封禁状态失败：${banErr.message}`);
      const { error: pErr } = await client.from('profiles').update({ is_banned: banned }).eq('id', targetId);
      if (pErr) return fail(`同步封禁标记失败：${pErr.message}`);
      if (banned) await revokeSupabaseUserSessions(client, targetId);
      await writeAuditLog(client, admin, banned ? 'ban_user' : 'unban_user', target, reason ? { reason } : {});
      ctx.json(200, { ok: true, banned });
      return true;
    }

    if (action === 'reset-progress' && ctx.method === 'POST') {
      const body = await ctx.readBody();
      if (!body) return true;
      const clearLeaderboard = body.clearLeaderboard !== false;
      const clearSave = body.clearSave === true;
      if (clearLeaderboard) {
        const { error } = await client.from('leaderboard_entries').delete().eq('user_id', targetId);
        if (error) return fail(`清空榜单记录失败：${error.message}`);
      }
      if (clearSave) {
        const { error } = await client.from('player_saves').delete().eq('user_id', targetId);
        if (error) return fail(`清空云端存档失败：${error.message}`);
      }
      await writeAuditLog(client, admin, 'reset_progress', target, { clearLeaderboard, clearSave });
      ctx.json(200, { ok: true });
      return true;
    }

    if (!action && ctx.method === 'DELETE') {
      if (targetId === admin.id) {
        ctx.json(400, { error: '不能删除当前登录管理员自身' });
        return true;
      }
      await revokeSupabaseUserSessions(client, targetId);
      const { error: delErr } = await client.auth.admin.deleteUser(targetId);
      if (delErr) return fail(`删除账号失败：${delErr.message}`);
      await writeAuditLog(client, admin, 'delete_user', target, {});
      ctx.json(200, { ok: true });
      return true;
    }

    return false;
  }

  /** /api/admin/users/:id[/:action]; returns false when nothing handled it. */
  async function userRoute(ctx: ApiContext, client: SupabaseClient, admin: VerifiedAdmin): Promise<boolean> {
    const match = ADMIN_USER_PATH.exec(ctx.pathname);
    if (!match) return false;
    const [, targetId, action = ''] = match;
    if (!UUID_REGEX.test(targetId)) {
      ctx.json(400, { error: '无效的用户 ID 格式' });
      return true;
    }
    if (!action && ctx.method === 'GET') {
      await userDetail(ctx, client, targetId);
      return true;
    }
    const { data: targetProfile } = await client
      .from('profiles')
      .select('id, username, display_name, is_banned, leaderboard_hidden')
      .eq('id', targetId)
      .maybeSingle();
    if (!targetProfile) {
      ctx.json(404, { error: '未找到目标玩家' });
      return true;
    }
    return userAction(ctx, client, admin, targetId, action, targetProfile);
  }

  return async (ctx) => {
    const client = deps.adminClient;
    if (!isSupabaseAdminReady(cfg, client)) {
      return ctx.json(503, { error: '管理后台未启用：请使用 SQLite 或配置 SUPABASE_SECRET_KEY' });
    }
    const limit = limiters.admin.check(`admin:${ctx.ip}`);
    if (!limit.allowed) return sendTooManyRequests(ctx, '请求过于频繁，请稍后再试', limit.retryAfterSec);
    const authResult = await verifyAdminRequest(client, cfg, ctx.req.headers.authorization);
    if (!authResult.ok) return ctx.json(authResult.status, { error: authResult.error });
    const { admin } = authResult;

    const routes: Route[] = [
      { method: 'GET', path: '/api/admin/me', handle: (c) => c.json(200, { ok: true, admin }) },
      { method: 'GET', path: '/api/admin/stats', handle: (c) => stats(c, client) },
      { method: 'GET', path: '/api/admin/analytics', handle: (c) => analytics(c, client) },
      { method: 'GET', path: '/api/admin/users', handle: (c) => listUsers(c, client) },
      { method: 'GET', path: '/api/admin/audit-logs', handle: (c) => auditLogs(c, client) },
    ];
    if (await dispatch(routes, ctx)) return;
    if (await userRoute(ctx, client, admin)) return;
    ctx.json(404, { error: '未找到管理接口' });
  };
}
