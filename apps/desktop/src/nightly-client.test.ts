import { describe, expect, it, vi } from 'vitest';
import { APP_UPDATES_TIMES } from '../../../packages/shared/src/app-updates.js';
import {
  NIGHTLY_TIMES,
  fetchNightly,
  parseNightlyChange,
  parseNightlyView,
  saveNightly,
} from './nightly-client.js';

const view = {
  enabled: true,
  time: '03:00',
  timeZone: 'Asia/Kuala_Lumpur',
  currentVersion: '0.1.97',
  blocked: null,
  available: '0.2.0',
  nextAt: '2026-12-03T19:00:00.000Z',
  waiting: null,
  last: { status: 'success', from: '0.1.96', version: '0.1.97', at: '2026-12-02T19:04:00Z' },
  onThisComputer: true,
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('nightly updates client (status window)', () => {
  it('keeps the same hours as the server', () => {
    expect([...NIGHTLY_TIMES]).toEqual([...APP_UPDATES_TIMES]);
  });

  it('reads only the checked fields', () => {
    expect(parseNightlyView(view)).toEqual({
      enabled: true,
      time: '03:00',
      timeZone: 'Asia/Kuala_Lumpur',
      blocked: null,
      available: '0.2.0',
      nextAt: '2026-12-03T19:00:00.000Z',
      waiting: null,
      last: { status: 'success', from: '0.1.96', version: '0.1.97', at: '2026-12-02T19:04:00Z' },
    });
    expect(
      parseNightlyView({
        ...view,
        blocked: 'odd',
        waiting: 'sending',
        last: { status: 'x' },
        timeZone: 5,
      }),
    ).toMatchObject({ blocked: null, waiting: 'sending', last: null, timeZone: 'UTC' });
    expect(parseNightlyView({ ...view, time: '09:00' })).toBeNull();
    expect(parseNightlyView('nope')).toBeNull();
  });

  it('accepts only { enabled, time } from the window', () => {
    expect(parseNightlyChange({ time: '01:00', enabled: false })).toEqual({
      enabled: false,
      time: '01:00',
    });
    for (const bad of [
      null,
      [],
      { enabled: true },
      { enabled: 1, time: '01:00' },
      { enabled: true, time: '1' },
    ])
      expect(() => parseNightlyChange(bad)).toThrow('Invalid');
  });

  it('talks only to the host-only route on loopback', async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) =>
      init?.method === 'PUT' ? json({ ...view, enabled: false }) : json(view),
    );
    expect(await fetchNightly(7420, fetcher as never)).toMatchObject({ enabled: true });
    expect(fetcher.mock.calls[0]![0]).toBe('http://127.0.0.1:7420/api/host/app-updates');
    expect(
      await saveNightly(7420, { enabled: false, time: '03:00' }, fetcher as never),
    ).toMatchObject({
      enabled: false,
    });
    const [, init] = fetcher.mock.calls[1]!;
    expect(init).toMatchObject({ method: 'PUT', redirect: 'error' });
    expect(JSON.parse(String(init!.body))).toEqual({ enabled: false, time: '03:00' });
  });

  it('hides the block when the server does not answer, and reports a failed save', async () => {
    expect(await fetchNightly(7420, (async () => json({}, 403)) as never)).toBeNull();
    expect(
      await fetchNightly(7420, (async () => {
        throw new Error('ECONNREFUSED');
      }) as never),
    ).toBeNull();
    await expect(
      saveNightly(7420, { enabled: true, time: '03:00' }, (async () => json({}, 403)) as never),
    ).rejects.toThrow('Could not save');
  });
});
