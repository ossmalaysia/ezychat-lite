// The Status & Service window's nightly-updates switch (docs/nightly-updates.md). The main process reads and writes the
// one setting on the server's host-only route (`/api/host/app-updates`: this computer only, no session). The window
// sends only { enabled, time }; a version, path or address never comes from it.

/** The install hours, as in packages/shared/src/app-updates.ts (pinned by nightly-client.test.ts). */
export const NIGHTLY_TIMES = ['00:00', '01:00', '02:00', '03:00', '04:00', '05:00'] as const;
const BLOCKED = [
  'needs_service',
  'not_installed',
  'unsupported_os',
  'edition_unsupported',
] as const;

export interface NightlyView {
  enabled: boolean;
  time: string;
  timeZone: string;
  blocked: (typeof BLOCKED)[number] | null;
  available: string | null;
  nextAt: string | null;
  waiting: 'sending' | null;
  last: { status: 'success' | 'rolled_back'; from: string; version: string; at: string } | null;
}

export interface NightlyChange {
  enabled: boolean;
  time: string;
}

const short = (v: unknown, max = 40): v is string => typeof v === 'string' && v.length <= max;

/** Only the fields the window shows, checked; anything unexpected gives null (the block stays hidden). */
export function parseNightlyView(raw: unknown): NightlyView | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.enabled !== 'boolean' || !NIGHTLY_TIMES.includes(v.time as never)) return null;
  const last = v.last as Record<string, unknown> | null | undefined;
  return {
    enabled: v.enabled,
    time: v.time as string,
    timeZone: short(v.timeZone, 64) ? v.timeZone : 'UTC',
    blocked: BLOCKED.includes(v.blocked as never) ? (v.blocked as NightlyView['blocked']) : null,
    available: short(v.available) ? v.available : null,
    nextAt: short(v.nextAt) ? v.nextAt : null,
    waiting: v.waiting === 'sending' ? 'sending' : null,
    last:
      last &&
      (last.status === 'success' || last.status === 'rolled_back') &&
      short(last.from) &&
      short(last.version) &&
      short(last.at)
        ? { status: last.status, from: last.from, version: last.version, at: last.at }
        : null,
  };
}

/** The window's request: exactly { enabled: boolean, time: one of the hours }. */
export function parseNightlyChange(raw: unknown): NightlyChange {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new Error('Invalid status request');
  const v = raw as Record<string, unknown>;
  const keys = Object.keys(v);
  if (
    keys.length !== 2 ||
    !keys.includes('enabled') ||
    !keys.includes('time') ||
    typeof v.enabled !== 'boolean' ||
    !NIGHTLY_TIMES.includes(v.time as never)
  )
    throw new Error('Invalid status request');
  return { enabled: v.enabled, time: v.time as string };
}

const url = (port: number) => `http://127.0.0.1:${port}/api/host/app-updates`;

export async function fetchNightly(
  port: number,
  fetcher: typeof fetch = fetch,
): Promise<NightlyView | null> {
  try {
    const res = await fetcher(url(port), { signal: AbortSignal.timeout(3000), redirect: 'error' });
    return res.ok ? parseNightlyView(await res.json()) : null;
  } catch {
    return null;
  }
}

export async function saveNightly(
  port: number,
  change: NightlyChange,
  fetcher: typeof fetch = fetch,
): Promise<NightlyView | null> {
  const res = await fetcher(url(port), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(change),
    signal: AbortSignal.timeout(5000),
    redirect: 'error',
  });
  if (!res.ok) throw new Error('Could not save');
  return parseNightlyView(await res.json());
}
