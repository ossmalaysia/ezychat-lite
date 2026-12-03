// Nightly app updates (docs/features/nightly-updates/design.md): one setting written by admins in the
// app and by the desktop Status & Service window over the host-only route; the status joins the night
// runner's report (in-process bridge) with the setting.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AppUpdatesStatus,
  nextWindowStart,
  nightWindow,
  nightlyUpdatesBridge,
  zonedParts,
  type User,
} from '@ezychat/shared';
import { createAppUpdatesService, APP_UPDATES_KEY } from '../src/app-updates/service.js';
import { authHeaders, createUserAndLogin } from './auth-helpers.js';
import { makeTestApp, type TestApp } from './helpers.js';

let t: TestApp;
let admin: { cookie: string; user: User };
let agent: { cookie: string; user: User };

const bridge = nightlyUpdatesBridge();

beforeEach(async () => {
  bridge.host = undefined;
  bridge.onServer = undefined;
  t = await makeTestApp();
  admin = await createUserAndLogin(t, { role: 'admin' });
  agent = await createUserAndLogin(t, { role: 'agent' });
});
afterEach(async () => {
  bridge.host = undefined;
  await t.close();
});

const audits = () =>
  (
    t.ctx.db
      .prepare(
        "SELECT user_id, meta FROM audit_log WHERE action = 'settings.nightly_updates' ORDER BY id",
      )
      .all() as Array<{ user_id: number | null; meta: string }>
  ).map((r) => ({ userId: r.user_id, meta: JSON.parse(r.meta) as Record<string, unknown> }));

const appGet = (cookie = admin.cookie) =>
  t.app.inject({ method: 'GET', url: '/api/app-updates', headers: authHeaders(cookie) });
const appPut = (payload: unknown, cookie = admin.cookie) =>
  t.app.inject({
    method: 'PUT',
    url: '/api/app-updates',
    headers: authHeaders(cookie),
    payload: payload as object,
  });
const hostHeaders = { host: '127.0.0.1:7420', origin: 'http://127.0.0.1:7420' };

describe('app updates routes', () => {
  it('admins read the default (off, 03:00, blocked without the service) and save a change once', async () => {
    const first = AppUpdatesStatus.parse((await appGet()).json());
    expect(first).toMatchObject({
      enabled: false,
      time: '03:00',
      blocked: 'needs_service',
      available: null,
      nextAt: null,
      waiting: null,
      last: null,
      currentVersion: t.ctx.config.version,
    });
    expect(first.timeZone).toBe('Asia/Kuala_Lumpur');
    // A request through authHeaders uses Host "localhost" from the inject peer: this computer.
    expect(first.onThisComputer).toBe(true);

    const saved = await appPut({ enabled: true, time: '02:00' });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ enabled: true, time: '02:00' });
    expect(t.ctx.settings.get(APP_UPDATES_KEY, null)).toEqual({ enabled: true, time: '02:00' });
    expect(audits()).toEqual([
      {
        userId: admin.user.id,
        meta: {
          before: { enabled: false, time: '03:00' },
          after: { enabled: true, time: '02:00' },
          via: 'app',
        },
      },
    ]);
    // Same values again: nothing written or audited.
    await appPut({ enabled: true });
    expect(audits()).toHaveLength(1);
  });

  it('refuses agents, signed-out callers and bad bodies', async () => {
    expect((await appGet(agent.cookie)).statusCode).toBe(403);
    expect((await appPut({ enabled: true }, agent.cookie)).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/app-updates' })).statusCode).toBe(401);
    expect((await appPut({})).statusCode).toBe(400);
    expect((await appPut({ time: '07:00' })).statusCode).toBe(400);
    expect((await appPut({ enabled: true, version: '9.9.9' })).statusCode).toBe(400);
    expect(audits()).toHaveLength(0);
  });

  it('the desktop window reads and writes on the host-only route without a session', async () => {
    const get = await t.app.inject({
      method: 'GET',
      url: '/api/host/app-updates',
      headers: hostHeaders,
    });
    expect(get.statusCode).toBe(200);
    expect(AppUpdatesStatus.parse(get.json()).enabled).toBe(false);
    const put = await t.app.inject({
      method: 'PUT',
      url: '/api/host/app-updates',
      headers: hostHeaders,
      payload: { enabled: true },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ enabled: true, time: '03:00' });
    expect(audits()).toEqual([
      {
        userId: null,
        meta: {
          before: { enabled: false, time: '03:00' },
          after: { enabled: true, time: '03:00' },
          via: 'desktop',
        },
      },
    ]);
  });

  it('the host-only route refuses the tunnel, the LAN, other Host names and foreign origins', async () => {
    const cases = [
      { headers: { ...hostHeaders, 'cf-connecting-ip': '203.0.113.9' } },
      { headers: { host: '192.168.1.5:7420', origin: 'http://192.168.1.5:7420' } },
      { headers: { host: 'office-pc', origin: 'http://office-pc' } },
      { headers: hostHeaders, remoteAddress: '192.168.1.20' },
    ];
    for (const c of cases) {
      for (const method of ['GET', 'PUT'] as const) {
        const res = await t.app.inject({
          method,
          url: '/api/host/app-updates',
          payload: method === 'PUT' ? { enabled: true } : undefined,
          ...c,
        });
        expect(res.statusCode, `${method} ${JSON.stringify(c)}`).toBe(403);
      }
    }
    const evil = await t.app.inject({
      method: 'PUT',
      url: '/api/host/app-updates',
      headers: { host: '127.0.0.1:7420', origin: 'http://evil.example' },
      payload: { enabled: true },
    });
    expect(evil.statusCode).toBe(403);
    expect(audits()).toHaveLength(0);
  });

  it('a request from another device says so', async () => {
    const lan = await t.app.inject({
      method: 'GET',
      url: '/api/app-updates',
      headers: authHeaders(admin.cookie),
      remoteAddress: '192.168.1.20',
    });
    expect(lan.statusCode).toBe(200);
    expect(lan.json().onThisComputer).toBe(false);
  });
});

describe('app updates service and the night runner bridge', () => {
  it('joins the host report: next install time only while on, not blocked and a version waits', () => {
    const now = new Date('2026-12-03T10:00:00Z'); // 18:00 in Kuala Lumpur
    const svc = createAppUpdatesService(t.ctx, () => now);
    bridge.host = {
      report: () => ({ blocked: null, available: '0.2.0', waiting: 'sending', last: null }),
    };
    let s = svc.status(true);
    expect(s).toMatchObject({ blocked: null, available: '0.2.0', nextAt: null, waiting: null });
    svc.update({ enabled: true }, { userId: admin.user.id, ip: null, via: 'app' });
    s = svc.status(true);
    expect(s.nextAt).toBe('2026-12-03T19:00:00.000Z'); // 03:00 KL the next day
    expect(s.waiting).toBe('sending');
    bridge.host = {
      report: () => ({ blocked: 'unsupported_os', available: '0.2.0', waiting: null, last: null }),
    };
    expect(svc.status(true).nextAt).toBeNull();
    bridge.host = {
      report: () => {
        throw new Error('boom');
      },
    };
    expect(svc.status(true).blocked).toBe('needs_service');
    svc.shutdown();
  });

  it('gives the runner the setting, the pending sends and the install notice; shutdown unregisters', () => {
    let seen: unknown = null;
    bridge.onServer = (s) => {
      seen = s;
    };
    const svc = createAppUpdatesService(t.ctx);
    const port = bridge.server!;
    expect(seen).toBe(port);
    expect(port.edition).toBe(t.ctx.edition);
    expect(port.settings()).toEqual({
      enabled: false,
      time: '03:00',
      timeZone: 'Asia/Kuala_Lumpur',
    });
    expect(port.pendingSends()).toBe(0);
    const inWindow = new Date('2026-12-03T19:30:00Z'); // 03:30 in Kuala Lumpur
    expect(port.night(inWindow)).toBeNull(); // off
    svc.update({ enabled: true }, { userId: null, ip: null, via: 'desktop' });
    expect(port.night(inWindow)).toBe('2026-12-04');
    expect(port.night(new Date('2026-12-03T10:00:00Z'))).toBeNull();
    const events: unknown[] = [];
    t.ctx.bus.on('app:update-starting', (p) => events.push(p));
    port.installStarting('0.2.0');
    expect(events).toEqual([{ version: '0.2.0' }]);
    svc.shutdown();
    expect(bridge.server).toBeUndefined();
  });

  it('a broken saved value reads as the default', () => {
    t.ctx.settings.set(APP_UPDATES_KEY, { enabled: 'yes', time: '09:00' });
    expect(createAppUpdatesService(t.ctx).settings()).toEqual({ enabled: false, time: '03:00' });
  });
});

describe('night window helpers', () => {
  it('finds the night inside the two-hour window in the business time zone', () => {
    const tz = 'Asia/Kuala_Lumpur';
    expect(nightWindow(new Date('2026-12-03T19:00:00Z'), '03:00', tz)).toBe('2026-12-04');
    expect(nightWindow(new Date('2026-12-03T20:59:00Z'), '03:00', tz)).toBe('2026-12-04');
    expect(nightWindow(new Date('2026-12-03T21:00:00Z'), '03:00', tz)).toBeNull();
    expect(nightWindow(new Date('2026-12-03T18:59:00Z'), '03:00', tz)).toBeNull();
    expect(nextWindowStart(new Date('2026-12-03T19:30:00Z'), '03:00', tz)).toBe(
      '2026-12-03T19:30:00.000Z',
    );
    expect(nextWindowStart(new Date('2026-12-03T21:00:00Z'), '03:00', tz)).toBe(
      '2026-12-04T19:00:00.000Z',
    );
    expect(zonedParts(new Date('2026-12-03T00:30:00Z'), 'Not/AZone')).toEqual({
      day: '2026-12-03',
      minutes: 30,
    });
  });
});
