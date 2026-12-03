import { z } from 'zod';

/**
 * Nightly app updates (design docs/features/nightly-updates/design.md, rules docs/nightly-updates.md): the
 * background service installs the newest official release at night when an admin switched it on. One
 * setting (`app_updates`), written by the main app (admins) and by the desktop Status & Service window
 * (this computer only).
 */

/** The hours an install may start (business time, `ai_timezone`). */
export const APP_UPDATES_TIMES = ['00:00', '01:00', '02:00', '03:00', '04:00', '05:00'] as const;
export type AppUpdatesTime = (typeof APP_UPDATES_TIMES)[number];
export const APP_UPDATES_DEFAULT_TIME: AppUpdatesTime = '03:00';
/** How long after the chosen hour an install may still start. */
export const APP_UPDATES_WINDOW_MINUTES = 120;

export const AppUpdatesSettings = z.object({
  enabled: z.boolean(),
  time: z.enum(APP_UPDATES_TIMES),
});
export type AppUpdatesSettings = z.infer<typeof AppUpdatesSettings>;

export const AppUpdatesBody = AppUpdatesSettings.partial()
  .strict()
  .refine((b) => b.enabled !== undefined || b.time !== undefined, 'Nothing to change');
export type AppUpdatesBody = z.infer<typeof AppUpdatesBody>;

/**
 * Why this computer cannot install at night: no background service, the app is not installed in
 * Program Files / Applications, the operating system is not supported yet, or this edition has not
 * set up nightly updates.
 */
export const AppUpdatesBlocked = z.enum([
  'needs_service',
  'not_installed',
  'unsupported_os',
  'edition_unsupported',
]);
export type AppUpdatesBlocked = z.infer<typeof AppUpdatesBlocked>;

/** Why a night's install waits: messages are still being sent. */
export const AppUpdatesWaiting = z.enum(['sending']);
export type AppUpdatesWaiting = z.infer<typeof AppUpdatesWaiting>;

/** The last nightly install: success, or the new version did not start and the old one came back. */
export const AppUpdatesLast = z.object({
  status: z.enum(['success', 'rolled_back']),
  from: z.string().max(40),
  version: z.string().max(40),
  at: z.string().max(40),
});
export type AppUpdatesLast = z.infer<typeof AppUpdatesLast>;

export const AppUpdatesStatus = z.object({
  enabled: z.boolean(),
  time: z.enum(APP_UPDATES_TIMES),
  timeZone: z.string(),
  currentVersion: z.string(),
  blocked: AppUpdatesBlocked.nullable(),
  /** The newer version the service found, or null (up to date or not checked yet). */
  available: z.string().nullable().default(null),
  /** When the next install may start (ISO), only while on, not blocked and a version is waiting. */
  nextAt: z.string().nullable().default(null),
  waiting: AppUpdatesWaiting.nullable().default(null),
  last: AppUpdatesLast.nullable().default(null),
  /** The request came from the computer that runs EzyChat (the hint names the tray steps then). */
  onThisComputer: z.boolean().default(true),
});
export type AppUpdatesStatus = z.infer<typeof AppUpdatesStatus>;

/** What the service's night runner reports (in process, through `nightlyUpdatesBridge`). */
export interface NightlyHostReport {
  blocked: AppUpdatesBlocked | null;
  available: string | null;
  waiting: AppUpdatesWaiting | null;
  last: AppUpdatesLast | null;
}

/** What the server tells the night runner. */
export interface NightlyServerPort {
  edition: string;
  settings(): AppUpdatesSettings & { timeZone: string };
  /** The night (business-time date) `at` falls in while nightly updates are on and inside the window, else null. */
  night(at: Date): string | null;
  /** Messages still waiting in a send queue. */
  pendingSends(): number;
  /** Open windows are told to close: the install starts. */
  installStarting(version: string): void;
}

export interface NightlyHostPort {
  report(): NightlyHostReport;
}

/**
 * The night runner (desktop server-host) and the server share one process. They meet on this object,
 * kept on `globalThis` under a registered symbol so both bundles see the same one. No port, socket
 * or file.
 */
export interface NightlyUpdatesBridge {
  host?: NightlyHostPort;
  server?: NightlyServerPort;
  /** Called when the server registers (the runner waits for it). */
  onServer?: (server: NightlyServerPort) => void;
}

/** Registered symbol of the bridge; the desktop reads it without importing this package. */
export const NIGHTLY_BRIDGE_KEY = 'ezychat.nightlyUpdates.v1';
const BRIDGE_KEY = Symbol.for(NIGHTLY_BRIDGE_KEY);

export function nightlyUpdatesBridge(): NightlyUpdatesBridge {
  const g = globalThis as unknown as Record<symbol, NightlyUpdatesBridge | undefined>;
  return (g[BRIDGE_KEY] ??= {});
}

function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Wall-clock parts of `at` in `timeZone` (falls back to UTC for an unknown zone). */
export function zonedParts(at: Date, timeZone: string): { day: string; minutes: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(at);
  } catch {
    return zonedParts(at, 'UTC');
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return {
    day: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

/**
 * The night `at` falls in, when it is inside the install window (the chosen hour + 2 h, business
 * time): the local date of the window's start, which keys "one install try a night". Else null.
 */
export function nightWindow(at: Date, time: string, timeZone: string): string | null {
  const { day, minutes } = zonedParts(at, timeZone);
  const start = minutesOf(time);
  return minutes >= start && minutes < start + APP_UPDATES_WINDOW_MINUTES ? day : null;
}

/** The next moment (ISO) the install window opens, at minute precision. */
export function nextWindowStart(now: Date, time: string, timeZone: string): string {
  if (nightWindow(now, time, timeZone)) return new Date(now.getTime()).toISOString();
  const start = minutesOf(time);
  const { minutes } = zonedParts(now, timeZone);
  let delta = start - minutes;
  if (delta <= 0) delta += 24 * 60;
  const at = new Date(Math.floor(now.getTime() / 60_000) * 60_000 + delta * 60_000);
  return at.toISOString();
}
