import type { IncomingMessage } from 'node:http';
import type { TrustProxyOption } from '../config.js';

export const MAX_JSON_BODY_BYTES = 64 * 1024;
export const MAX_SAVE_BODY_BYTES = 2.5 * 1024 * 1024;

export type JsonBodyResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: number; error: string };

function isTrustedProxyAddress(rawAddr: string | undefined): boolean {
  if (!rawAddr) return false;
  const addr = rawAddr.startsWith('::ffff:') ? rawAddr.slice(7) : rawAddr;
  if (addr === '127.0.0.1' || addr === '::1') return true;
  if (addr.startsWith('10.') || addr.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(addr)) return true;
  if (addr.startsWith('fc') || addr.startsWith('fd') || addr.startsWith('fe80:')) return true;
  return false;
}

/** Client IP, honouring X-Forwarded-For only behind a trusted (private-network) proxy. */
export function getClientIp(req: IncomingMessage, trustProxy: TrustProxyOption = 'auto'): string {
  const remote = req.socket.remoteAddress ?? 'unknown';
  const allowForwarded =
    trustProxy === 'true' || (trustProxy === 'auto' && isTrustedProxyAddress(req.socket.remoteAddress));
  if (allowForwarded) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      const first = forwarded.split(',')[0].trim();
      if (first) return first;
    }
  }
  return remote;
}

/** Reads a JSON object body; an empty body parses as `{}`. */
export async function readJsonBody(req: IncomingMessage, maxBytes = MAX_JSON_BODY_BYTES): Promise<JsonBodyResult> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const fail = (status: number, error: string) => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, status, error });
    };

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        fail(413, '请求体过大');
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (total === 0) {
        resolve({ ok: true, data: {} });
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          resolve({ ok: false, status: 400, error: '请求体必须为 JSON 对象' });
          return;
        }
        resolve({ ok: true, data: parsed as Record<string, unknown> });
      } catch {
        resolve({ ok: false, status: 400, error: '无效的 JSON 格式' });
      }
    });

    req.on('error', () => fail(400, '读取请求失败'));
  });
}
