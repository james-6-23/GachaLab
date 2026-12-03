import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

interface SseClient {
  id: string;
  userId: string;
  res: ServerResponse;
  heartbeat: ReturnType<typeof setInterval>;
  connectedAtMs: number;
  lastSeenAtMs: number;
  ip: string;
  userAgent: string;
  device: string;
}

interface RecentUserActivity {
  userId: string;
  firstSeenAtMs: number;
  lastActiveAtMs: number;
  ip: string;
  userAgent: string;
  device: string;
  lastRoute: string;
}

interface RealtimeTicket {
  userId: string;
  expiresAt: number;
}

export interface OnlineUserPresence {
  userId: string;
  sseConnected: boolean;
  connections: number;
  connectedAt: string;
  lastActiveAt: string;
  device: string;
  ipMasked: string;
  currentRoute: string;
}

export interface PresenceSnapshot {
  onlineUsersCount: number;
  sseConnections: number;
  activeVisitors5m: number;
  onlineUsers: OnlineUserPresence[];
  onlineUserIds: Set<string>;
}

const TICKET_TTL_MS = 60_000;
const HEARTBEAT_MS = 25_000;
const MAX_TICKETS = 5000;
const RECENT_USER_ONLINE_MS = 3 * 60_000;
const ACTIVE_VISITOR_WINDOW_MS = 5 * 60_000;
const MAX_TRACKED_VISITORS = 10_000;

export function parseDeviceLabel(uaRaw: string | undefined): string {
  const ua = (uaRaw ?? '').trim();
  if (!ua) return '未知设备';

  let os = '桌面';
  if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = '浏览器';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/MicroMessenger/i.test(ua)) browser = '微信';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Chrome\//i.test(ua) || /CriOS/i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua)) browser = 'Safari';
  else if (/curl|python|node|undici/i.test(ua)) browser = 'CLI/脚本';

  return `${os} · ${browser}`;
}

export function maskIpAddress(ipRaw: string | undefined): string {
  const ip = (ipRaw ?? '').trim().replace(/^::ffff:/, '');
  if (!ip || ip === 'unknown') return '-';
  if (ip === '::1' || ip === '127.0.0.1') return ip;
  if (ip.includes('.')) {
    const parts = ip.split('.');
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.*.*`;
  }
  if (ip.includes(':')) {
    const parts = ip.split(':').filter(Boolean);
    if (parts.length >= 2) return `${parts[0]}:${parts[1]}:*:*`;
  }
  return ip.slice(0, 16);
}

/**
 * Lightweight zero-dependency in-memory SSE hub + online presence tracker.
 * Uses short-lived one-time tickets so long-lived JWTs never appear in URLs or logs.
 */
export class RealtimeHub {
  private readonly clientsByUser = new Map<string, Set<SseClient>>();
  private readonly recentUsers = new Map<string, RecentUserActivity>();
  private readonly activeVisitors = new Map<string, number>();
  private readonly tickets = new Map<string, RealtimeTicket>();
  private peakObserver: ((users: number, connections: number) => void) | null = null;

  setPeakObserver(fn: (users: number, connections: number) => void): void {
    this.peakObserver = fn;
  }

  issueTicket(userId: string): string {
    const now = Date.now();
    if (this.tickets.size >= MAX_TICKETS) {
      for (const [key, item] of this.tickets) {
        if (item.expiresAt <= now) this.tickets.delete(key);
      }
      if (this.tickets.size >= MAX_TICKETS) {
        const oldest = this.tickets.keys().next().value;
        if (oldest) this.tickets.delete(oldest);
      }
    }
    const token = crypto.randomBytes(24).toString('base64url');
    this.tickets.set(token, { userId, expiresAt: now + TICKET_TTL_MS });
    return token;
  }

  consumeTicket(token: string | null): string | null {
    if (!token) return null;
    const entry = this.tickets.get(token);
    if (!entry) return null;
    this.tickets.delete(token);
    if (entry.expiresAt <= Date.now()) return null;
    return entry.userId;
  }

  touchUserActivity(userId: string, ip: string, userAgent: string, route = '/'): void {
    const now = Date.now();
    const device = parseDeviceLabel(userAgent);
    const prev = this.recentUsers.get(userId);
    const keepFirst = prev && now - prev.lastActiveAtMs <= RECENT_USER_ONLINE_MS ? prev.firstSeenAtMs : now;
    this.recentUsers.set(userId, {
      userId,
      firstSeenAtMs: keepFirst,
      lastActiveAtMs: now,
      ip,
      userAgent,
      device,
      lastRoute: route,
    });
    this.notifyPeak();
  }

  touchVisitor(visitorHash: string): void {
    const now = Date.now();
    this.activeVisitors.set(visitorHash, now);
    if (this.activeVisitors.size > MAX_TRACKED_VISITORS) {
      this.pruneStale(now);
    }
  }

  attachClient(
    userId: string,
    req: IncomingMessage,
    res: ServerResponse,
    meta?: { ip?: string; userAgent?: string },
  ): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
    });

    const now = Date.now();
    const ip = meta?.ip ?? req.socket.remoteAddress ?? 'unknown';
    const userAgent = meta?.userAgent ?? String(req.headers['user-agent'] ?? '');
    const device = parseDeviceLabel(userAgent);

    // Flush headers & confirm connection immediately
    res.write(`retry: 3000\nevent: ready\ndata: ${JSON.stringify({ ok: true, ts: now })}\n\n`);

    const heartbeat = setInterval(() => {
      if (res.writableEnded || res.destroyed) {
        this.detachClient(client);
        return;
      }
      try {
        client.lastSeenAtMs = Date.now();
        res.write(`: ping ${client.lastSeenAtMs}\n\n`);
      } catch {
        this.detachClient(client);
      }
    }, HEARTBEAT_MS);
    heartbeat.unref?.();

    const client: SseClient = {
      id: crypto.randomUUID(),
      userId,
      res,
      heartbeat,
      connectedAtMs: now,
      lastSeenAtMs: now,
      ip,
      userAgent,
      device,
    };

    let bucket = this.clientsByUser.get(userId);
    if (!bucket) {
      bucket = new Set<SseClient>();
      this.clientsByUser.set(userId, bucket);
    }
    bucket.add(client);

    const prev = this.recentUsers.get(userId);
    this.recentUsers.set(userId, {
      userId,
      firstSeenAtMs: prev && now - prev.lastActiveAtMs <= RECENT_USER_ONLINE_MS ? prev.firstSeenAtMs : now,
      lastActiveAtMs: now,
      ip,
      userAgent,
      device,
      lastRoute: prev?.lastRoute ?? 'SSE 实时通道',
    });

    const cleanup = () => this.detachClient(client);
    req.on('close', cleanup);
    req.on('aborted', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);

    this.notifyPeak();
  }

  private detachClient(client: SseClient): void {
    clearInterval(client.heartbeat);
    const bucket = this.clientsByUser.get(client.userId);
    if (!bucket) return;
    bucket.delete(client);
    if (bucket.size === 0) {
      this.clientsByUser.delete(client.userId);
    }
  }

  disconnectUser(userId: string): void {
    this.recentUsers.delete(userId);
    const bucket = this.clientsByUser.get(userId);
    if (!bucket) return;
    for (const client of [...bucket]) {
      clearInterval(client.heartbeat);
      try {
        if (!client.res.writableEnded) client.res.end();
      } catch {}
    }
    this.clientsByUser.delete(userId);
  }

  publishToUser(userId: string, eventName: string, payload: unknown): number {
    const bucket = this.clientsByUser.get(userId);
    if (!bucket || bucket.size === 0) return 0;

    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    let delivered = 0;
    for (const client of [...bucket]) {
      if (client.res.writableEnded || client.res.destroyed) {
        this.detachClient(client);
        continue;
      }
      try {
        client.res.write(frame);
        client.lastSeenAtMs = Date.now();
        delivered++;
      } catch {
        this.detachClient(client);
      }
    }
    return delivered;
  }

  private pruneStale(now = Date.now()): void {
    for (const [uid, act] of this.recentUsers) {
      if (!this.clientsByUser.has(uid) && now - act.lastActiveAtMs > RECENT_USER_ONLINE_MS) {
        this.recentUsers.delete(uid);
      }
    }
    for (const [vh, ts] of this.activeVisitors) {
      if (now - ts > ACTIVE_VISITOR_WINDOW_MS) {
        this.activeVisitors.delete(vh);
      }
    }
  }

  private notifyPeak(): void {
    if (!this.peakObserver) return;
    const snap = this.getPresenceSnapshot();
    this.peakObserver(snap.onlineUsersCount, snap.sseConnections);
  }

  getPresenceSnapshot(now = Date.now()): PresenceSnapshot {
    this.pruneStale(now);
    const onlineUsers: OnlineUserPresence[] = [];
    const onlineUserIds = new Set<string>();
    let sseConnections = 0;

    const candidateIds = new Set<string>([...this.clientsByUser.keys(), ...this.recentUsers.keys()]);
    for (const userId of candidateIds) {
      const sseSet = this.clientsByUser.get(userId);
      const recent = this.recentUsers.get(userId);
      const hasSse = Boolean(sseSet && sseSet.size > 0);
      const hasRecent = Boolean(recent && now - recent.lastActiveAtMs <= RECENT_USER_ONLINE_MS);
      if (!hasSse && !hasRecent) continue;

      let earliestConnectedMs = recent?.firstSeenAtMs ?? now;
      let latestActiveMs = recent?.lastActiveAtMs ?? 0;
      let device = recent?.device ?? '未知设备';
      let ip = recent?.ip ?? 'unknown';
      const currentRoute = recent?.lastRoute ?? (hasSse ? '游戏中 (SSE)' : '/');

      if (hasSse && sseSet) {
        sseConnections += sseSet.size;
        for (const c of sseSet) {
          if (c.connectedAtMs < earliestConnectedMs) earliestConnectedMs = c.connectedAtMs;
          if (c.lastSeenAtMs >= latestActiveMs) {
            latestActiveMs = c.lastSeenAtMs;
            device = c.device;
            ip = c.ip;
          }
        }
      }

      onlineUserIds.add(userId);
      onlineUsers.push({
        userId,
        sseConnected: hasSse,
        connections: sseSet?.size ?? 0,
        connectedAt: new Date(earliestConnectedMs).toISOString(),
        lastActiveAt: new Date(Math.max(latestActiveMs, earliestConnectedMs)).toISOString(),
        device,
        ipMasked: maskIpAddress(ip),
        currentRoute,
      });
    }

    onlineUsers.sort((a, b) => {
      if (a.sseConnected !== b.sseConnected) return a.sseConnected ? -1 : 1;
      return b.lastActiveAt.localeCompare(a.lastActiveAt);
    });

    return {
      onlineUsersCount: onlineUsers.length,
      sseConnections,
      activeVisitors5m: Math.max(this.activeVisitors.size, onlineUsers.length),
      onlineUsers,
      onlineUserIds,
    };
  }

  getUserPresence(userId: string): OnlineUserPresence | null {
    const snap = this.getPresenceSnapshot();
    return snap.onlineUsers.find((u) => u.userId === userId) ?? null;
  }

  connectedUserCount(): number {
    return this.clientsByUser.size;
  }

  closeAll(): void {
    this.tickets.clear();
    this.recentUsers.clear();
    this.activeVisitors.clear();
    for (const bucket of this.clientsByUser.values()) {
      for (const client of bucket) {
        clearInterval(client.heartbeat);
        try {
          if (!client.res.writableEnded) client.res.end();
        } catch {}
      }
    }
    this.clientsByUser.clear();
  }
}
