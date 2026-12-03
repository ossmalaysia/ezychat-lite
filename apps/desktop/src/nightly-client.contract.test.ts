// Owner rule: a client of a route is tested against the real server. The Status & Service window's nightly
// switch (nightly-client.ts) sends its real requests over loopback HTTP to the real server's host-only route.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { makeTestApp, type TestApp } from '../../../packages/server/test/helpers.js';
import { authHeaders, createUserAndLogin } from '../../../packages/server/test/auth-helpers.js';
import { fetchNightly, saveNightly } from './nightly-client.js';

let t: TestApp;
let port = 0;
beforeEach(async () => {
  t = await makeTestApp();
  await t.app.listen({ port: 0, host: '127.0.0.1' });
  const address = t.app.server.address();
  port = typeof address === 'object' && address ? address.port : 0;
});
afterEach(async () => {
  await t.close();
});

it('reads and saves the setting on the host-only route; the admin app sees the same value', async () => {
  expect(await fetchNightly(port)).toMatchObject({
    enabled: false,
    time: '03:00',
    blocked: 'needs_service',
  });
  expect(await saveNightly(port, { enabled: true, time: '01:00' })).toMatchObject({
    enabled: true,
    time: '01:00',
  });
  const admin = await createUserAndLogin(t, { role: 'admin' });
  const app = await t.app.inject({
    method: 'GET',
    url: '/api/app-updates',
    headers: authHeaders(admin.cookie),
  });
  expect(app.json()).toMatchObject({ enabled: true, time: '01:00' });
  const row = t.ctx.db
    .prepare("SELECT user_id, meta FROM audit_log WHERE action = 'settings.nightly_updates'")
    .get() as { user_id: number | null; meta: string };
  expect(row.user_id).toBeNull();
  expect(JSON.parse(row.meta)).toMatchObject({ via: 'desktop' });
});
