import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { loadServerConfig } from '../server/config.js';
import { createRequestHandler } from '../server/routes.js';
import { normalizeTelemetryRoute, shouldIgnoreTelemetryPath } from '../server/trafficTracker.js';
import { maskIpAddress, parseDeviceLabel } from '../server/realtimeHub.js';

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gachalab-admin-analytics-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><body>GachaLab</body></html>');
  fs.writeFileSync(path.join(dir, 'admin.html'), '<!doctype html><html><body>Admin</body></html>');
  tempDirs.push(dir);
  return dir;
}

async function bootServer() {
  const dir = makeTempDir();
  const cfg = loadServerConfig({
    env: {
      DB_DRIVER: 'sqlite',
      SQLITE_PATH: path.join(dir, 'analytics.db'),
      ADMIN_USERNAMES: 'admin',
    },
    envPath: null,
    configPath: null,
    staticDir: dir,
  });
  const handler = createRequestHandler(cfg);
  const server = http.createServer((req, res) => {
    void handler(req, res);
  });
  cleanups.push(async () => {
    handler.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${addr.port}` };
}

async function registerUser(baseUrl: string, username: string, ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Chrome/130.0') {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': ua },
    body: JSON.stringify({ username, password: 'password123', displayName: `Nick-${username}` }),
  });
  const data = await res.json();
  expect(res.status).toBe(201);
  return { token: data.token as string, user: data.user as any };
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
});

describe('Admin telemetry helpers', () => {
  it('normalizes dynamic UUID routes and ignores static assets', () => {
    expect(
      normalizeTelemetryRoute('GET', '/api/players/11111111-2222-3333-4444-555555555555/archive'),
    ).toBe('GET /api/players/:id/archive');
    expect(
      normalizeTelemetryRoute('POST', '/api/gifts/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/claim'),
    ).toBe('POST /api/gifts/:id/claim');
    expect(normalizeTelemetryRoute('GET', '/')).toBe('PAGE /');
    expect(shouldIgnoreTelemetryPath('/healthz')).toBe(true);
    expect(shouldIgnoreTelemetryPath('/assets/main-abc.js')).toBe(true);
    expect(shouldIgnoreTelemetryPath('/api/events')).toBe(true);
    expect(shouldIgnoreTelemetryPath('/')).toBe(false);
    expect(shouldIgnoreTelemetryPath('/api/leaderboard')).toBe(false);
  });

  it('parses device labels and masks IPs cleanly', () => {
    expect(parseDeviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/135.0')).toBe(
      'macOS · Chrome',
    );
    expect(parseDeviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1')).toBe('iOS · Safari');
    expect(maskIpAddress('192.168.12.88')).toBe('192.168.*.*');
    expect(maskIpAddress('127.0.0.1')).toBe('127.0.0.1');
  });
});

describe('Admin analytics, online presence & full player binder API', () => {
  it('tracks PV/UV, player API routes, live SSE presence, online filter, and full private binder inspection', async () => {
    const { baseUrl } = await bootServer();

    const admin = await registerUser(baseUrl, 'admin');
    const alice = await registerUser(
      baseUrl,
      'alice',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/135.0',
    );
    const bob = await registerUser(
      baseUrl,
      'bob',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/135.0',
    );

    // Simulate two distinct visitors hitting game page (PV=2, UV>=2) + healthz (ignored)
    await fetch(`${baseUrl}/`, { headers: { 'User-Agent': 'VisitorA/1.0', 'X-Forwarded-For': '10.0.1.11' } });
    await fetch(`${baseUrl}/`, { headers: { 'User-Agent': 'VisitorB/1.0', 'X-Forwarded-For': '10.0.1.22' } });
    await fetch(`${baseUrl}/healthz`);

    // Alice saves collection & marks her archive private so we verify admin bypasses archivePublic=false
    const saveRes = await fetch(`${baseUrl}/api/save`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/135.0',
      },
      body: JSON.stringify({
        saveData: {
          keys: ['100:25', '200:40'],
          favorites: ['100:25'],
          gifted: ['200:40'],
          cardWishes: { '100:25': 3 },
          nameOverrides: { '100:25': '星辰旅人' },
        },
        snapshot: { level: 12, totalCards: 2, draws: 5, historicalUnique: 0, urCount: 0, ssrCount: 1, srCount: 1 },
      }),
    });
    expect(saveRes.status).toBe(200);

    await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${alice.token}` },
      body: JSON.stringify({ bio: '隐藏图鉴测试签名', archivePublic: false, acceptGifts: true }),
    });

    // Attach live SSE stream for Alice
    const ticketRes = await fetch(`${baseUrl}/api/realtime/ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    const { ticket } = (await ticketRes.json()) as { ticket: string };
    const sseAbort = new AbortController();
    const ssePromise = fetch(`${baseUrl}/api/events?ticket=${encodeURIComponent(ticket)}`, {
      signal: sseAbort.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/135.0' },
    }).catch(() => null);
    cleanups.push(() => sseAbort.abort());

    // Wait briefly for SSE handshake
    await new Promise((r) => setTimeout(r, 80));

    // Fetch /api/admin/analytics
    const analyticsRes = await fetch(`${baseUrl}/api/admin/analytics`, {
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    expect(analyticsRes.status).toBe(200);
    const analytics = await analyticsRes.json();

    expect(analytics.presence.onlineUsersCount).toBeGreaterThanOrEqual(2);
    expect(analytics.presence.sseConnections).toBe(1);
    expect(analytics.presence.peakOnlineToday).toBeGreaterThanOrEqual(2);
    const aliceOnline = analytics.presence.onlineUsers.find((u: any) => u.username === 'alice');
    expect(aliceOnline).toBeDefined();
    expect(aliceOnline.sseConnected).toBe(true);
    expect(aliceOnline.connections).toBe(1);
    expect(aliceOnline.device).toBe('macOS · Chrome');

    expect(analytics.traffic.todayPv).toBe(2);
    expect(analytics.traffic.todayUv).toBeGreaterThanOrEqual(2);
    expect(analytics.traffic.todayApiRequests).toBeGreaterThanOrEqual(4);
    expect(analytics.traffic.hourly24h).toHaveLength(24);
    expect(analytics.traffic.daily7d).toHaveLength(7);
    expect(analytics.traffic.topRoutes.some((r: any) => r.route === 'PUT /api/save')).toBe(true);
    // Admin polling routes must NOT pollute player topRoutes
    expect(analytics.traffic.topRoutes.some((r: any) => r.route.includes('/api/admin/'))).toBe(false);

    expect(analytics.game.totalUsers).toBe(3);
    expect(analytics.game.newUsersToday).toBe(3);

    // filter=online returns online users with presence flags
    const onlineUsersRes = await fetch(`${baseUrl}/api/admin/users?filter=online`, {
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    expect(onlineUsersRes.status).toBe(200);
    const onlineList = await onlineUsersRes.json();
    expect(onlineList.users.some((u: any) => u.username === 'alice' && u.isOnline && u.sseConnected)).toBe(true);

    // Admin detail endpoint bypasses archivePublic=false and exposes full collection + bio + giftStats
    const detailRes = await fetch(`${baseUrl}/api/admin/users/${alice.user.id}`, {
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    expect(detailRes.status).toBe(200);
    const detail = await detailRes.json();
    expect(detail.user.archivePublic).toBe(false);
    expect(detail.user.bio).toBe('隐藏图鉴测试签名');
    expect(detail.user.isOnline).toBe(true);
    expect(detail.collection.keys).toEqual(['100:25', '200:40']);
    expect(detail.collection.favorites).toEqual(['100:25']);
    expect(detail.collection.gifted).toEqual(['200:40']);
    expect(detail.collection.nameOverrides['100:25']).toBe('星辰旅人');
    expect(detail.giftStats).toMatchObject({ sentTotal: 0, claimedReceived: 0, pendingReceived: 0 });

    // Even if admin saves high stats, admin must NEVER appear on leaderboard or public player search
    const adminSaveRes = await fetch(`${baseUrl}/api/save`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${admin.token}`,
      },
      body: JSON.stringify({
        saveData: { keys: ['100:25', '200:40'] },
        snapshot: { level: 99, totalCards: 500, draws: 999, historicalUnique: 50, urCount: 10, ssrCount: 20, srCount: 30 },
      }),
    });
    expect(adminSaveRes.status).toBe(200);

    const lbRes = await fetch(`${baseUrl}/api/leaderboard?board=composite`);
    const lbData = await lbRes.json();
    expect(lbData.rows.some((r: any) => r.username === 'admin')).toBe(false);
    expect(lbData.rows.some((r: any) => r.username === 'alice')).toBe(true);

    const searchRes = await fetch(`${baseUrl}/api/players?q=admin`);
    const searchData = await searchRes.json();
    expect(searchData.players.some((p: any) => p.username === 'admin')).toBe(false);

    // Banning Bob removes him from online presence immediately
    const banRes = await fetch(`${baseUrl}/api/admin/users/${bob.user.id}/ban`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ banned: true, reason: 'test disconnect' }),
    });
    expect(banRes.status).toBe(200);

    const afterBanRes = await fetch(`${baseUrl}/api/admin/users/${bob.user.id}`, {
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    const afterBan = await afterBanRes.json();
    expect(afterBan.user.isBanned).toBe(true);
    expect(afterBan.user.isOnline).toBe(false);

    sseAbort.abort();
    await ssePromise;
  });
});
