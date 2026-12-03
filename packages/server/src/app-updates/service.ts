import {
  APP_UPDATES_DEFAULT_TIME,
  APP_UPDATES_TIMES,
  AppUpdatesSettings,
  nextWindowStart,
  nightWindow,
  nightlyUpdatesBridge,
  type AppUpdatesBody,
  type AppUpdatesStatus,
  type NightlyHostReport,
  type NightlyServerPort,
} from '@ezychat/shared';
import type { AppContext } from '../context.js';
import { audit } from '../db/audit.js';
import { AI_TIMEZONE_SETTING, resolveAiTimeZone } from '../ai/prompt.js';

/** Setting key: `{ enabled, time }` (design docs/features/nightly-updates/design.md). */
export const APP_UPDATES_KEY = 'app_updates';

declare module '../context.js' {
  interface Services {
    appUpdates?: AppUpdatesService;
  }
}

export interface AppUpdatesService {
  settings(): AppUpdatesSettings;
  status(onThisComputer: boolean): AppUpdatesStatus;
  /** Saves a change and audits it (`via` app: an admin; desktop: the Status & Service window). */
  update(
    body: AppUpdatesBody,
    actor: { userId: number | null; ip: string | null; via: 'app' | 'desktop' },
  ): AppUpdatesStatus;
  shutdown(): void;
}

const DEFAULTS: AppUpdatesSettings = { enabled: false, time: APP_UPDATES_DEFAULT_TIME };

export function createAppUpdatesService(
  ctx: AppContext,
  now: () => Date = () => new Date(),
): AppUpdatesService {
  const read = (): AppUpdatesSettings => {
    const parsed = AppUpdatesSettings.safeParse(ctx.settings.get<unknown>(APP_UPDATES_KEY, null));
    return parsed.success ? parsed.data : { ...DEFAULTS };
  };
  const timeZone = () => resolveAiTimeZone(ctx.settings.get<unknown>(AI_TIMEZONE_SETTING, null));
  const bridge = nightlyUpdatesBridge();

  const hostReport = (): NightlyHostReport => {
    const host = bridge.host;
    if (host) {
      try {
        return host.report();
      } catch (err) {
        ctx.log.warn({ mod: 'app-updates', err }, 'nightly host report failed');
      }
    }
    // No night runner in this process: the server runs in the desktop app (standalone) or in dev.
    return {
      blocked: ctx.config.mode === 'service' ? 'not_installed' : 'needs_service',
      available: null,
      waiting: null,
      last: null,
    };
  };

  const status = (onThisComputer: boolean): AppUpdatesStatus => {
    const s = read();
    const tz = timeZone();
    const report = hostReport();
    const nextAt =
      s.enabled && !report.blocked && report.available ? nextWindowStart(now(), s.time, tz) : null;
    return {
      ...s,
      timeZone: tz,
      currentVersion: ctx.config.version,
      blocked: report.blocked,
      available: report.available,
      nextAt,
      waiting: s.enabled ? report.waiting : null,
      last: report.last,
      onThisComputer,
    };
  };

  const port: NightlyServerPort = {
    edition: ctx.edition,
    settings: () => ({ ...read(), timeZone: timeZone() }),
    night: (at) => {
      const s = read();
      return s.enabled ? nightWindow(at, s.time, timeZone()) : null;
    },
    pendingSends: () => ctx.services.messages?.pendingSends() ?? 0,
    installStarting: (version) => ctx.bus.emit('app:update-starting', { version }),
  };
  bridge.server = port;
  bridge.onServer?.(port);

  return {
    settings: read,
    status,
    update(body, actor) {
      const before = read();
      const after: AppUpdatesSettings = {
        enabled: body.enabled ?? before.enabled,
        time: body.time && APP_UPDATES_TIMES.includes(body.time) ? body.time : before.time,
      };
      if (after.enabled !== before.enabled || after.time !== before.time) {
        ctx.settings.set(APP_UPDATES_KEY, after);
        audit(ctx.db, {
          userId: actor.userId,
          action: 'settings.nightly_updates',
          ip: actor.ip,
          meta: { before, after, via: actor.via },
        });
        ctx.log.info(
          { mod: 'app-updates', enabled: after.enabled, time: after.time, via: actor.via },
          'nightly updates setting changed',
        );
      }
      return status(true);
    },
    shutdown() {
      if (bridge.server === port) bridge.server = undefined;
    },
  };
}

export function initAppUpdates(ctx: AppContext): void {
  ctx.services.appUpdates = createAppUpdatesService(ctx);
}
