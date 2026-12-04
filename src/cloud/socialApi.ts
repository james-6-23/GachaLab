import { getAccessToken, getSupabaseClient } from '@/cloud/client';
import { getCachedRuntimeConfig } from '@/cloud/runtimeConfig';

export interface PublicPlayerSummary {
  userId: string;
  username: string;
  displayName: string;
  avatarCardKey: string | null;
  bio: string;
  archivePublic: boolean;
  acceptGifts: boolean;
  createdAt: string;
  level: number;
  totalCards: number;
  historicalUnique: number;
  urCount: number;
  ssrCount: number;
  srCount: number;
  compositeScore: number;
  luckTitle: string;
}

export interface PublicPlayerArchive {
  exhibitions?: {week:string; cards:string[]}[];
  profile: {
    id: string;
    username: string;
    displayName: string;
    avatarCardKey: string | null;
    bio: string;
    archivePublic: boolean;
    acceptGifts: boolean;
    createdAt: string;
  };
  stats: {
    level: number;
    totalCards: number;
    historicalUnique: number;
    draws: number;
    chronicles: number;
    urCount: number;
    ssrCount: number;
    srCount: number;
    litRegions: number;
    nationsCount: number;
    timeSpanYears: number;
    topCardScore: number;
    topCardTier: number;
    topCardKey: string | null;
    topCardName: string | null;
    luckRateBp: number;
    luckTitle: string;
    compositeScore: number;
    updatedAt: string;
  } | null;
  collection: {
    keys: string[];
    cardWishes: Record<string, number>;
    nameOverrides: Record<string, string>;
    favorites: string[];
  } | null;
}

export interface GiftQuota {
  day: string;
  sentToday: number;
  sendLimit: number;
  receivedToday: number;
  receiveLimit: number;
  pendingCount: number;
}

export interface GiftItem {
  id: string;
  senderId: string;
  senderUsername: string;
  senderDisplayName: string;
  senderAvatarCardKey: string | null;
  recipientId: string;
  recipientUsername: string;
  recipientDisplayName: string;
  recipientAvatarCardKey: string | null;
  cardKey: string;
  cardWish: number;
  cardName: string;
  cardTier: number;
  cardScore: number;
  message: string;
  status: 'pending' | 'claimed' | 'declined' | 'cancelled';
  sendDay: string;
  claimDay: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface GiftInboxPayload {
  pending: GiftItem[];
  claimed: GiftItem[];
  sent: GiftItem[];
  quota: GiftQuota;
}

export interface SendCardGiftRequest {
  recipientId: string;
  cardKey: string;
  cardWish: number;
  cardName: string;
  cardTier: number;
  cardScore: number;
  message: string;
}

export async function searchPlayers(
  query = '',
  limit = 20,
): Promise<{ players: PublicPlayerSummary[]; error?: string }> {
  const cfg = getCachedRuntimeConfig();
  if (!cfg.features.social || cfg.backend === 'none') return { players: [] };

  try {
    if (cfg.backend === 'sqlite') {
      const qs = new URLSearchParams({ q: query.trim(), limit: String(limit) });
      const res = await fetch(`/api/players?${qs.toString()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { players: [], error: data.error || '搜索玩家失败' };
      return { players: Array.isArray(data.players) ? data.players : [] };
    }

    const sb = getSupabaseClient();
    if (!sb) return { players: [], error: '未连接数据库' };
    const { data, error } = await sb.rpc('search_public_players', {
      p_query: query.trim(),
      p_limit: limit,
    });
    if (error) return { players: [], error: `搜索玩家失败：${error.message}` };
    return { players: Array.isArray(data) ? (data as PublicPlayerSummary[]) : [] };
  } catch (err) {
    return { players: [], error: `网络错误：${(err as Error).message}` };
  }
}

export async function fetchPlayerArchive(
  targetUserId: string,
): Promise<{ archive: PublicPlayerArchive | null; error?: string }> {
  const cfg = getCachedRuntimeConfig();
  if (!cfg.features.social || cfg.backend === 'none') return { archive: null };

  try {
    if (cfg.backend === 'sqlite') {
      const token = await getAccessToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`/api/players/${encodeURIComponent(targetUserId)}/archive`, {
        headers,
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { archive: null, error: data.error || '无法读取该玩家档案' };
      return { archive: data as PublicPlayerArchive };
    }

    const sb = getSupabaseClient();
    if (!sb) return { archive: null, error: '未连接数据库' };
    const { data, error } = await sb.rpc('get_public_player_archive', {
      p_user_id: targetUserId,
    });
    if (error) return { archive: null, error: `读取档案失败：${error.message}` };
    if (!data) return { archive: null, error: '未找到该玩家档案或对方已隐藏' };
    return { archive: data as PublicPlayerArchive };
  } catch (err) {
    return { archive: null, error: `网络错误：${(err as Error).message}` };
  }
}

export async function fetchGiftInbox(): Promise<{ data: GiftInboxPayload | null; error?: string }> {
  const cfg = getCachedRuntimeConfig();
  if (!cfg.features.social || cfg.backend === 'none') return { data: null };

  try {
    if (cfg.backend === 'sqlite') {
      const token = await getAccessToken();
      if (!token) return { data: null, error: '请先登录账号' };
      const res = await fetch('/api/gifts/inbox', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) return { data: null, error: payload.error || '读取收件箱失败' };
      return { data: payload as GiftInboxPayload };
    }

    const sb = getSupabaseClient();
    if (!sb) return { data: null, error: '未连接数据库' };
    const { data, error } = await sb.rpc('get_my_gift_inbox');
    if (error) return { data: null, error: `读取收件箱失败：${error.message}` };
    return { data: (data as GiftInboxPayload) ?? null };
  } catch (err) {
    return { data: null, error: `网络错误：${(err as Error).message}` };
  }
}

export async function sendCardGift(
  req: SendCardGiftRequest,
): Promise<{ ok: true; gift: GiftItem; quota: GiftQuota } | { ok: false; error: string }> {
  const cfg = getCachedRuntimeConfig();
  if (!cfg.features.social || cfg.backend === 'none') {
    return { ok: false, error: '当前处于单机模式，无法在线赠卡' };
  }

  try {
    if (cfg.backend === 'sqlite') {
      const token = await getAccessToken();
      if (!token) return { ok: false, error: '请先登录账号' };
      const res = await fetch('/api/gifts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(req),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload.ok) {
        return { ok: false, error: payload.error || '赠送失败，请稍后重试' };
      }
      return { ok: true, gift: payload.gift as GiftItem, quota: payload.quota as GiftQuota };
    }

    const sb = getSupabaseClient();
    if (!sb) return { ok: false, error: '未连接数据库' };
    const { data, error } = await sb.rpc('send_card_gift', {
      p_recipient_id: req.recipientId,
      p_card_key: req.cardKey,
      p_card_wish: req.cardWish,
      p_card_name: req.cardName,
      p_card_tier: req.cardTier,
      p_card_score: req.cardScore,
      p_message: req.message,
    });
    if (error) return { ok: false, error: `赠送失败：${error.message}` };
    if (!data || !data.ok) return { ok: false, error: data?.error || '赠送失败' };
    return { ok: true, gift: data.gift as GiftItem, quota: data.quota as GiftQuota };
  } catch (err) {
    return { ok: false, error: `网络错误：${(err as Error).message}` };
  }
}

async function callGiftAction(
  giftId: string,
  action: 'claim' | 'decline' | 'cancel',
): Promise<{ ok: true; gift: GiftItem; quota: GiftQuota } | { ok: false; error: string }> {
  const cfg = getCachedRuntimeConfig();
  if (!cfg.features.social || cfg.backend === 'none') {
    return { ok: false, error: '当前处于单机模式' };
  }

  try {
    if (cfg.backend === 'sqlite') {
      const token = await getAccessToken();
      if (!token) return { ok: false, error: '请先登录账号' };
      const res = await fetch(`/api/gifts/${encodeURIComponent(giftId)}/${action}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload.ok) {
        return { ok: false, error: payload.error || '操作失败，请稍后重试' };
      }
      return { ok: true, gift: payload.gift as GiftItem, quota: payload.quota as GiftQuota };
    }

    const sb = getSupabaseClient();
    if (!sb) return { ok: false, error: '未连接数据库' };
    const rpcName =
      action === 'claim'
        ? 'claim_card_gift'
        : action === 'decline'
          ? 'decline_card_gift'
          : 'cancel_card_gift';
    const { data, error } = await sb.rpc(rpcName, { p_gift_id: giftId });
    if (error) return { ok: false, error: `操作失败：${error.message}` };
    if (!data || !data.ok) return { ok: false, error: data?.error || '操作失败' };
    return { ok: true, gift: data.gift as GiftItem, quota: data.quota as GiftQuota };
  } catch (err) {
    return { ok: false, error: `网络错误：${(err as Error).message}` };
  }
}

export const claimCardGift = (giftId: string) => callGiftAction(giftId, 'claim');
export const declineCardGift = (giftId: string) => callGiftAction(giftId, 'decline');
export const cancelCardGift = (giftId: string) => callGiftAction(giftId, 'cancel');
