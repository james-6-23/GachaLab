import crypto from 'node:crypto';
import type { SqliteStore } from './sqliteDb.js';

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

export interface TrafficAnalyticsSummary {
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
}

interface MemHourlyBucket {
  pageViews: number;
  apiRequests: number;
  adminRequests: number;
  error4xx: number;
  error5xx: number;
  latencySumMs: number;
  latencyCount: number;
}

interface MemRouteBucket {
  hits: number;
  errors: number;
  latencySumMs: number;
}

interface MemPeakBucket {
  peakUsers: number;
  peakConnections: number;
  peakAt: string;
}

const UUID_SEG_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const STATIC_EXT_REGEX = /\.(?:js|mjs|css|map|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|eot|txt|json|xml|wasm)$/i;
const MAX_LATENCY_RING = 500;
const RPM_WINDOW_MS = 60_000;

export function utcHourKey(date = new Date()): string {
  return date.toISOString().slice(0, 13); // 'YYYY-MM-DDTHH'
}

export function utcDayKey(date = new Date()): string {
  return date.toISOString().slice(0, 10); // 'YYYY-MM-DD'
}

export function normalizeTelemetryRoute(method: string, pathname: string): string {
  const cleanPath = pathname.replace(UUID_SEG_REGEX, ':id').replace(/\/+$/, '') || '/';
  if (cleanPath.startsWith('/api/')) {
    return `${method.toUpperCase()} ${cleanPath}`;
  }
  if (cleanPath === '/admin' || cleanPath === '/admin.html') return 'PAGE /admin';
  if (cleanPath === '/' || cleanPath === '/index.html') return 'PAGE /';
  return `PAGE ${cleanPath.slice(0, 48)}`;
}

export function shouldIgnoreTelemetryPath(pathname: string): boolean {
  if (pathname === '/healthz' || pathname === '/favicon.ico') return true;
  if (pathname.startsWith('/assets/') || pathname.startsWith('/fonts/')) return true;
  if (pathname === '/api/events') return true; // Long-lived SSE stream tracked separately by RealtimeHub
  if (!pathname.startsWith('/api/') && pathname !== '/admin.html' && pathname !== '/index.html' && STATIC_EXT_REGEX.test(pathname)) {
    return true;
  }
  return false;
}

export class TrafficTracker {
  private readonly store: SqliteStore | null;
  private readonly startedAtMs = Date.now();
  private readonly visitorSalt: string;
  private readonly recentLatencies: number[] = [];
  private readonly recentReqTimestamps: number[] = [];

  // In-memory fallback (used when store is null, e.g. Supabase mode)
  private readonly memHourly = new Map<string, MemHourlyBucket>();
  private readonly memVisitors = new Map<string, Set<string>>();
  private readonly memRoutes = new Map<string, Map<string, MemRouteBucket>>();
  private readonly memPeaks = new Map<string, MemPeakBucket>();

  constructor(store: SqliteStore | null) {
    this.store = store;
    this.visitorSalt = crypto.randomBytes(16).toString('hex');
  }

  uptimeSeconds(): number {
    return Math.max(0, Math.floor((Date.now() - this.startedAtMs) / 1000));
  }

  hashVisitor(ip: string, userAgent: string, dayKey = utcDayKey()): string {
    return crypto
      .createHash('sha256')
      .update(`${dayKey}|${this.visitorSalt}|${ip}|${userAgent.slice(0, 160)}`)
      .digest('hex')
      .slice(0, 16);
  }

  recordOnlinePeak(onlineUsers: number, connections: number): void {
    if (onlineUsers <= 0 && connections <= 0) return;
    const now = new Date();
    const dayKey = utcDayKey(now);
    const nowIso = now.toISOString();

    if (this.store) {
      this.store.upsertOnlineDailyPeak(dayKey, onlineUsers, connections, nowIso);
      return;
    }

    const prev = this.memPeaks.get(dayKey);
    if (!prev || onlineUsers > prev.peakUsers || (onlineUsers === prev.peakUsers && connections > prev.peakConnections)) {
      this.memPeaks.set(dayKey, {
        peakUsers: Math.max(onlineUsers, prev?.peakUsers ?? 0),
        peakConnections: Math.max(connections, prev?.peakConnections ?? 0),
        peakAt: nowIso,
      });
    }
  }

  recordRequest(input: {
    method: string;
    pathname: string;
    statusCode: number;
    durationMs: number;
    ip: string;
    userAgent: string;
    isAuthed: boolean;
  }): { visitorHash: string | null } {
    if (shouldIgnoreTelemetryPath(input.pathname)) {
      return { visitorHash: null };
    }

    const now = new Date();
    const nowMs = now.getTime();
    const dayKey = utcDayKey(now);
    const hourKey = utcHourKey(now);
    const nowIso = now.toISOString();
    const isAdminApi = input.pathname.startsWith('/api/admin/');
    const isAdminPage = input.pathname === '/admin' || input.pathname === '/admin.html';
    const isApi = input.pathname.startsWith('/api/');
    const isPageView = !isApi && (input.method === 'GET' || input.method === 'HEAD') && !isAdminPage;

    const durationMs = Math.max(0, Math.min(60_000, Math.round(input.durationMs)));
    const is4xx = input.statusCode >= 400 && input.statusCode < 500;
    const is5xx = input.statusCode >= 500;
    const route = normalizeTelemetryRoute(input.method, input.pathname);
    const visitorHash = this.hashVisitor(input.ip, input.userAgent, dayKey);

    // Track in-memory rolling latency & RPM for player traffic (exclude admin polling)
    if (!isAdminApi && !isAdminPage) {
      this.recentReqTimestamps.push(nowMs);
      while (this.recentReqTimestamps.length > 0 && nowMs - this.recentReqTimestamps[0] > RPM_WINDOW_MS) {
        this.recentReqTimestamps.shift();
      }
      if (isApi) {
        this.recentLatencies.push(durationMs);
        if (this.recentLatencies.length > MAX_LATENCY_RING) {
          this.recentLatencies.shift();
        }
      }
    }

    if (this.store) {
      this.store.recordTrafficHit({
        hourKey,
        dayKey,
        nowIso,
        visitorHash,
        isAuthed: input.isAuthed,
        isPageView,
        isPlayerApi: isApi && !isAdminApi,
        isAdminApi,
        is4xx: !isAdminApi && is4xx,
        is5xx: !isAdminApi && is5xx,
        durationMs: !isAdminApi && isApi ? durationMs : 0,
        countLatency: !isAdminApi && isApi,
        route: !isAdminApi ? route : null,
        routeError: !isAdminApi && (is4xx || is5xx),
        trackVisitor: !isAdminApi && !isAdminPage,
      });
      return { visitorHash: !isAdminApi && !isAdminPage ? visitorHash : null };
    }

    // In-memory fallback for non-SQLite backends
    const h = this.memHourly.get(hourKey) ?? {
      pageViews: 0,
      apiRequests: 0,
      adminRequests: 0,
      error4xx: 0,
      error5xx: 0,
      latencySumMs: 0,
      latencyCount: 0,
    };
    if (isPageView) h.pageViews += 1;
    if (isApi && !isAdminApi) {
      h.apiRequests += 1;
      h.latencySumMs += durationMs;
      h.latencyCount += 1;
    }
    if (isAdminApi) h.adminRequests += 1;
    if (!isAdminApi && is4xx) h.error4xx += 1;
    if (!isAdminApi && is5xx) h.error5xx += 1;
    this.memHourly.set(hourKey, h);

    if (!isAdminApi && !isAdminPage) {
      let vset = this.memVisitors.get(dayKey);
      if (!vset) {
        vset = new Set<string>();
        this.memVisitors.set(dayKey, vset);
      }
      vset.add(visitorHash);
    }

    if (!isAdminApi) {
      let rmap = this.memRoutes.get(dayKey);
      if (!rmap) {
        rmap = new Map<string, MemRouteBucket>();
        this.memRoutes.set(dayKey, rmap);
      }
      const rb = rmap.get(route) ?? { hits: 0, errors: 0, latencySumMs: 0 };
      rb.hits += 1;
      if (is4xx || is5xx) rb.errors += 1;
      rb.latencySumMs += durationMs;
      rmap.set(route, rb);
    }

    return { visitorHash: !isAdminApi && !isAdminPage ? visitorHash : null };
  }

  private computeP95Latency(): number {
    if (this.recentLatencies.length === 0) return 0;
    const sorted = [...this.recentLatencies].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    return sorted[idx];
  }

  private computeRpm(nowMs = Date.now()): number {
    while (this.recentReqTimestamps.length > 0 && nowMs - this.recentReqTimestamps[0] > RPM_WINDOW_MS) {
      this.recentReqTimestamps.shift();
    }
    return this.recentReqTimestamps.length;
  }

  getAnalytics(newUsersByDay: Map<string, number>, currentOnlineUsers = 0, currentSseConnections = 0): TrafficAnalyticsSummary {
    const now = new Date();
    const todayKey = utcDayKey(now);

    // Build 24 hourly buckets ending at current UTC hour
    const hourKeys: string[] = [];
    for (let i = 23; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 3600_000);
      hourKeys.push(utcHourKey(d));
    }

    // Build 7 daily buckets ending today
    const dayKeys: string[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86_400_000);
      dayKeys.push(utcDayKey(d));
    }

    let hourlyRows = new Map<string, MemHourlyBucket>();
    let dailyUvMap = new Map<string, number>();
    let peakMap = new Map<string, MemPeakBucket>();
    let topRoutes: TopRouteStat[] = [];

    if (this.store) {
      const raw = this.store.queryTrafficWindow(dayKeys[0], todayKey);
      hourlyRows = raw.hourlyByKey;
      dailyUvMap = raw.uvByDay;
      peakMap = raw.peakByDay;
      topRoutes = raw.topRoutesToday;
    } else {
      hourlyRows = this.memHourly;
      for (const dk of dayKeys) {
        dailyUvMap.set(dk, this.memVisitors.get(dk)?.size ?? 0);
      }
      peakMap = this.memPeaks;
      const todayRoutes = this.memRoutes.get(todayKey);
      if (todayRoutes) {
        topRoutes = [...todayRoutes.entries()]
          .map(([route, b]) => ({
            route,
            hits: b.hits,
            errors: b.errors,
            avgLatencyMs: b.hits > 0 ? Math.round(b.latencySumMs / b.hits) : 0,
          }))
          .sort((a, b) => b.hits - a.hits)
          .slice(0, 8);
      }
    }

    const hourly24h: HourlyTrafficPoint[] = hourKeys.map((hk) => {
      const b = hourlyRows.get(hk);
      const pv = b?.pageViews ?? 0;
      const api = b?.apiRequests ?? 0;
      const errors = (b?.error4xx ?? 0) + (b?.error5xx ?? 0);
      const avgLatencyMs = b && b.latencyCount > 0 ? Math.round(b.latencySumMs / b.latencyCount) : 0;
      return {
        hourKey: hk,
        label: `${hk.slice(11, 13)}:00`,
        pv,
        api,
        errors,
        avgLatencyMs,
      };
    });

    // Aggregate hourly rows by day for the 7-day window
    const dailyAgg = new Map<
      string,
      { pv: number; api: number; admin: number; e4xx: number; e5xx: number; latSum: number; latCnt: number }
    >();
    for (const [hk, b] of hourlyRows.entries()) {
      const dk = hk.slice(0, 10);
      const prev = dailyAgg.get(dk) ?? { pv: 0, api: 0, admin: 0, e4xx: 0, e5xx: 0, latSum: 0, latCnt: 0 };
      prev.pv += b.pageViews;
      prev.api += b.apiRequests;
      prev.admin += b.adminRequests;
      prev.e4xx += b.error4xx;
      prev.e5xx += b.error5xx;
      prev.latSum += b.latencySumMs;
      prev.latCnt += b.latencyCount;
      dailyAgg.set(dk, prev);
    }

    const daily7d: DailyTrafficPoint[] = dayKeys.map((dk) => {
      const agg = dailyAgg.get(dk);
      const peak = peakMap.get(dk);
      const peakOnline = dk === todayKey ? Math.max(peak?.peakUsers ?? 0, currentOnlineUsers) : (peak?.peakUsers ?? 0);
      return {
        dayKey: dk,
        label: `${dk.slice(5, 7)}/${dk.slice(8, 10)}`,
        pv: agg?.pv ?? 0,
        uv: dailyUvMap.get(dk) ?? 0,
        api: agg?.api ?? 0,
        errors: (agg?.e4xx ?? 0) + (agg?.e5xx ?? 0),
        newUsers: newUsersByDay.get(dk) ?? 0,
        peakOnline,
      };
    });

    const todayAgg = dailyAgg.get(todayKey);
    const todayPv = todayAgg?.pv ?? 0;
    const todayUv = dailyUvMap.get(todayKey) ?? 0;
    const todayApiRequests = todayAgg?.api ?? 0;
    const todayAdminRequests = todayAgg?.admin ?? 0;
    const todayErrors4xx = todayAgg?.e4xx ?? 0;
    const todayErrors5xx = todayAgg?.e5xx ?? 0;
    const totalTodayTracked = todayPv + todayApiRequests;
    const todayErrorRatePct =
      totalTodayTracked > 0 ? Number((((todayErrors4xx + todayErrors5xx) / totalTodayTracked) * 100).toFixed(2)) : 0;
    const avgLatencyMs = todayAgg && todayAgg.latCnt > 0 ? Math.round(todayAgg.latSum / todayAgg.latCnt) : 0;

    let pv7d = 0;
    let uv7d = 0;
    let api7d = 0;
    for (const d of daily7d) {
      pv7d += d.pv;
      uv7d += d.uv;
      api7d += d.api;
    }

    const todayPeak = peakMap.get(todayKey);
    const peakOnlineToday = Math.max(todayPeak?.peakUsers ?? 0, currentOnlineUsers);
    const peakConnectionsToday = Math.max(todayPeak?.peakConnections ?? 0, currentSseConnections);
    const peakAt = todayPeak?.peakAt ?? (peakOnlineToday > 0 ? now.toISOString() : null);

    return {
      todayPv,
      todayUv,
      todayApiRequests,
      todayAdminRequests,
      todayErrors4xx,
      todayErrors5xx,
      todayErrorRatePct,
      avgLatencyMs,
      p95LatencyMs: this.computeP95Latency(),
      requestsPerMin: this.computeRpm(),
      pv7d,
      uv7d,
      api7d,
      peakOnlineToday,
      peakConnectionsToday,
      peakAt,
      hourly24h,
      daily7d,
      topRoutes,
    };
  }
}
