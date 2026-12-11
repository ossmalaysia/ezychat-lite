import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';

/** Proposed (nightly-updates): Settings → General → App updates. Stand-in for `GET /api/app-updates`. */
export const UPDATE_SCENARIOS = [
  'service',
  'standalone',
  'unpacked',
  'browser',
  'updatedLastNight',
  'failedRolledBack',
  'waitingQuiet',
  'upToDate',
] as const;
export type UpdateScenario = (typeof UPDATE_SCENARIOS)[number];

export interface AppUpdatesStatus {
  enabled: boolean;
  /** HH:MM in the business time zone. */
  time: string;
  timezone: string;
  currentVersion: string;
  available: string | null;
  /** The background service runs from a protected install, so the night install needs no prompt. */
  eligible: boolean;
  blocked: 'needs_service' | 'not_installed' | null;
  platform: 'win32' | 'darwin';
  /** The page is open on the computer that runs EzyChat (the only place that can install the service). */
  onThisComputer: boolean;
  nextRun: string | null;
  waiting: { reason: 'sending'; until: string } | null;
  last: {
    status: 'success' | 'rolled_back' | 'error';
    from: string;
    version: string;
    at: string;
    message: string | null;
  } | null;
  scenario: UpdateScenario;
}

export const appUpdatesKey = ['mock', 'app-updates'] as const;

export function useAppUpdates() {
  return useQuery({
    queryKey: appUpdatesKey,
    queryFn: () => api<AppUpdatesStatus>('/mock/app-updates'),
  });
}

/** Night hours offered in the time choice (business time). */
export const NIGHT_TIMES = ['00:00', '01:00', '02:00', '03:00', '04:00', '05:00'] as const;
