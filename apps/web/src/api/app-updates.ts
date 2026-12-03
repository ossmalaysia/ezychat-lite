import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AppUpdatesBody, AppUpdatesStatus } from '@ezychat/shared';
import { api } from './client';

/** Nightly app updates (docs/nightly-updates.md): admins only. */
export const appUpdatesKey = ['app-updates'] as const;

export function useAppUpdates() {
  return useQuery({
    queryKey: appUpdatesKey,
    queryFn: ({ signal }) => api<AppUpdatesStatus>('/app-updates', { signal }),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}

/** Saves the switch and the hour (audited before/after). */
export function useUpdateAppUpdates() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AppUpdatesBody) =>
      api<AppUpdatesStatus>('/app-updates', { method: 'PUT', body }),
    onSuccess: (data) => qc.setQueryData(appUpdatesKey, data),
  });
}
