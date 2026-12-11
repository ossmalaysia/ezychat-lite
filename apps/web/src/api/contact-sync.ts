import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  GoogleCalendarConnectProgress,
  GoogleCalendarConnectStart,
  GoogleContactLink,
  GoogleContactsStatus,
  type GoogleContactsSettings,
} from '@ezychat/shared';
import { api } from './client';

/**
 * Settings → Contact sync (admins): the Google Contacts sync. A sync, never an AI tool
 * (docs/google-contacts.md). Tokens never reach the browser.
 */
export const googleContactsKey = ['contact-sync', 'google-contacts'] as const;

export function useGoogleContacts(enabled = true) {
  return useQuery({
    queryKey: googleContactsKey,
    queryFn: ({ signal }) =>
      api('/connectors/google-contacts', { signal, schema: GoogleContactsStatus }),
    enabled,
    // While a sync runs (the first one starts with the sign-in), follow it until it ends.
    refetchInterval: (query) => (query.state.data?.syncing ? 2000 : false),
  });
}

/** Starts Google's sign-in for Google Contacts (its own sign-in and Google app). */
export function useGoogleContactsConnect() {
  return useMutation({
    mutationFn: () =>
      api('/connectors/google-contacts/connect', {
        method: 'POST',
        schema: GoogleCalendarConnectStart,
      }),
  });
}

/** Polls a Google Contacts sign-in every 2 s until it is done or failed. */
export function useGoogleContactsProgress(requestId: string | null) {
  return useQuery({
    queryKey: [...googleContactsKey, 'connect', requestId] as const,
    queryFn: ({ signal }) =>
      api(`/connectors/google-contacts/connect/${encodeURIComponent(requestId ?? '')}`, {
        signal,
        schema: GoogleCalendarConnectProgress,
      }),
    enabled: requestId !== null,
    refetchInterval: (query) => (query.state.data?.status === 'pending' ? 2000 : false),
    gcTime: 0,
  });
}

export function useGoogleContactsDisconnect() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api('/connectors/google-contacts/disconnect', { method: 'POST' }),
    onSettled: () => void qc.invalidateQueries({ queryKey: googleContactsKey }),
  });
}

/** Sync now: answers when the run ends. */
export function useGoogleContactsSync() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api('/connectors/google-contacts/sync', { method: 'POST', schema: GoogleContactsStatus }),
    onSuccess: (status) => qc.setQueryData(googleContactsKey, status),
    onSettled: () => void qc.invalidateQueries({ queryKey: googleContactsKey }),
  });
}

export function useGoogleContactsSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: GoogleContactsSettings) =>
      api('/connectors/google-contacts/settings', {
        method: 'PUT',
        body,
        schema: GoogleContactsStatus,
      }),
    onSuccess: (status) => qc.setQueryData(googleContactsKey, status),
  });
}

export const googleContactLinkKey = (jid: string) => ['chats', jid, 'google-contact'] as const;

/** Customer details: which values of this customer came from Google Contacts (any teammate). */
export function useGoogleContactLink(jid: string, enabled = true) {
  return useQuery({
    queryKey: googleContactLinkKey(jid),
    queryFn: ({ signal }) =>
      api(`/chats/${encodeURIComponent(jid)}/google-contact`, {
        signal,
        schema: GoogleContactLink,
      }),
    enabled,
    staleTime: 60_000,
  });
}
