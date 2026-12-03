import { generateRandomAvatarSeed, normalizeAvatarKey } from '../../../src/core/pixelAvatar.js';
import { validateDisplayName, validatePassword } from '../../../src/core/username.js';
import { sendTooManyRequests, type Route } from '../context.js';
import { checkCredentials, checkRegistration } from '../validation.js';
import { optionalUser, requireUser, touchPlayer, type SqliteDeps } from './shared.js';

/** /api/auth/*: register, login, session, profile and password. */
export function sqliteAuthRoutes(deps: SqliteDeps): Route[] {
  const { store, cfg, realtimeHub, limiters } = deps;

  return [
    {
      method: 'POST',
      path: '/api/auth/register',
      async handle(ctx) {
        const limit = limiters.register.check(`reg:${ctx.ip}`);
        if (!limit.allowed) {
          return sendTooManyRequests(ctx, `注册请求过于频繁，请 ${limit.retryAfterSec} 秒后再试`, limit.retryAfterSec);
        }
        const body = await ctx.readBody();
        if (!body) return;
        const input = checkRegistration(body);
        if (!input.ok) return ctx.json(400, { error: input.error });

        const avatarKey = normalizeAvatarKey(body.avatarCardKey) ?? generateRandomAvatarSeed();
        const out = store.registerUser(
          input.username,
          input.password,
          input.displayName,
          cfg.bootstrapAdminUsernames,
          avatarKey,
        );
        if (!out.ok) return ctx.json(out.status, { error: out.error });
        if (out.user.role !== 'admin') touchPlayer(ctx, deps, out.user.id);
        ctx.json(201, { ok: true, token: out.token, user: out.user });
      },
    },
    {
      method: 'POST',
      path: '/api/auth/login',
      async handle(ctx) {
        const limit = limiters.login.check(`login:${ctx.ip}`);
        if (!limit.allowed) {
          return sendTooManyRequests(ctx, `登录尝试过于频繁，请 ${limit.retryAfterSec} 秒后再试`, limit.retryAfterSec);
        }
        const body = await ctx.readBody();
        if (!body) return;
        const creds = checkCredentials(body);
        if (!creds.ok) return ctx.json(400, { error: creds.error });

        const out = store.loginUser(creds.username, creds.password, cfg.bootstrapAdminUsernames);
        if (!out.ok) return ctx.json(out.status, { error: out.error });
        if (out.user.role !== 'admin') touchPlayer(ctx, deps, out.user.id);
        ctx.json(200, { ok: true, token: out.token, user: out.user });
      },
    },
    {
      method: 'GET',
      path: '/api/auth/me',
      handle(ctx) {
        const user = requireUser(ctx, deps);
        if (!user) return;
        touchPlayer(ctx, deps, user.id);
        ctx.json(200, {
          ok: true,
          user: {
            id: user.id,
            username: user.username,
            displayName: user.display_name,
            avatarCardKey: user.avatar_card_key,
            bio: user.bio ?? '',
            archivePublic: user.archive_public === undefined ? true : Boolean(user.archive_public),
            acceptGifts: user.accept_gifts === undefined ? true : Boolean(user.accept_gifts),
            isBanned: Boolean(user.is_banned),
            leaderboardHidden: Boolean(user.leaderboard_hidden),
            role: user.role,
            createdAt: user.created_at,
          },
        });
      },
    },
    {
      method: 'POST',
      path: '/api/auth/logout',
      handle(ctx) {
        const user = optionalUser(ctx, deps);
        if (user) realtimeHub.disconnectUser(user.id);
        ctx.json(200, { ok: true });
      },
    },
    {
      method: 'PATCH',
      path: '/api/auth/profile',
      async handle(ctx) {
        const user = requireUser(ctx, deps);
        if (!user) return;
        touchPlayer(ctx, deps, user.id);
        const body = await ctx.readBody();
        if (!body) return;

        const patch: {
          displayName?: string;
          avatarCardKey?: string | null;
          bio?: string;
          archivePublic?: boolean;
          acceptGifts?: boolean;
        } = {};
        if (body.displayName !== undefined) {
          const d = validateDisplayName(String(body.displayName));
          if (!d.ok) return ctx.json(400, { error: d.error });
          patch.displayName = d.displayName;
        }
        if (body.avatarCardKey !== undefined) {
          patch.avatarCardKey =
            typeof body.avatarCardKey === 'string' && body.avatarCardKey.trim()
              ? body.avatarCardKey.trim().slice(0, 48)
              : null;
        }
        if (body.bio !== undefined) patch.bio = String(body.bio ?? '').trim().slice(0, 120);
        if (typeof body.archivePublic === 'boolean') patch.archivePublic = body.archivePublic;
        if (typeof body.acceptGifts === 'boolean') patch.acceptGifts = body.acceptGifts;

        const updated = store.updateSelfProfile(user.id, patch);
        if (updated) realtimeHub.publishToUser(user.id, 'profile_updated', { user: updated });
        ctx.json(200, { ok: true, user: updated });
      },
    },
    {
      method: 'POST',
      path: '/api/auth/change-password',
      async handle(ctx) {
        const user = requireUser(ctx, deps);
        if (!user) return;
        const body = await ctx.readBody();
        if (!body) return;
        const current = validatePassword(String(body.currentPassword ?? ''));
        if (!current.ok) return ctx.json(400, { error: '请输入当前密码' });
        const next = validatePassword(String(body.newPassword ?? ''));
        if (!next.ok) return ctx.json(400, { error: next.error });

        const out = store.changeSelfPassword(user.id, current.password, next.password);
        if (!out.ok) return ctx.json(out.status, { error: out.error });
        ctx.json(200, { ok: true, token: out.token });
      },
    },
  ];
}
