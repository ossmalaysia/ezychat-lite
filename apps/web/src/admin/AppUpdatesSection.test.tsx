import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AppUpdatesStatus } from '@ezychat/shared';
import { AppUpdatesSection } from './AppUpdatesSection';

let client: QueryClient;
let status: AppUpdatesStatus;
let fail = false;
const puts: unknown[] = [];
const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), {
    status: code,
    headers: { 'content-type': 'application/json' },
  });
const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
  if (url !== '/api/app-updates') throw new Error(`unexpected ${url}`);
  if (init?.method === 'PUT') {
    const body = JSON.parse(String(init.body)) as Partial<AppUpdatesStatus>;
    puts.push(body);
    if (fail) return json({ error: { code: 'internal', message: 'Could not save' } }, 500);
    status = { ...status, ...body };
    return json(status);
  }
  return json(status);
});

const base: AppUpdatesStatus = {
  enabled: false,
  time: '03:00',
  timeZone: 'Asia/Kuala_Lumpur',
  currentVersion: '0.1.97',
  blocked: null,
  available: '0.2.0',
  nextAt: null,
  waiting: null,
  last: null,
  onThisComputer: true,
};

beforeEach(() => {
  status = { ...base };
  fail = false;
  puts.length = 0;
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
const show = () =>
  render(
    <QueryClientProvider client={client}>
      <AppUpdatesSection />
    </QueryClientProvider>,
  );

it('is off by default; turning it on and saving sends only the switch and the hour', async () => {
  show();
  expect(await screen.findByText('Version 0.1.97 · 0.2.0 is ready to install')).toBeTruthy();
  const toggle = screen.getByRole('switch', { name: 'Install updates every night' });
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect((screen.getByTestId('app-updates-save') as HTMLButtonElement).disabled).toBe(true);
  await userEvent.click(toggle);
  expect(screen.getByText(/Time zone: Asia\/Kuala_Lumpur/)).toBeTruthy();
  await userEvent.click(screen.getByTestId('app-updates-save'));
  await waitFor(() => expect(puts).toEqual([{ enabled: true, time: '03:00' }]));
  expect(await screen.findByTestId('app-updates-next')).toBeTruthy();
});

it('shows the next install, waiting, up to date and last night', async () => {
  status = {
    ...base,
    enabled: true,
    nextAt: '2026-12-03T19:00:00.000Z',
    last: { status: 'success', from: '0.1.96', version: '0.1.97', at: '2026-12-02T19:04:00Z' },
  };
  show();
  expect((await screen.findByTestId('app-updates-next')).textContent).toMatch(
    /Next install: 0\.2\.0/,
  );
  expect(screen.getByText(/Updated last night from 0\.1\.96 to 0\.1\.97/)).toBeTruthy();
  cleanup();
  client.clear();
  status = {
    ...base,
    enabled: true,
    waiting: 'sending',
    last: { status: 'rolled_back', from: '0.1.97', version: '0.2.0', at: '2026-12-02T19:04:00Z' },
  };
  show();
  expect((await screen.findByTestId('app-updates-next')).textContent).toMatch(
    /messages are still sending/,
  );
  expect(screen.getByText("Last night's update did not finish")).toBeTruthy();
  cleanup();
  client.clear();
  status = { ...base, enabled: true, available: null };
  show();
  expect((await screen.findByTestId('app-updates-next')).textContent).toMatch(/up to date/);
});

it('explains each blocked state and keeps the switch off', async () => {
  const cases: Array<[Partial<AppUpdatesStatus>, RegExp]> = [
    [{ blocked: 'needs_service' }, /On this computer, open “Status & Service…”/],
    [{ blocked: 'needs_service', onThisComputer: false }, /On the computer that runs EzyChat/],
    [{ blocked: 'not_installed' }, /not installed in Program Files/],
    [{ blocked: 'unsupported_os' }, /work on Windows for now/],
    [{ blocked: 'edition_unsupported' }, /not ready for this edition/],
  ];
  for (const [over, text] of cases) {
    status = { ...base, ...over };
    show();
    expect(await screen.findByText(text)).toBeTruthy();
    const toggle = screen.getByRole('switch', { name: 'Install updates every night' });
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    client.clear();
  }
});

it('shows a failed save', async () => {
  fail = true;
  show();
  await userEvent.click(await screen.findByRole('switch', { name: 'Install updates every night' }));
  await userEvent.click(screen.getByTestId('app-updates-save'));
  expect(await screen.findByText('Could not save')).toBeTruthy();
});
