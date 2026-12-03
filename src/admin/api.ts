export interface AdminIdentity {
  id: string;
  username: string;
  displayName: string;
}

export interface AdminDashboardStats {
  totalUsers: number;
  bannedUsers: number;
  hiddenUsers: number;
  rankedUsers: number;
  totalDraws: number;
  totalCollectedCards: number;
}

export interface HourlyTrafficPoint {
  hourKey: string;
  label: string;
  pv: number;
  api: number;
  errors: number;
  avgLatencyMs: number;
}

export interface DailyTrafficPoint {
  dayKey: string;
  label: string;
  pv: number;
  uv: number;
  api: number;
  errors: number;
  newUsers: number;
  peakOnline: number;
}

export interface TopRouteStat {
  route: string;
  hits: number;
  errors: number;
  avgLatencyMs: number;
}

export interface OnlineUserItem {
  id: string;
  username: string;
  displayName: string;
  avatarCardKey: string | null;
  role: string;
  level: number;
  totalCards: number;
  compositeScore: number;
  sseConnected: boolean;
  connections: number;
  connectedAt: string;
  lastActiveAt: string;
  device: string;
  ipMasked: string;
  currentRoute: string;
}

export interface AdminAnalyticsPayload {
  generatedAt: string;
  uptimeSeconds: number;
  presence: {
    onlineUsersCount: number;
    sseConnections: number;
    activeVisitors5m: number;
    peakOnlineToday: number;
    peakConnectionsToday: number;
    peakAt: string | null;
    onlineUsers: OnlineUserItem[];
  };
  traffic: {
    todayPv: number;
    todayUv: number;
    todayApiRequests: number;
    todayAdminRequests: number;
    todayErrors4xx: number;
    todayErrors5xx: number;
    todayErrorRatePct: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    requestsPerMin: number;
    pv7d: number;
    uv7d: number;
    api7d: number;
    peakOnlineToday: number;
    peakConnectionsToday: number;
    peakAt: string | null;
    hourly24h: HourlyTrafficPoint[];
    daily7d: DailyTrafficPoint[];
    topRoutes: TopRouteStat[];
  };
  game: {
    totalUsers: number;
    newUsersToday: number;
    newUsers7d: number;
    dauToday: number;
    activeUsers7d: number;
    bannedUsers: number;
    hiddenUsers: number;
    rankedUsers: number;
    totalDraws: number;
    totalCollectedCards: number;
    giftsTotal: number;
    giftsToday: number;
    giftsClaimedToday: number;
    giftsPending: number;
  };
}

export interface AdminUserStats {
  level: number;
  totalCards: number;
  historicalUnique: number;
  draws: number;
  chronicles: number;
  urCount: number;
  ssrCount: number;
  srCount: number;
  litRegions?: number;
  nationsCount?: number;
  timeSpanYears?: number;
  topCardScore: number;
  topCardTier: number;
  topCardKey: string | null;
  topCardName: string | null;
  luckRateBp: number;
  luckTitle: string;
  compositeScore: number;
  updatedAt: string | null;
}

export interface AdminUserSummary {
  id: string;
  username: string;
  displayName: string;
  avatarCardKey: string | null;
  bio?: string;
  archivePublic?: boolean;
  acceptGifts?: boolean;
  isBanned: boolean;
  leaderboardHidden: boolean;
  role: string;
  createdAt: string | null;
  updatedAt: string | null;
  lastSignInAt: string | null;
  isOnline?: boolean;
  sseConnected?: boolean;
  onlineConnections?: number;
  lastActiveAt?: string | null;
  device?: string | null;
  ipMasked?: string | null;
  stats: AdminUserStats | null;
}

export interface AdminUserCollection {
  keys: string[];
  cardWishes: Record<string, number>;
  nameOverrides: Record<string, string>;
  favorites: string[];
  gifted: string[];
}

export interface AdminUserGiftStats {
  sentTotal: number;
  sentToday: number;
  claimedReceived: number;
  pendingReceived: number;
  receivedToday: number;
}

export interface AdminUserDetail {
  user: AdminUserSummary;
  saveMeta: {
    saveVersion: number;
    revision: number;
    clientUpdatedAt: string | null;
    updatedAt: string | null;
    sizeBytes: number;
    keysCount: number;
    favoritesCount: number;
  } | null;
  collection?: AdminUserCollection;
  giftStats?: AdminUserGiftStats;
}

export interface AuditLogRow {
  id: number;
  admin_user_id: string | null;
  admin_username: string;
  action: string;
  target_user_id: string | null;
  target_username: string | null;
  detail: Record<string, unknown>;
  created_at: string;
}

type TokenProvider = () => Promise<string | null>;

async function requestAdmin<T>(
  getToken: TokenProvider,
  path: string,
  init: RequestInit = {},
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  const token = await getToken();
  if (!token) {
    return { ok: false, status: 401, error: '未登录或会话已过期' };
  }

  try {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const res = await fetch(path, { ...init, headers, cache: 'no-store' });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: typeof payload.error === 'string' ? payload.error : `请求失败 (${res.status})`,
      };
    }
    return { ok: true, data: payload as T };
  } catch (err) {
    return { ok: false, status: 0, error: `网络错误：${(err as Error).message || '连接中断'}` };
  }
}

export function createAdminApi(getToken: TokenProvider) {
  return {
    me: () => requestAdmin<{ ok: true; admin: AdminIdentity }>(getToken, '/api/admin/me'),
    stats: () => requestAdmin<AdminDashboardStats>(getToken, '/api/admin/stats'),
    analytics: () => requestAdmin<AdminAnalyticsPayload>(getToken, '/api/admin/analytics'),
    listUsers: (params: { q: string; filter: string; page: number; pageSize: number }) => {
      const sp = new URLSearchParams({
        q: params.q,
        filter: params.filter,
        page: String(params.page),
        pageSize: String(params.pageSize),
      });
      return requestAdmin<{ users: AdminUserSummary[]; total: number; page: number; pageSize: number }>(
        getToken,
        `/api/admin/users?${sp.toString()}`,
      );
    },
    getUser: (id: string) => requestAdmin<AdminUserDetail>(getToken, `/api/admin/users/${encodeURIComponent(id)}`),
    resetPassword: (id: string, body: { password?: string; generate?: boolean }) =>
      requestAdmin<{ ok: true; temporaryPassword?: string }>(
        getToken,
        `/api/admin/users/${encodeURIComponent(id)}/reset-password`,
        { method: 'POST', body: JSON.stringify(body) },
      ),
    updateUser: (
      id: string,
      body: { displayName?: string; leaderboardHidden?: boolean; role?: 'admin' | 'player' },
    ) =>
      requestAdmin<{ ok: true }>(getToken, `/api/admin/users/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    setBan: (id: string, body: { banned: boolean; reason?: string }) =>
      requestAdmin<{ ok: true; banned: boolean }>(getToken, `/api/admin/users/${encodeURIComponent(id)}/ban`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    resetProgress: (id: string, body: { clearLeaderboard: boolean; clearSave: boolean }) =>
      requestAdmin<{ ok: true }>(getToken, `/api/admin/users/${encodeURIComponent(id)}/reset-progress`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    deleteUser: (id: string) =>
      requestAdmin<{ ok: true }>(getToken, `/api/admin/users/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    listAuditLogs: (page = 1, pageSize = 30) =>
      requestAdmin<{ logs: AuditLogRow[]; total: number; page: number; pageSize: number }>(
        getToken,
        `/api/admin/audit-logs?page=${page}&pageSize=${pageSize}`,
      ),
  };
}

export type AdminApiClient = ReturnType<typeof createAdminApi>;
