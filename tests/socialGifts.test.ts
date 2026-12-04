import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { loadServerConfig } from '../server/config.js';
import { createRequestHandler } from '../server/routes.js';

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gachalab-social-'));
  tempDirs.push(dir);
  return dir;
}

async function bootSqliteServer(extraEnv: Record<string, string> = {}) {
  const dir = makeTempDir();
  const cfg = loadServerConfig({
    env: {
      DB_DRIVER: 'sqlite',
      SQLITE_PATH: path.join(dir, 'social.db'),
      GIFT_DAILY_SEND_LIMIT: '2',
      GIFT_DAILY_RECEIVE_LIMIT: '2',
      ...extraEnv,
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
  return { baseUrl: `http://127.0.0.1:${addr.port}`, cfg };
}

async function registerPlayer(baseUrl: string, username: string, displayName = username) {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'password123', displayName }),
  });
  const data = await res.json();
  expect(res.status).toBe(201);
  return { token: data.token as string, user: data.user as any };
}

async function savePlayerState(
  baseUrl: string,
  token: string,
  saveData: Record<string, unknown>,
  clientId = 'tab-1',
) {
  const res = await fetch(`${baseUrl}/api/save`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      saveData,
      clientId,
      clientUpdatedAt: new Date().toISOString(),
      snapshot: {
        level: 4,
        totalCards: Array.isArray(saveData.keys) ? saveData.keys.length : 0,
        historicalUnique: 1,
        draws: 10,
        chronicles: 99,
        urCount: 1,
        ssrCount: 1,
        srCount: 1,
        litRegions: 5,
        nationsCount: 8,
        timeSpanYears: 2000,
        topCardScore: 98,
        topCardTier: 4,
        topCardKey: '100:240',
        topCardName: '测试先贤',
        luckRateBp: 1500,
        luckTitle: '星运眷顾',
      },
    }),
  });
  const data = await res.json();
  expect(res.status).toBe(200);
  return data;
}

afterEach(async () => {
  while (cleanups.length) {
    const fn = cleanups.pop()!;
    await fn();
  }
  while (tempDirs.length) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Public Player Archives, Privacy Toggles, Card Gifts & Daily Quotas', () => {
  it('projects only safe collection fields and respects archivePublic privacy flag', async () => {
    const { baseUrl } = await bootSqliteServer();
    const alice = await registerPlayer(baseUrl, 'alice_01', '爱丽丝');
    const bob = await registerPlayer(baseUrl, 'bob_02', '鲍勃');

    await savePlayerState(baseUrl, alice.token, {
      keys: ['100:240', '200:360', '300:12'],
      cardWishes: { '100:240': 7 },
      nameOverrides: {},
      favorites: ['100:240'],
      gallery: {
        draft: { week: '2024-01-08', cards: ['100:240'] },
        shows: { '2024-01-01': { cards: ['100:240', '200:360', '300:12'], updated: 123 } },
      },
      packs: { 'gold:1': 99 },
      pity: { off: false, boost: 42 },
      chronicles: 777,
    });

    // Update bio & keep archivePublic = true
    const patchRes = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${alice.token}` },
      body: JSON.stringify({ bio: '欢迎互赠缺卡！', archivePublic: true, acceptGifts: true }),
    });
    expect(patchRes.status).toBe(200);

    // Search players finds Alice (including @prefix and underscore in username)
    const searchRes = await fetch(`${baseUrl}/api/players?q=${encodeURIComponent('@alice_01')}`);
    const searchJson = await searchRes.json();
    expect(searchJson.players.length).toBe(1);
    expect(searchJson.players[0].bio).toBe('欢迎互赠缺卡！');

    // Bob views Alice's public archive -> receives safe collection, NEVER private save fields
    const pubRes = await fetch(`${baseUrl}/api/players/${alice.user.id}/archive`, {
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    const pubJson = await pubRes.json();
    expect(pubRes.status).toBe(200);
    expect(pubJson.exhibitions).toEqual([{week:'2024-01-01',cards:['100:240','200:360','300:12']}]);
    expect(pubJson.profile.bio).toBe('欢迎互赠缺卡！');
    expect(pubJson.collection.keys).toEqual(['100:240', '200:360', '300:12']);
    expect(pubJson.collection.favorites).toEqual(['100:240']);
    expect(pubJson.collection.packs).toBeUndefined();
    expect(pubJson.collection.pity).toBeUndefined();

    // Alice toggles archivePublic = false -> Bob cannot see collection, Alice still can
    await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${alice.token}` },
      body: JSON.stringify({ archivePublic: false }),
    });

    const hiddenForBob = await (
      await fetch(`${baseUrl}/api/players/${alice.user.id}/archive`, {
        headers: { Authorization: `Bearer ${bob.token}` },
      })
    ).json();
    expect(hiddenForBob.profile.archivePublic).toBe(false);
    expect(hiddenForBob.exhibitions).toEqual([]);
    expect(hiddenForBob.collection).toBeNull();

    const visibleForSelf = await (
      await fetch(`${baseUrl}/api/players/${alice.user.id}/archive`, {
        headers: { Authorization: `Bearer ${alice.token}` },
      })
    ).json();
    expect(visibleForSelf.collection.keys).toEqual(['100:240', '200:360', '300:12']);
  });

  it('enforces ownership, non-regift, namesake, recipient opt-out, duplicate guard, and daily quotas', async () => {
    const { baseUrl } = await bootSqliteServer({
      GIFT_DAILY_SEND_LIMIT: '2',
      GIFT_DAILY_RECEIVE_LIMIT: '1',
    });
    const alice = await registerPlayer(baseUrl, 'sender_a', '赠卡王');
    const bob = await registerPlayer(baseUrl, 'receiver_b', '收卡王');

    await savePlayerState(baseUrl, alice.token, {
      keys: ['101:240', '102:240', '103:240', '104:240', '105:240'],
      gifted: ['104:240'],
      nameOverrides: { '105:240': '我的名字' },
      cardWishes: {},
      favorites: [],
    });
    await savePlayerState(baseUrl, bob.token, {
      keys: ['103:240'],
      gifted: [],
      nameOverrides: {},
      cardWishes: {},
      favorites: [],
    });

    const trySend = (cardKey: string, recipientId = bob.user.id) =>
      fetch(`${baseUrl}/api/gifts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${alice.token}` },
        body: JSON.stringify({
          recipientId,
          cardKey,
          cardWish: 0,
          cardName: `卡_${cardKey}`,
          cardTier: 3,
          cardScore: 88,
          message: '送你一张好卡',
        }),
      });

    // 1. Self-gift blocked
    expect((await trySend('101:240', alice.user.id)).status).toBe(400);
    // 2. Unowned card blocked
    expect((await trySend('999:240')).status).toBe(400);
    // 3. Already-gifted card cannot be re-gifted
    expect((await trySend('104:240')).status).toBe(400);
    // 4. Namesake card cannot be gifted
    expect((await trySend('105:240')).status).toBe(400);
    // 5. Card recipient already owns blocked
    expect((await trySend('103:240')).status).toBe(409);

    // 6. Recipient disables acceptGifts -> blocked
    await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bob.token}` },
      body: JSON.stringify({ acceptGifts: false }),
    });
    expect((await trySend('101:240')).status).toBe(403);

    // Re-enable acceptGifts
    await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bob.token}` },
      body: JSON.stringify({ acceptGifts: true }),
    });

    // 7. Send #1 succeeds
    const s1 = await trySend('101:240');
    const s1Json = await s1.json();
    expect(s1.status).toBe(201);
    expect(s1Json.quota.sentToday).toBe(1);

    // Duplicate pending of same card blocked
    expect((await trySend('101:240')).status).toBe(409);

    // 8. Send #2 succeeds -> hits dailySendLimit = 2
    const s2 = await trySend('102:240');
    const s2Json = await s2.json();
    expect(s2.status).toBe(201);
    expect(s2Json.quota.sentToday).toBe(2);

    // Add one more card to Alice to test 3rd send hitting daily limit
    await savePlayerState(baseUrl, alice.token, {
      keys: ['101:240', '102:240', '103:240', '104:240', '105:240', '106:240'],
      gifted: ['104:240'],
      nameOverrides: { '105:240': '我的名字' },
      cardWishes: {},
      favorites: [],
    });
    const s3Blocked = await trySend('106:240');
    expect(s3Blocked.status).toBe(429);

    // 9. Cancel gift #2 refunds Alice's send quota back to 1
    const cancelRes = await fetch(`${baseUrl}/api/gifts/${s2Json.gift.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    const cancelJson = await cancelRes.json();
    expect(cancelRes.status).toBe(200);
    expect(cancelJson.quota.sentToday).toBe(1);

    // Now Alice can send card 106:240!
    const s3Ok = await trySend('106:240');
    const s3OkJson = await s3Ok.json();
    expect(s3Ok.status).toBe(201);

    // 10. Bob claims gift #1 -> succeeds (dailyReceiveLimit = 1)
    const claim1 = await fetch(`${baseUrl}/api/gifts/${s1Json.gift.id}/claim`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    const claim1Json = await claim1.json();
    expect(claim1.status).toBe(200);
    expect(claim1Json.gift.status).toBe('claimed');
    expect(claim1Json.quota.receivedToday).toBe(1);

    // 11. Bob tries claiming gift #3 -> blocked by dailyReceiveLimit = 1
    const claim2 = await fetch(`${baseUrl}/api/gifts/${s3OkJson.gift.id}/claim`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    expect(claim2.status).toBe(429);

    // 12. Bob declines gift #3 -> refunds Alice's send quota
    const declineRes = await fetch(`${baseUrl}/api/gifts/${s3OkJson.gift.id}/decline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    expect(declineRes.status).toBe(200);

    const aliceInbox = await (
      await fetch(`${baseUrl}/api/gifts/inbox`, { headers: { Authorization: `Bearer ${alice.token}` } })
    ).json();
    expect(aliceInbox.quota.sentToday).toBe(1);
  });

  it('streams real-time save_updated and gift_received events over one-time-ticket SSE', async () => {
    const { baseUrl } = await bootSqliteServer();
    const alice = await registerPlayer(baseUrl, 'sse_alice', '实时甲');
    const bob = await registerPlayer(baseUrl, 'sse_bob', '实时乙');

    await savePlayerState(baseUrl, alice.token, { keys: ['201:240'], gifted: [], nameOverrides: {} });

    // Issue one-time SSE ticket for Bob
    const ticketRes = await fetch(`${baseUrl}/api/realtime/ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    const { ticket } = await ticketRes.json();
    expect(ticketRes.status).toBe(200);
    expect(typeof ticket).toBe('string');

    // Open SSE stream for Bob
    const controller = new AbortController();
    cleanups.push(() => controller.abort());

    const sseRes = await fetch(`${baseUrl}/api/events?ticket=${encodeURIComponent(ticket)}`, {
      signal: controller.signal,
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');

    // Reusing the same one-time ticket MUST be rejected
    const replayRes = await fetch(`${baseUrl}/api/events?ticket=${encodeURIComponent(ticket)}`);
    expect(replayRes.status).toBe(401);

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const waitForText = async (needle: string): Promise<string> => {
      const deadline = Date.now() + 4000;
      while (Date.now() < deadline) {
        if (buffer.includes(needle)) return buffer;
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
      }
      return buffer;
    };

    // Wait for initial ready frame
    expect(await waitForText('event: ready')).toContain('event: ready');

    // Trigger gift_received from Alice -> Bob
    const sendRes = await fetch(`${baseUrl}/api/gifts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${alice.token}` },
      body: JSON.stringify({
        recipientId: bob.user.id,
        cardKey: '201:240',
        cardWish: 0,
        cardName: '实时测试卡',
        cardTier: 4,
        cardScore: 99,
        message: '实时推送测试！',
      }),
    });
    expect(sendRes.status).toBe(201);

    const afterGift = await waitForText('event: gift_received');
    expect(afterGift).toContain('event: gift_received');
    expect(afterGift).toContain('实时测试卡');

    // Trigger save_updated for Bob
    await savePlayerState(baseUrl, bob.token, { keys: ['301:240'] }, 'tab-remote');
    const afterSave = await waitForText('event: save_updated');
    expect(afterSave).toContain('event: save_updated');
    expect(afterSave).toContain('tab-remote');

    controller.abort();
  });
});
