import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

interface SseClient {
  id: string;
  userId: string;
  res: ServerResponse;
  heartbeat: ReturnType<typeof setInterval>;
}

interface RealtimeTicket {
  userId: string;
  expiresAt: number;
}

const TICKET_TTL_MS = 60_000;
const HEARTBEAT_MS = 25_000;
const MAX_TICKETS = 5000;

/**
 * Lightweight zero-dependency in-memory SSE hub for SQLite server mode.
 * Uses short-lived one-time tickets so long-lived JWTs never appear in URLs or logs.
 */
export class RealtimeHub {
  private readonly clientsByUser = new Map<string, Set<SseClient>>();
  private readonly tickets = new Map<string, RealtimeTicket>();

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

  attachClient(userId: string, req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
    });

    // Flush headers & confirm connection immediately
    res.write(`retry: 3000\nevent: ready\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);

    const heartbeat = setInterval(() => {
      if (res.writableEnded || res.destroyed) {
        this.detachClient(client);
        return;
      }
      try {
        res.write(`: ping ${Date.now()}\n\n`);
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
    };

    let bucket = this.clientsByUser.get(userId);
    if (!bucket) {
      bucket = new Set<SseClient>();
      this.clientsByUser.set(userId, bucket);
    }
    bucket.add(client);

    const cleanup = () => this.detachClient(client);
    req.on('close', cleanup);
    req.on('aborted', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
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
        delivered++;
      } catch {
        this.detachClient(client);
      }
    }
    return delivered;
  }

  connectedUserCount(): number {
    return this.clientsByUser.size;
  }

  closeAll(): void {
    this.tickets.clear();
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
