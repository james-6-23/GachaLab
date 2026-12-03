import { generateRandomAvatarSeed, normalizeAvatarKey } from '../../../src/core/pixelAvatar.js';
import { usernameToSyntheticEmail } from '../../../src/core/username.js';
import { sendTooManyRequests, type ApiContext } from '../context.js';
import { checkRegistration } from '../validation.js';
import { isSupabaseAdminReady, type SupabaseDeps } from './shared.js';

/**
 * POST /api/auth/register on the Supabase backend: the server owns the username →
 * synthetic-email mapping so clients never create auth users directly.
 */
export function createSupabaseRegisterHandler(deps: SupabaseDeps): (ctx: ApiContext) => Promise<void> {
  const { cfg, limiters } = deps;

  return async (ctx) => {
    const adminClient = deps.adminClient;
    if (!isSupabaseAdminReady(cfg, adminClient)) {
      return ctx.json(503, { error: '服务端注册未启用（未配置数据库或 Secret Key）' });
    }
    const limit = limiters.register.check(`reg:${ctx.ip}`);
    if (!limit.allowed) {
      return sendTooManyRequests(ctx, `注册请求过于频繁，请 ${limit.retryAfterSec} 秒后再试`, limit.retryAfterSec);
    }
    const body = await ctx.readBody();
    if (!body) return;
    const input = checkRegistration(body);
    if (!input.ok) return ctx.json(400, { error: input.error });

    const { data: existing } = await adminClient
      .from('profiles')
      .select('id')
      .eq('username', input.username)
      .maybeSingle();
    if (existing) return ctx.json(409, { error: '该用户名已被占用，请更换一个用户名' });

    const role = cfg.bootstrapAdminUsernames.includes(input.username) ? 'admin' : 'player';
    const { data: created, error: createError } = await adminClient.auth.admin.createUser({
      email: usernameToSyntheticEmail(input.username, cfg.authEmailDomain),
      password: input.password,
      email_confirm: true,
      app_metadata: { role },
      user_metadata: {
        username: input.username,
        display_name: input.displayName,
      },
    });
    if (createError || !created?.user) {
      const msg = createError?.message ?? '注册失败';
      const isDup = /already|exists|registered/i.test(msg);
      return ctx.json(isDup ? 409 : 400, { error: isDup ? '该用户名已被注册' : `注册失败：${msg}` });
    }

    const avatarKey = normalizeAvatarKey(body.avatarCardKey) ?? generateRandomAvatarSeed();
    await adminClient.from('profiles').upsert(
      {
        id: created.user.id,
        username: input.username,
        display_name: input.displayName,
        avatar_card_key: avatarKey,
        leaderboard_hidden: role === 'admin',
      },
      { onConflict: 'id' },
    );

    ctx.json(201, {
      ok: true,
      user: {
        id: created.user.id,
        username: input.username,
        displayName: input.displayName,
        avatarCardKey: avatarKey,
        role,
      },
    });
  };
}
