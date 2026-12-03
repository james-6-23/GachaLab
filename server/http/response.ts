import type { IncomingMessage, ServerResponse } from 'node:http';
import zlib from 'node:zlib';

/** Bodies smaller than this are sent uncompressed. */
export const MIN_COMPRESS_BYTES = 1024;

export function pickEncoding(req: IncomingMessage | undefined): 'br' | 'gzip' | null {
  const raw = req?.headers['accept-encoding'];
  if (typeof raw !== 'string') return null;
  if (/\bbr\b/i.test(raw)) return 'br';
  if (/\bgzip\b/i.test(raw)) return 'gzip';
  return null;
}

export function compressBuffer(input: Buffer, encoding: 'br' | 'gzip'): Buffer {
  if (encoding === 'br') {
    return zlib.brotliCompressSync(input, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
    });
  }
  return zlib.gzipSync(input, { level: 6 });
}

function buildCspHeader(supabaseOrigin?: string | null): string {
  const connectSources = ["'self'"];
  if (supabaseOrigin) {
    connectSources.push(supabaseOrigin);
    connectSources.push(supabaseOrigin.replace(/^http/, 'ws'));
  }
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connectSources.join(' ')}`,
    "media-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function applySecurityHeaders(res: ServerResponse, supabaseOrigin?: string | null): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', buildCspHeader(supabaseOrigin));
}

/** Sends a no-store JSON response, compressed when the client accepts it. */
export function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string>,
): void {
  const raw = Buffer.from(JSON.stringify(payload), 'utf8');
  applySecurityHeaders(res);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  }
  const encoding = raw.length >= MIN_COMPRESS_BYTES ? pickEncoding(res.req) : null;
  if (encoding) {
    const compressed = compressBuffer(raw, encoding);
    res.setHeader('Content-Encoding', encoding);
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Length', String(compressed.length));
    res.end(compressed);
    return;
  }
  res.setHeader('Content-Length', String(raw.length));
  res.end(raw);
}

export function sendPlainError(
  res: ServerResponse,
  status: number,
  message: string,
  supabaseOrigin?: string | null,
): void {
  applySecurityHeaders(res, supabaseOrigin);
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(message);
}
