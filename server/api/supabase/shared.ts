import type { SupabaseClient, User } from '@supabase/supabase-js';
import type { ServerConfig } from '../../config.js';
import { isAuthUserBanned } from '../../supabaseAdmin.js';
import type { ApiServices } from '../context.js';

export interface SupabaseDeps extends ApiServices {
  adminClient: SupabaseClient | null;
}

/** Server-side Supabase features need the backend, a secret-key client and full mode. */
export function isSupabaseAdminReady(cfg: ServerConfig, client: SupabaseClient | null): client is SupabaseClient {
  return cfg.backend === 'supabase' && !!client && cfg.mode === 'full';
}

export async function revokeSupabaseUserSessions(adminClient: SupabaseClient, userId: string): Promise<void> {
  try {
    await adminClient.rpc('admin_revoke_user_sessions', { p_user_id: userId });
  } catch {}
}

const CARD_KEY_REGEX = /^\d+:\d+$/;

/** The collection fields an admin may see from a raw save; drops anything malformed. */
export function extractSafeCollectionFromSave(rawSaveData: unknown): {
  keys: string[];
  cardWishes: Record<string, number>;
  nameOverrides: Record<string, string>;
  favorites: string[];
  gifted: string[];
} {
  const empty = { keys: [], cardWishes: {}, nameOverrides: {}, favorites: [], gifted: [] };
  if (!rawSaveData || typeof rawSaveData !== 'object') return empty;
  const obj = rawSaveData as Record<string, unknown>;
  const keys = Array.isArray(obj.keys)
    ? [...new Set(obj.keys.filter((k): k is string => typeof k === 'string' && CARD_KEY_REGEX.test(k)))]
    : [];
  const present = new Set(keys);
  const favorites = Array.isArray(obj.favorites)
    ? [...new Set(obj.favorites.filter((k): k is string => typeof k === 'string' && present.has(k)))]
    : [];
  const gifted = Array.isArray(obj.gifted)
    ? [...new Set(obj.gifted.filter((k): k is string => typeof k === 'string' && present.has(k)))]
    : [];
  const cardWishes: Record<string, number> = {};
  if (obj.cardWishes && typeof obj.cardWishes === 'object') {
    for (const [k, v] of Object.entries(obj.cardWishes as Record<string, unknown>)) {
      if (present.has(k) && Number.isInteger(v) && (v as number) > 0 && (v as number) < 1000) {
        cardWishes[k] = v as number;
      }
    }
  }
  const nameOverrides: Record<string, string> = {};
  if (obj.nameOverrides && typeof obj.nameOverrides === 'object') {
    for (const [k, v] of Object.entries(obj.nameOverrides as Record<string, unknown>)) {
      if (present.has(k) && typeof v === 'string' && v.trim()) {
        nameOverrides[k] = v.trim().slice(0, 24);
      }
    }
  }
  return { keys, cardWishes, nameOverrides, favorites, gifted };
}

/** Admin-console user row assembled from profile, leaderboard entry and auth user. */
export function formatSupabaseAdminUserSummary(
  profile: Record<string, any>,
  entry: Record<string, any> | undefined,
  authUser: User | null | undefined,
) {
  const role = typeof authUser?.app_metadata?.role === 'string' ? authUser.app_metadata.role : 'player';
  const authBanned = isAuthUserBanned(authUser);
  const lastSignInAt = authUser?.last_sign_in_at ?? null;
  const recentMs = 5 * 60_000;
  const activeTs = Math.max(
    lastSignInAt ? Date.parse(lastSignInAt) || 0 : 0,
    entry?.updated_at ? Date.parse(String(entry.updated_at)) || 0 : 0,
  );
  const isRecentlyActive = activeTs > 0 && Date.now() - activeTs <= recentMs;
  return {
    id: profile.id as string,
    username: profile.username as string,
    displayName: profile.display_name as string,
    avatarCardKey: (profile.avatar_card_key as string | null) ?? null,
    bio: typeof profile.bio === 'string' ? profile.bio : '',
    archivePublic: profile.archive_public === undefined ? true : Boolean(profile.archive_public),
    acceptGifts: profile.accept_gifts === undefined ? true : Boolean(profile.accept_gifts),
    isBanned: Boolean(profile.is_banned) || authBanned,
    leaderboardHidden: Boolean(profile.leaderboard_hidden),
    role,
    createdAt: (profile.created_at as string) ?? authUser?.created_at ?? null,
    updatedAt: (profile.updated_at as string) ?? null,
    lastSignInAt,
    isOnline: isRecentlyActive,
    sseConnected: false,
    onlineConnections: 0,
    lastActiveAt: activeTs > 0 ? new Date(activeTs).toISOString() : lastSignInAt,
    device: null as string | null,
    ipMasked: null as string | null,
    stats: entry
      ? {
          level: Number(entry.level ?? 1),
          totalCards: Number(entry.total_cards ?? 0),
          historicalUnique: Number(entry.historical_unique ?? 0),
          draws: Number(entry.draws ?? 0),
          chronicles: Number(entry.chronicles ?? 0),
          urCount: Number(entry.ur_count ?? 0),
          ssrCount: Number(entry.ssr_count ?? 0),
          srCount: Number(entry.sr_count ?? 0),
          litRegions: Number(entry.lit_regions ?? 0),
          nationsCount: Number(entry.nations_count ?? 0),
          timeSpanYears: Number(entry.time_span_years ?? 0),
          topCardScore: Number(entry.top_card_score ?? 0),
          topCardTier: Number(entry.top_card_tier ?? 0),
          topCardKey: (entry.top_card_key as string | null) ?? null,
          topCardName: (entry.top_card_name as string | null) ?? null,
          luckRateBp: Number(entry.luck_rate_bp ?? 0),
          luckTitle: String(entry.luck_title ?? '初入史册'),
          compositeScore: Number(entry.composite_score ?? 0),
          updatedAt: (entry.updated_at as string) ?? null,
        }
      : null,
  };
}
