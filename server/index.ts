import http from 'node:http';
import { loadServerConfig } from './config.js';
import { createRequestHandler } from './routes.js';

const cfg = loadServerConfig();
const handler = createRequestHandler(cfg);
const server = http.createServer((req, res) => {
  void handler(req, res).catch((err) => {
    console.error('[gachalab] Unhandled request promise rejection:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: '服务器内部错误' }));
    } else if (!res.writableEnded) {
      res.end();
    }
  });
});

server.listen(cfg.port, cfg.host, () => {
  const modeLabel =
    cfg.backend === 'sqlite'
      ? `SQLITE FULL (${cfg.sqlitePath} · Auth + Cloud Save + Leaderboard + /admin)`
      : cfg.backend === 'supabase'
        ? cfg.mode === 'full'
          ? 'SUPABASE FULL (Auth + Cloud Save + Leaderboard + /admin)'
          : 'SUPABASE ONLINE (Auth + Cloud Save + Leaderboard; /admin disabled without secretKey)'
        : 'STANDALONE (Pure offline localStorage mode, 100bcards style)';
  console.log(`[gachalab] Listening on http://${cfg.host}:${cfg.port}`);
  console.log(`[gachalab] Mode: ${modeLabel}`);
  if (cfg.envPath) {
    console.log(`[gachalab] Loaded .env: ${cfg.envPath}`);
  }
  if (cfg.configPath) {
    console.log(`[gachalab] Loaded config file: ${cfg.configPath}`);
  }
});

const shutdown = (signal: string) => {
  console.log(`[gachalab] Received ${signal}, shutting down gracefully...`);
  server.close(() => {
    handler.close();
    process.exit(0);
  });
  setTimeout(() => {
    handler.close();
    process.exit(1);
  }, 8000).unref();
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
