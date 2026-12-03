import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { loadServerConfig, parseDotEnv, toPublicConfig } from '../server/config.js';
import { SlidingWindowRateLimiter } from '../server/rateLimit.js';
import { createRequestHandler } from '../server/routes.js';

const tempDirs: string[] = [];
const activeCleanups: Array<() => Promise<void> | void> = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gachalab-test-'));
  tempDirs.push(dir);
  return dir;
}

async function startServer(
  handler: ReturnType<typeof createRequestHandler>,
): Promise<{ baseUrl: string; server: http.Server }> {
  const server = http.createServer((req, res) => {
    void handler(req, res);
  });
  activeCleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    handler.close();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${addr.port}`, server };
}

afterEach(async () => {
  while (activeCleanups.length) {
    const fn = activeCleanups.pop()!;
    await fn();
  }
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Server Config Loader, .env Parser & Security Redaction', () => {
  it('parses .env files cleanly and ignores comments/blank lines', () => {
    const parsed = parseDotEnv(`
      # comment
      DB_DRIVER=sqlite
      SQLITE_PATH="./data/test.db"
      ADMIN_USERNAMES='admin,mod1'
      PORT=4000 # inline comment
    `);
    expect(parsed.DB_DRIVER).toBe('sqlite');
    expect(parsed.SQLITE_PATH).toBe('./data/test.db');
    expect(parsed.ADMIN_USERNAMES).toBe('admin,mod1');
    expect(parsed.PORT).toBe('4000');
  });

  it('defaults to built-in SQLite when no Supabase config is provided, and honors DB_DRIVER=none', () => {
    const defaultCfg = loadServerConfig({ env: {}, envPath: null, configPath: null });
    expect(defaultCfg.backend).toBe('sqlite');
    expect(defaultCfg.mode).toBe('full');
    const pubSqlite = toPublicConfig(defaultCfg);
    expect(pubSqlite.backend).toBe('sqlite');
    expect(pubSqlite.features.admin).toBe(true);
    expect(pubSqlite.supabase).toBeNull();

    const offCfg = loadServerConfig({ env: { DB_DRIVER: 'none' }, envPath: null, configPath: null });
    expect(offCfg.backend).toBe('none');
    expect(offCfg.mode).toBe('standalone');
    expect(toPublicConfig(offCfg).features).toEqual({
      auth: false,
      leaderboard: false,
      cloudSave: false,
      social: false,
      admin: false,
      serverRegister: false,
    });
  });

  it('auto-selects Supabase when configured, supports ENV overrides, and never leaks secrets', () => {
    const dir = makeTempDir();
    const cfgFile = path.join(dir, 'config.json');
    fs.writeFileSync(
      cfgFile,
      JSON.stringify({
        supabase: {
          url: 'https://demo.supabase.co/',
          publishableKey: 'sb_publishable_file',
          secretKey: 'sb_secret_super_sensitive',
        },
        admin: {
          bootstrapUsernames: ['SuperAdmin'],
        },
      }),
    );

    const cfg = loadServerConfig({
      configPath: cfgFile,
      envPath: null,
      env: {
        SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_env_override',
      },
    });

    expect(cfg.backend).toBe('supabase');
    expect(cfg.mode).toBe('full');
    expect(cfg.supabaseUrl).toBe('https://demo.supabase.co');
    expect(cfg.supabasePublishableKey).toBe('sb_publishable_env_override');
    expect(cfg.supabaseSecretKey).toBe('sb_secret_super_sensitive');
    expect(cfg.bootstrapAdminUsernames).toEqual(['superadmin']);

    const pub = toPublicConfig(cfg);
    const serialized = JSON.stringify(pub);
    expect(pub.backend).toBe('supabase');
    expect(pub.mode).toBe('full');
    expect(pub.features.admin).toBe(true);
    expect(serialized).not.toContain('sb_secret_super_sensitive');
    expect(serialized).not.toContain('superadmin');
  });
});

describe('SlidingWindowRateLimiter', () => {
  it('enforces sliding window thresholds and recovers after window expiry', () => {
    const limiter = new SlidingWindowRateLimiter(1000, 2);
    expect(limiter.check('ip1', 100).allowed).toBe(true);
    expect(limiter.check('ip1', 200).allowed).toBe(true);
    const blocked = limiter.check('ip1', 300);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(limiter.check('ip1', 1200).allowed).toBe(true);
  });
});

describe('HTTP Server Routes (Standalone, Built-in SQLite, and Supabase Admin)', () => {
  it('serves standalone mode (DB_DRIVER=none), /admin page, SPA fallback, and blocks traversal', async () => {
    const staticDir = makeTempDir();
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><h1>GAME</h1>');
    fs.writeFileSync(path.join(staticDir, 'admin.html'), '<!doctype html><h1>ADMIN</h1>');

    const cfg = loadServerConfig({
      env: { DB_DRIVER: 'none' },
      envPath: null,
      configPath: null,
      staticDir,
    });
    const { baseUrl } = await startServer(createRequestHandler(cfg));

    const health = await fetch(`${baseUrl}/healthz`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true, mode: 'standalone', backend: 'none' });

    const pubCfg = await fetch(`${baseUrl}/api/config`);
    expect(pubCfg.status).toBe(200);
    expect((await pubCfg.json()).mode).toBe('standalone');

    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'password123' }),
    });
    expect(reg.status).toBe(503);

    const adminMe = await fetch(`${baseUrl}/api/admin/me`);
    expect(adminMe.status).toBe(503);

    expect(await (await fetch(`${baseUrl}/`)).text()).toContain('GAME');
    expect(await (await fetch(`${baseUrl}/admin`)).text()).toContain('ADMIN');

    const traversal = await fetch(`${baseUrl}/%2e%2e/package.json`);
    expect([403, 404]).toContain(traversal.status);
  });

  it('runs complete built-in SQLite flow: auth, cloud save, 5-board leaderboard, password reset session revocation, ban & audit logs', async () => {
    const dir = makeTempDir();
    const staticDir = path.join(dir, 'dist');
    fs.mkdirSync(staticDir);
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<h1>GAME</h1>');
    const sqlitePath = path.join(dir, 'data', 'test.db');

    const cfg = loadServerConfig({
      staticDir,
      envPath: null,
      configPath: null,
      env: {
        DB_DRIVER: 'sqlite',
        SQLITE_PATH: sqlitePath,
        AUTH_SECRET: 'super-secret-sqlite-hmac-key-do-not-leak',
        ADMIN_USERNAMES: 'admin',
      },
    });
    const { baseUrl } = await startServer(createRequestHandler(cfg));

    // Public config never leaks authSecret or sqlitePath
    const cfgRes = await fetch(`${baseUrl}/api/config`);
    const cfgText = await cfgRes.text();
    expect(cfgRes.status).toBe(200);
    expect(cfgText).not.toContain('super-secret-sqlite-hmac-key');
    expect(cfgText).not.toContain('test.db');
    expect(JSON.parse(cfgText)).toMatchObject({
      mode: 'full',
      backend: 'sqlite',
      supabase: null,
      features: { auth: true, leaderboard: true, cloudSave: true, admin: true, serverRegister: true },
    });

    // 1. Register bootstrap admin & regular player
    const adminReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'adminpassword', displayName: '馆长' }),
    });
    expect(adminReg.status).toBe(201);
    const adminData = await adminReg.json();
    expect(adminData.user.role).toBe('admin');
    expect(adminData.user.avatarCardKey).toMatch(/^px:[0-9a-f]{8}$/);
    const adminToken: string = adminData.token;

    const aliceReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'alicepassword', displayName: '爱丽丝' }),
    });
    expect(aliceReg.status).toBe(201);
    const aliceData = await aliceReg.json();
    expect(aliceData.user.role).toBe('player');
    const aliceToken: string = aliceData.token;
    const aliceId: string = aliceData.user.id;

    // Duplicate username rejected
    const dupReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'password123' }),
    });
    expect(dupReg.status).toBe(409);

    // 2. Player pushes cloud save + leaderboard snapshot (attempting spoofed compositeScore is ignored/recomputed!)
    const putSave = await fetch(`${baseUrl}/api/save`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        saveData: {
          keys: ['1:100'],
          level: { lv: 10, charge: 0, tints: [] },
          draws: 30,
          daily: { day: '2026-12-03', progress: [10, 1, 2], claimed: [true, true, true], bonus: true },
        },
        snapshot: {
          level: 10,
          totalCards: 25,
          historicalUnique: 4,
          draws: 30,
          chronicles: 60,
          urCount: 1,
          ssrCount: 2,
          srCount: 5,
          litRegions: 5,
          nationsCount: 8,
          timeSpanYears: 2000,
          topCardScore: 168,
          topCardTier: 4,
          topCardKey: '1:100',
          topCardName: '爱因斯坦',
          luckRateBp: 3200,
          luckTitle: '天选欧皇',
          compositeScore: 999999999, // spoof attempt
        },
      }),
    });
    expect(putSave.status).toBe(200);

    // Read cloud save back
    const getSave = await fetch(`${baseUrl}/api/save`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    expect(getSave.status).toBe(200);
    const savePayload = await getSave.json();
    expect(savePayload.save.saveData.draws).toBe(30);

    // Query leaderboard & my rank across multiple boards (including daily task progress)
    const lbRes = await fetch(
      `${baseUrl}/api/leaderboard?board=composite&day=2026-12-03&birthdayIds=1&dailyGoals=10,1,2`,
    );
    expect(lbRes.status).toBe(200);
    const lbData = await lbRes.json();
    expect(lbData.total).toBe(1);
    expect(lbData.rows[0].username).toBe('alice');
    // Server recomputed exact composite score (not spoofed 999999999)
    expect(lbData.rows[0].compositeScore).toBe(
      10 * 120 + 25 * 10 + 4 * 80 + 1 * 300 + 2 * 80 + 5 * 15 + 5 * 60 + 8 * 15 + 168 * 2,
    );
    expect(lbData.rows[0].tasks).toEqual({
      day: '2026-12-03',
      birthdayDone: 1,
      birthdayTotal: 1,
      birthdayComplete: true,
      dailyDone: 3,
      dailyTotal: 3,
      dailyBonus: true,
      dailyComplete: true,
    });

    // Next day resets daily quests while keeping birthday card ownership accurate
    const nextDayLb = await (
      await fetch(`${baseUrl}/api/leaderboard?board=composite&day=2026-12-04&birthdayIds=1,999&dailyGoals=10,1,2`)
    ).json();
    expect(nextDayLb.rows[0].tasks).toEqual({
      day: '2026-12-04',
      birthdayDone: 1,
      birthdayTotal: 2,
      birthdayComplete: false,
      dailyDone: 0,
      dailyTotal: 3,
      dailyBonus: false,
      dailyComplete: false,
    });

    const myLuckRank = await fetch(`${baseUrl}/api/leaderboard/me?board=luck`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    expect(myLuckRank.status).toBe(200);
    expect(await myLuckRank.json()).toMatchObject({ rank: 1, eligible: true });

    // 3. Regular player blocked from /api/admin/*
    expect(
      (await fetch(`${baseUrl}/api/admin/me`, { headers: { Authorization: `Bearer ${aliceToken}` } })).status,
    ).toBe(403);

    // 4. Admin inspects stats & users, hides alice from leaderboard
    const statsRes = await fetch(`${baseUrl}/api/admin/stats`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(statsRes.status).toBe(200);
    expect(await statsRes.json()).toMatchObject({ totalUsers: 2, rankedUsers: 1, bannedUsers: 0 });

    const hideRes = await fetch(`${baseUrl}/api/admin/users/${aliceId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ leaderboardHidden: true }),
    });
    expect(hideRes.status).toBe(200);
    const lbAfterHide = await (await fetch(`${baseUrl}/api/leaderboard?board=composite`)).json();
    expect(lbAfterHide.total).toBe(0);

    // 5. Admin resets alice's password -> old JWT immediately invalidated & new password logs in
    const resetRes = await fetch(`${baseUrl}/api/admin/users/${aliceId}/reset-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ generate: true }),
    });
    expect(resetRes.status).toBe(200);
    const { temporaryPassword } = await resetRes.json();
    expect(temporaryPassword).toHaveLength(12);

    // Old token immediately rejected (token_version bumped!)
    expect(
      (await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${aliceToken}` } })).status,
    ).toBe(401);

    // New password works!
    const newLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: temporaryPassword }),
    });
    expect(newLogin.status).toBe(200);
    const { token: freshAliceToken } = await newLogin.json();

    // 6. Admin bans alice -> fresh token immediately rejected & login blocked
    const banRes = await fetch(`${baseUrl}/api/admin/users/${aliceId}/ban`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ banned: true, reason: 'test ban' }),
    });
    expect(banRes.status).toBe(200);

    expect(
      (await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${freshAliceToken}` } })).status,
    ).toBe(401);
    const bannedLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: temporaryPassword }),
    });
    expect(bannedLogin.status).toBe(403);

    // 7. Audit logs recorded all actions without leaking password
    const auditRes = await fetch(`${baseUrl}/api/admin/audit-logs`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(auditRes.status).toBe(200);
    const auditText = await auditRes.text();
    expect(auditText).not.toContain(temporaryPassword);
    const auditJson = JSON.parse(auditText);
    expect(auditJson.total).toBeGreaterThanOrEqual(3);
  });

  it('remains fully compatible with Supabase admin mode (mocked client)', async () => {
    const staticDir = makeTempDir();
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<h1>GAME</h1>');

    const ADMIN_ID = '11111111-1111-1111-1111-111111111111';
    const PLAYER_ID = '22222222-2222-2222-2222-222222222222';
    const auditCalls: any[] = [];
    const rpcCalls: any[] = [];
    const updatedPasswords: any[] = [];

    const profilesDb = new Map<string, any>([
      [ADMIN_ID, { id: ADMIN_ID, username: 'admin', display_name: 'Admin', is_banned: false, leaderboard_hidden: false }],
      [PLAYER_ID, { id: PLAYER_ID, username: 'bob', display_name: 'Bob', is_banned: false, leaderboard_hidden: false }],
    ]);

    const mockAdminClient: any = {
      auth: {
        getUser: async (token: string) => {
          if (token === 'admin-token') {
            return {
              data: { user: { id: ADMIN_ID, email: 'admin@users.gachalab.app', app_metadata: { role: 'admin' } } },
              error: null,
            };
          }
          return { data: { user: null }, error: { message: 'invalid' } };
        },
        admin: {
          createUser: async (opts: any) => ({
            data: { user: { id: '33333333-3333-3333-3333-333333333333', email: opts.email, app_metadata: opts.app_metadata } },
            error: null,
          }),
          updateUserById: async (id: string, patch: any) => {
            if (patch.password) updatedPasswords.push({ id, password: patch.password });
            return { data: { user: { id } }, error: null };
          },
          deleteUser: async () => ({ data: {}, error: null }),
        },
      },
      rpc: async (fn: string, args: any) => {
        rpcCalls.push({ fn, args });
        return { data: null, error: null };
      },
      from: (table: string) => {
        if (table === 'admin_audit_logs') {
          return {
            insert: async (row: any) => {
              auditCalls.push(row);
              return { error: null };
            },
          };
        }
        return {
          select: () => ({
            eq: (col: string, val: string) => ({
              maybeSingle: async () => ({
                data: [...profilesDb.values()].find((p) => p[col] === val) ?? null,
                error: null,
              }),
            }),
          }),
          upsert: async (row: any) => {
            profilesDb.set(row.id, { ...row, is_banned: false, leaderboard_hidden: false });
            return { error: null };
          },
          update: () => ({ eq: async () => ({ error: null }) }),
        };
      },
    };

    const cfg = loadServerConfig({
      staticDir,
      envPath: null,
      configPath: null,
      env: {
        DB_DRIVER: 'supabase',
        SUPABASE_URL: 'https://demo.supabase.co',
        SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
        SUPABASE_SECRET_KEY: 'sb_secret_hidden_from_browser',
        ADMIN_USERNAMES: 'admin',
      },
    });

    const { baseUrl } = await startServer(createRequestHandler(cfg, { adminClient: mockAdminClient }));

    const cfgRes = await fetch(`${baseUrl}/api/config`);
    const cfgJson = await cfgRes.json();
    expect(cfgJson.backend).toBe('supabase');
    expect(cfgJson.features.admin).toBe(true);

    const resetRes = await fetch(`${baseUrl}/api/admin/users/${PLAYER_ID}/reset-password`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ generate: true }),
    });
    expect(resetRes.status).toBe(200);
    const resetJson = await resetRes.json();
    expect(updatedPasswords[0].password).toBe(resetJson.temporaryPassword);
    expect(rpcCalls.some((c) => c.fn === 'admin_revoke_user_sessions')).toBe(true);
    expect(JSON.stringify(auditCalls)).not.toContain(resetJson.temporaryPassword);
  });
});

describe('Server Hardening, Compression, Caching & Security Headers', () => {
  it('returns 400 on malformed Host header without crashing and serves compressed static assets with ETag/304 & CSP', async () => {
    const staticDir = makeTempDir();
    const bigHtml = `<!doctype html><html><body><h1>GachaLab</h1><p>${'历史档案 '.repeat(300)}</p></body></html>`;
    fs.writeFileSync(path.join(staticDir, 'index.html'), bigHtml);
    fs.mkdirSync(path.join(staticDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(staticDir, 'assets', 'app-abc123.js'), `console.log(${JSON.stringify('x'.repeat(2048))});`);

    const cfg = loadServerConfig({
      staticDir,
      envPath: null,
      configPath: null,
      env: { DB_DRIVER: 'none' },
    });
    const { server } = await startServer(createRequestHandler(cfg));
    const port = (server.address() as AddressInfo).port;

    const rawReq = (reqPath: string, headers: Record<string, string> = {}) =>
      new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: reqPath, method: 'GET', headers }, (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
        });
        req.on('error', reject);
        req.end();
      });

    // 1. Malformed Host header should cleanly return 400 with security headers and not crash server
    const badHost = await rawReq('/healthz', { Host: 'bad host:invalid:port' });
    expect(badHost.status).toBe(400);
    expect(badHost.headers['cache-control']).toBe('no-store');
    expect(badHost.headers['content-security-policy']).toContain("default-src 'self'");

    // 2. Brotli compression + ETag + Security headers on index.html
    const htmlBr = await rawReq('/', { 'Accept-Encoding': 'br, gzip' });
    expect(htmlBr.status).toBe(200);
    expect(htmlBr.headers['content-encoding']).toBe('br');
    expect(String(htmlBr.headers['vary'] ?? '')).toContain('Accept-Encoding');
    expect(htmlBr.headers['etag']).toBeTruthy();
    expect(htmlBr.headers['last-modified']).toBeTruthy();
    expect(htmlBr.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(htmlBr.headers['permissions-policy']).toContain('camera=()');
    expect(htmlBr.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(zlib.brotliDecompressSync(htmlBr.body).toString('utf8')).toBe(bigHtml);

    // 3. Conditional 304 Not Modified on matching ETag
    const html304 = await rawReq('/', { 'Accept-Encoding': 'br, gzip', 'If-None-Match': String(htmlBr.headers['etag']) });
    expect(html304.status).toBe(304);
    expect(html304.body.length).toBe(0);

    // 4. Gzip compression + immutable caching on hashed assets
    const jsGz = await rawReq('/assets/app-abc123.js', { 'Accept-Encoding': 'gzip' });
    expect(jsGz.status).toBe(200);
    expect(jsGz.headers['content-encoding']).toBe('gzip');
    expect(jsGz.headers['cache-control']).toContain('immutable');
    expect(zlib.gunzipSync(jsGz.body).toString('utf8')).toContain('console.log');
  });
});
