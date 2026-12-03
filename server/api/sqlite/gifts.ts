import { sendTooManyRequests, type Route } from '../context.js';
import { UUID_REGEX } from '../validation.js';
import { requireUser, touchPlayer, type SqliteDeps } from './shared.js';

/** Card gifts between players: inbox, send, and claim / decline / cancel. */
export function sqliteGiftRoutes(deps: SqliteDeps): Route[] {
  const { store, realtimeHub, limiters, giftLimits } = deps;

  return [
    {
      method: 'GET',
      path: '/api/gifts/inbox',
      handle(ctx) {
        const user = requireUser(ctx, deps);
        if (!user) return;
        touchPlayer(ctx, deps, user.id);
        ctx.json(200, store.getGiftInbox(user.id, giftLimits));
      },
    },
    {
      method: 'POST',
      path: '/api/gifts',
      async handle(ctx) {
        const user = requireUser(ctx, deps);
        if (!user) return;
        touchPlayer(ctx, deps, user.id);
        const rate = limiters.gift.check(`gift:${user.id}`);
        if (!rate.allowed) return sendTooManyRequests(ctx, '赠送操作过于频繁，请稍后再试', rate.retryAfterSec);
        const body = await ctx.readBody();
        if (!body) return;

        const recipientId = String(body.recipientId ?? '').trim();
        if (!UUID_REGEX.test(recipientId)) return ctx.json(400, { error: '无效的目标玩家 ID' });

        const out = store.sendCardGift(
          user.id,
          {
            recipientId,
            cardKey: String(body.cardKey ?? ''),
            cardWish: Number(body.cardWish ?? 0),
            cardName: String(body.cardName ?? ''),
            cardTier: Number(body.cardTier ?? 0),
            cardScore: Number(body.cardScore ?? 0),
            message: typeof body.message === 'string' ? body.message : '',
          },
          giftLimits,
        );
        if (!out.ok) return ctx.json(out.status, { error: out.error });

        const { gift } = out;
        realtimeHub.publishToUser(gift.recipientId, 'gift_received', {
          giftId: gift.id,
          senderId: gift.senderId,
          senderName: gift.senderDisplayName,
          senderAvatarCardKey: gift.senderAvatarCardKey,
          cardKey: gift.cardKey,
          cardName: gift.cardName,
          cardTier: gift.cardTier,
          message: gift.message,
          pendingCount: out.recipientPendingCount,
        });
        realtimeHub.publishToUser(user.id, 'gift_updated', { giftId: gift.id, status: gift.status });
        ctx.json(201, { ok: true, gift, quota: out.quota });
      },
    },
    {
      method: 'POST',
      path: /^\/api\/gifts\/([^/]+)\/(claim|decline|cancel)$/,
      handle(ctx, [giftId, action]) {
        const user = requireUser(ctx, deps);
        if (!user) return;
        touchPlayer(ctx, deps, user.id);
        if (!UUID_REGEX.test(giftId)) return ctx.json(400, { error: '无效的礼物 ID' });

        if (action === 'cancel') {
          // Sender withdraws: the recipient's pending count drops.
          const out = store.cancelCardGift(user.id, giftId, giftLimits);
          if (!out.ok) return ctx.json(out.status, { error: out.error });
          realtimeHub.publishToUser(out.gift.recipientId, 'gift_updated', {
            giftId: out.gift.id,
            status: 'cancelled',
            pendingCount: out.recipientPendingCount,
          });
          realtimeHub.publishToUser(user.id, 'gift_updated', { giftId: out.gift.id, status: 'cancelled' });
          return ctx.json(200, { ok: true, gift: out.gift, quota: out.quota });
        }

        // Recipient claims or declines: tell the sender, then refresh the recipient's count.
        const out =
          action === 'claim'
            ? store.claimCardGift(user.id, giftId, giftLimits)
            : store.declineCardGift(user.id, giftId, giftLimits);
        if (!out.ok) return ctx.json(out.status, { error: out.error });
        const status = action === 'claim' ? 'claimed' : 'declined';
        realtimeHub.publishToUser(out.gift.senderId, 'gift_updated', { giftId: out.gift.id, status });
        realtimeHub.publishToUser(user.id, 'gift_updated', {
          giftId: out.gift.id,
          status,
          pendingCount: out.quota.pendingCount,
        });
        ctx.json(200, out);
      },
    },
  ];
}
