import type { Route } from '../context.js';
import {
  UUID_REGEX,
  intParam,
  parseBoardParam,
  parseLeaderboardTaskQuery,
  sanitizePlayerQuery,
} from '../validation.js';
import { optionalUser, requireUser, touchPlayer, type SqliteDeps } from './shared.js';

/** Public player search, read-only archives and the leaderboards. */
export function sqlitePlayerRoutes(deps: SqliteDeps): Route[] {
  const { store } = deps;

  return [
    {
      method: 'GET',
      path: '/api/players',
      handle(ctx) {
        const q = sanitizePlayerQuery(ctx.url.searchParams.get('q') ?? '');
        ctx.json(200, { players: store.searchPublicPlayers(q, intParam(ctx.url, 'limit', 20)) });
      },
    },
    {
      method: 'GET',
      path: /^\/api\/players\/([^/]+)\/archive$/,
      handle(ctx, [targetId]) {
        if (!UUID_REGEX.test(targetId)) return ctx.json(400, { error: '无效的玩家 ID' });
        const viewer = optionalUser(ctx, deps);
        if (viewer) touchPlayer(ctx, deps, viewer.id);
        const archive = store.getPublicPlayerArchive(targetId, viewer?.id ?? null);
        if (!archive) return ctx.json(404, { error: '未找到该玩家档案或对方已隐藏' });
        ctx.json(200, archive);
      },
    },
    {
      method: 'GET',
      path: '/api/leaderboard',
      handle(ctx) {
        const board = parseBoardParam(ctx.url.searchParams.get('board'));
        const taskQuery = parseLeaderboardTaskQuery(ctx.url);
        ctx.json(
          200,
          store.getLeaderboard(board, intParam(ctx.url, 'limit', 50), intParam(ctx.url, 'offset', 0), taskQuery),
        );
      },
    },
    {
      method: 'GET',
      path: '/api/leaderboard/me',
      handle(ctx) {
        const user = requireUser(ctx, deps);
        if (!user) return;
        touchPlayer(ctx, deps, user.id);
        const taskQuery = parseLeaderboardTaskQuery(ctx.url);
        ctx.json(200, store.getMyRank(parseBoardParam(ctx.url.searchParams.get('board')), user.id, taskQuery));
      },
    },
  ];
}
