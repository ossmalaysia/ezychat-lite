import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { GoogleContactsStatus } from '@ezychat/shared';
import { ContactSyncPage } from './ContactSyncPage';

let client: QueryClient;
let status: GoogleContactsStatus;
const calls: { method: string; url: string; body?: unknown }[] = [];
const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), {
    status: code,
    headers: { 'content-type': 'application/json' },
  });
const BASE = '/api/connectors/google-contacts';
const now = Date.now();

const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET';
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  calls.push({ method, url, body });
  if (url === BASE && method === 'GET') return json(status);
  if (url === `${BASE}/sync`) {
    status = {
      ...status,
      lastSync: { at: now, ok: true, kind: 'changes', read: 3, filled: 1, saved: 0, ambiguous: 0 },
    };
    return json(status);
  }
  if (url === `${BASE}/settings`) {
    status = { ...status, settings: body };
    return json(status);
  }
  if (url === `${BASE}/disconnect`) {
    status = { ...base };
    return json(status);
  }
  if (url === `${BASE}/connect`)
    return json({ requestId: 'r1', authorizationUrl: 'https://accounts.example/x' });
  throw new Error(`unexpected ${method} ${url}`);
});

const base: GoogleContactsStatus = {
  state: 'disconnected',
  account: null,
  connectedAt: null,
  problemSince: null,
  settings: { saveNamed: true, saveEveryChat: false },
  linked: 0,
  syncing: false,
  lastSync: null,
  nextSyncAt: null,
  onThisComputer: true,
};
const connected: GoogleContactsStatus = {
  ...base,
  state: 'connected',
  account: 'demo.contacts@example.com',
  connectedAt: now - 60_000,
  linked: 2,
  lastSync: {
    at: now - 60_000,
    ok: true,
    kind: 'full',
    read: 12,
    filled: 4,
    saved: 2,
    ambiguous: 1,
  },
  nextSyncAt: now + 3_600_000,
};

beforeEach(() => {
  status = { ...base };
  calls.length = 0;
  vi.stubGlobal('fetch', fetcher);
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllGlobals();
});

const show = (path = '/admin/contact-sync') =>
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <ContactSyncPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );

it('explains the sync both ways, says AI agents never use it, and offers the Google sign-in', async () => {
  show();
  expect(screen.getByRole('heading', { level: 1, name: 'Contact sync' })).toBeTruthy();
  expect(screen.getByRole('heading', { level: 2, name: 'Google Contacts' })).toBeTruthy();
  expect(screen.getByText('From Google Contacts')).toBeTruthy();
  expect(screen.getByText('To Google Contacts')).toBeTruthy();
  expect(screen.getByText(/AI agents cannot read or change your Google Contacts/)).toBeTruthy();
  const card = within(screen.getByTestId('google-contacts-account'));
  expect(await card.findByRole('button', { name: 'Connect Google Contacts' })).toBeTruthy();
  expect(screen.queryByTestId('contact-sync-state')).toBeNull();
});

it('shows the account, the last sync in counts, and Sync now', async () => {
  status = { ...connected };
  show();
  const card = within(screen.getByTestId('google-contacts-account'));
  expect(await card.findByText('demo.contacts@example.com')).toBeTruthy();
  expect(within(screen.getByTestId('contact-sync-state')).getByText('Working')).toBeTruthy();
  const summary = within(screen.getByTestId('google-contacts-last-sync'));
  expect(
    summary.getByText('12 contacts read · 4 customers filled in · 2 saved to Google'),
  ).toBeTruthy();
  expect(summary.getByText(/1 number is in two Google contacts/)).toBeTruthy();
  expect(
    card.getByText('Syncs every 6 hours and after your team saves customer details.'),
  ).toBeTruthy();
  await userEvent.click(card.getByRole('button', { name: 'Sync now' }));
  await waitFor(() =>
    expect(
      within(screen.getByTestId('google-contacts-last-sync')).getByText(
        '3 contacts read · 1 customer filled in · 0 saved to Google',
      ),
    ).toBeTruthy(),
  );
  expect(calls.some((c) => c.method === 'POST' && c.url === `${BASE}/sync`)).toBe(true);
});

it('says that nothing changed in Google instead of "0 contacts read"', async () => {
  status = {
    ...connected,
    lastSync: { ...connected.lastSync!, kind: 'changes', read: 0, filled: 1, saved: 0 },
  };
  show();
  const summary = within(await screen.findByTestId('google-contacts-last-sync'));
  expect(
    summary.getByText(
      'No changes in Google since the last sync · 1 customer filled in · 0 saved to Google',
    ),
  ).toBeTruthy();
  expect(summary.queryByText(/0 contacts read/)).toBeNull();
});

it('shows a running sync and a failed one', async () => {
  status = { ...connected, syncing: true };
  show();
  expect(await screen.findByText('Syncing with Google…')).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Sync now' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  cleanup();
  client.clear();
  status = { ...connected, state: 'unavailable', lastSync: { ...connected.lastSync!, ok: false } };
  show();
  expect(await screen.findByText(/could not reach Google/)).toBeTruthy();
  expect(screen.getByText(/will try again at the next sync/)).toBeTruthy();
});

it('turns Sync now off while the Google sign-in has expired', async () => {
  status = { ...connected, state: 'expired' };
  show();
  expect(await screen.findByText(/Google ended this sign-in/)).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Sync now' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});

it('disconnects after the confirm that says what is deleted', async () => {
  status = { ...connected };
  show();
  await userEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
  const dialog = within(screen.getByRole('alertdialog'));
  expect(dialog.getByText(/deletes everything it read from Google/)).toBeTruthy();
  await userEvent.click(dialog.getByRole('button', { name: 'Disconnect' }));
  await waitFor(() =>
    expect(calls.some((c) => c.method === 'POST' && c.url === `${BASE}/disconnect`)).toBe(true),
  );
  expect(await screen.findByRole('button', { name: 'Connect Google Contacts' })).toBeTruthy();
});

it('Settings: asks to connect first, then saves which customers go to Google', async () => {
  show('/admin/contact-sync?tab=settings');
  expect(await screen.findByText('Connect Google Contacts first')).toBeTruthy();
  cleanup();
  client.clear();
  status = { ...connected };
  show('/admin/contact-sync?tab=settings');
  const card = within(await screen.findByTestId('google-contacts-settings'));
  const save = card.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  const every = card.getByRole('switch', { name: 'Every new chat' });
  expect(every.getAttribute('aria-checked')).toBe('false');
  await userEvent.click(every);
  expect(save.disabled).toBe(false);
  await userEvent.click(save);
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
      saveNamed: true,
      saveEveryChat: true,
    }),
  );
  await waitFor(() => expect(save.disabled).toBe(true));
});

it('opens Settings from the account card', async () => {
  status = { ...connected };
  show();
  await userEvent.click(await screen.findByRole('button', { name: 'Open Settings' }));
  expect(await screen.findByTestId('google-contacts-settings')).toBeTruthy();
});
