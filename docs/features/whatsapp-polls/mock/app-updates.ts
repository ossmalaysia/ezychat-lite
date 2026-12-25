import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../../../../packages/server/src/context.js';
import { requireAdmin } from '../../../../packages/server/src/auth/guards.js';
import { parse } from '../../../../packages/server/src/http/errors.js';
import { audit } from '../../../../packages/server/src/db/audit.js';

/**
 * Proposed (nightly-updates): a stand-in for the future `GET/PUT /api/app-updates` routes.
 * The real host (server-host in the background service) checks the feed, installs the newest
 * release in the night window and reports back; here a scenario picked in the dashed "Mock only"
 * strip stands in for that report. Nothing is downloaded or installed.
 */

const Scenario = z.enum([
  'service', // background service installed, nightly can run
  'standalone', // no background service: needs it first
  'unpacked', // not in Program Files / Applications
  'browser', // opened from another computer (status only)
  'updatedLastNight',
  'failedRolledBack',
  'waitingQuiet', // messages still sending, retries inside the window
  'upToDate',
]);
type Scenario = z.infer<typeof Scenario>;

const Settings = z.object({
  enabled: z.boolean(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});

let settings: z.infer<typeof Settings> = { enabled: false, time: '03:00' };
let scenario: Scenario = 'service';

const CURRENT = '0.1.96';
const NEXT = '0.1.97';

function status() {
  const eligible = !['standalone', 'unpacked'].includes(scenario);
  const blocked =
    scenario === 'standalone' ? 'needs_service' : scenario === 'unpacked' ? 'not_installed' : null;
  const last =
    scenario === 'updatedLastNight'
      ? {
          status: 'success' as const,
          from: '0.1.95',
          version: CURRENT,
          at: '2026-12-03T03:04:00+08:00',
          message: null,
        }
      : scenario === 'failedRolledBack'
        ? {
            status: 'rolled_back' as const,
            from: CURRENT,
            version: NEXT,
            at: '2026-12-03T03:06:00+08:00',
            message: 'The new version did not start. EzyChat went back to 0.1.96.',
          }
        : null;
  return {
    ...settings,
    timezone: 'Asia/Kuala_Lumpur',
    currentVersion: CURRENT,
    available: scenario === 'upToDate' || scenario === 'updatedLastNight' ? null : NEXT,
    eligible,
    blocked,
    platform: 'win32' as const,
    onThisComputer: scenario !== 'browser',
    nextRun: settings.enabled && eligible ? '2026-12-04T03:00:00+08:00' : null,
    waiting: scenario === 'waitingQuiet' ? { reason: 'sending', until: '05:00' } : null,
    last,
    scenario,
  };
}

export function registerAppUpdates(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/mock/app-updates', { preHandler: requireAdmin(ctx) }, async () => status());
  app.put('/api/mock/app-updates', { preHandler: requireAdmin(ctx) }, async (req) => {
    const body = parse(Settings, req.body);
    const before = settings;
    settings = body;
    audit(ctx.db, {
      userId: req.user!.id,
      action: 'settings.nightly_updates',
      ip: req.ip,
      meta: { before, after: body },
    });
    return status();
  });
  app.put('/api/mock/app-updates/scenario', { preHandler: requireAdmin(ctx) }, async (req) => {
    scenario = parse(z.object({ scenario: Scenario }), req.body).scenario;
    return status();
  });
}
