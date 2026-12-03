import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { MIN_COMPRESS_BYTES, applySecurityHeaders, compressBuffer, pickEncoding, sendPlainError } from './response.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.webmanifest']);
const MAX_COMPRESSED_CACHE_ENTRIES = 48;
const compressedAssetCache = new Map<string, Buffer>();

async function statIfExists(filePath: string): Promise<fs.Stats | null> {
  try {
    return await fs.promises.stat(filePath);
  } catch {
    return null;
  }
}

/**
 * Serves the built frontend from `staticDir`: `/admin/*` maps to admin.html, unknown
 * extension-less paths fall back to index.html (SPA), and assets get long-lived caching.
 */
export async function serveStaticFile(
  req: IncomingMessage,
  res: ServerResponse,
  staticDir: string,
  pathname: string,
  supabaseOrigin?: string | null,
): Promise<void> {
  const root = path.resolve(staticDir);
  const rootStat = await statIfExists(root);
  if (!rootStat || !rootStat.isDirectory()) {
    sendPlainError(res, 503, 'Frontend build directory not found. Run `pnpm build` first.', supabaseOrigin);
    return;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    sendPlainError(res, 400, 'Bad Request', supabaseOrigin);
    return;
  }

  if (decoded.includes('\0') || decoded.includes('\\')) {
    sendPlainError(res, 403, 'Forbidden', supabaseOrigin);
    return;
  }

  let relativeTarget: string;
  if (decoded === '/admin' || decoded === '/admin/' || decoded.startsWith('/admin/')) {
    relativeTarget = 'admin.html';
  } else if (decoded === '/' || decoded === '') {
    relativeTarget = 'index.html';
  } else {
    relativeTarget = decoded.replace(/^\/+/, '');
  }

  let filePath = path.resolve(root, relativeTarget);
  if (!filePath.startsWith(root + path.sep) && filePath !== root) {
    sendPlainError(res, 403, 'Forbidden', supabaseOrigin);
    return;
  }

  let stat = await statIfExists(filePath);
  if (!stat || stat.isDirectory()) {
    const ext = path.extname(relativeTarget);
    if (ext && ext !== '.html') {
      sendPlainError(res, 404, 'Not Found', supabaseOrigin);
      return;
    }
    filePath = path.resolve(root, 'index.html');
    stat = await statIfExists(filePath);
    if (!stat || stat.isDirectory()) {
      sendPlainError(res, 404, 'Not Found', supabaseOrigin);
      return;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const etag = `W/"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;

  applySecurityHeaders(res, supabaseOrigin);
  res.setHeader('Content-Type', contentType);
  res.setHeader('ETag', etag);
  res.setHeader('Last-Modified', stat.mtime.toUTCString());

  if (ext === '.html' || path.basename(filePath) === 'config.json') {
    res.setHeader('Cache-Control', 'no-cache');
  } else if (relativeTarget.startsWith('assets/') || relativeTarget.startsWith('fonts/')) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else {
    res.setHeader('Cache-Control', 'public, max-age=86400');
  }

  const ifNoneMatch = req.headers['if-none-match'];
  if (typeof ifNoneMatch === 'string' && ifNoneMatch.split(',').some((t) => t.trim() === etag)) {
    res.statusCode = 304;
    res.end();
    return;
  }

  const shouldCompress = COMPRESSIBLE_EXTS.has(ext) && stat.size >= MIN_COMPRESS_BYTES;
  const encoding = shouldCompress ? pickEncoding(req) : null;

  if (encoding) {
    const cacheKey = `${filePath}:${Math.trunc(stat.mtimeMs)}:${encoding}`;
    let compressed = compressedAssetCache.get(cacheKey);
    if (!compressed) {
      const raw = await fs.promises.readFile(filePath);
      compressed = compressBuffer(raw, encoding);
      if (compressedAssetCache.size >= MAX_COMPRESSED_CACHE_ENTRIES) {
        const oldest = compressedAssetCache.keys().next().value;
        if (oldest) compressedAssetCache.delete(oldest);
      }
      compressedAssetCache.set(cacheKey, compressed);
    }
    res.statusCode = 200;
    res.setHeader('Content-Encoding', encoding);
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Length', String(compressed.length));
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(compressed);
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Length', String(stat.size));
  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.statusCode = 500;
    res.end();
  });
  stream.pipe(res);
}
