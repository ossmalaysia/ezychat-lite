import type { FastifyInstance } from 'fastify';
import { AppUpdatesBody, type AppUpdatesStatus } from '@ezychat/shared';
import { requireAdmin, requireUser } from '../auth/guards.js';
import type { AppContext } from '../context.js';
import { createAppUpdatesService, type AppUpdatesService } from '../app-updates/service.js';
import { isHostRequest } from '../http/access.js';
import { clientIp } from '../http/client-ip.js';
import { parse } from '../http/errors.js';

/**
 * Nightly app updates (design docs/features/nightly-updates/design.md). Two writers of one setting:
 * - `GET/PUT /app-updates`: admins in the app (Settings → General);
 * - `GET/PUT /host/app-updates`: the desktop Status & Service window, through its main process. Host
 *   only (direct loopback peer, loopback Host, no tunnel header; `http/access.ts`), no session, and
 *   the Origin check still applies, so a web page in a browser on this computer cannot call it.
 * Neither takes a version, path or address: only `{ enabled, time }`.
 */
export default async function appUpdatesRoutes(app: FastifyInstance, ctx: AppContext) {
  const service = (): AppUpdatesService =>
    (ctx.services.appUpdates ??= createAppUpdatesService(ctx));

  app.get(
    '/app-updates',
    { preHandler: [requireUser(ctx), requireAdmin(ctx)] },
    async (req): Promise<AppUpdatesStatus> => service().status(isHostRequest(req)),
  );

  app.put(
    '/app-updates',
    { preHandler: [requireUser(ctx), requireAdmin(ctx)] },
    async (req): Promise<AppUpdatesStatus> => {
      const out = service().update(parse(AppUpdatesBody, req.body), {
        userId: req.user!.id,
        ip: clientIp(req),
        via: 'app',
      });
      return { ...out, onThisComputer: isHostRequest(req) };
    },
  );

  app.get('/host/app-updates', async (): Promise<AppUpdatesStatus> => service().status(true));

  app.put('/host/app-updates', async (req): Promise<AppUpdatesStatus> =>
    service().update(parse(AppUpdatesBody, req.body), {
      userId: null,
      ip: clientIp(req),
      via: 'desktop',
    }),
  );
}
