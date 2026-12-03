import { dispatch, type ApiContext } from '../context.js';
import { createSqliteAdminHandler } from './admin.js';
import { sqliteAuthRoutes } from './auth.js';
import { sqliteGiftRoutes } from './gifts.js';
import { sqlitePlayerRoutes } from './players.js';
import { sqliteSaveRoutes } from './save.js';
import type { SqliteDeps } from './shared.js';

export type { SqliteDeps } from './shared.js';

/** The built-in SQLite backend's /api routes. Resolves false for paths it does not own. */
export function createSqliteApi(deps: SqliteDeps): (ctx: ApiContext) => Promise<boolean> {
  const routes = [
    ...sqliteAuthRoutes(deps),
    ...sqliteSaveRoutes(deps),
    ...sqlitePlayerRoutes(deps),
    ...sqliteGiftRoutes(deps),
  ];
  const handleAdmin = createSqliteAdminHandler(deps);

  return async (ctx) => {
    if (await dispatch(routes, ctx)) return true;
    if (ctx.pathname.startsWith('/api/admin/')) {
      await handleAdmin(ctx);
      return true;
    }
    return false;
  };
}
