// One Google account can serve several connectors, and Google keeps ONE grant per person and project: cancelling
// a connector's sign-in at Google can cancel the others' access too. So Disconnect (and a refused sign-in)
// revokes only when no other connector of this install uses the same account.
import { afterEach, describe, expect, it } from 'vitest';
import {
  getGoogleContacts,
  TOKENS_SETTING as CONTACTS,
} from '../src/connectors/google-contacts/service.js';
import { TOKENS_SETTING as SHEETS } from '../src/connectors/google-sheets/service.js';
import { TOKENS_SETTING as DRIVE } from '../src/connectors/google-drive/service.js';
import { TOKENS_SETTING as CALENDAR } from '../src/connectors/google-calendar/service.js';
import { GOOGLE_TOKEN_SETTINGS } from '../src/connectors/google-account.js';
import {
  connectorRequests,
  connectorTestApp,
  connectThroughFake,
  type GooglePaths,
} from './google-connector-helpers.js';
import type { TestApp } from './helpers.js';

const BASE = '/api/connectors/google-contacts';
const PATHS: GooglePaths = {
  connect: `${BASE}/connect`,
  consent: '/api/dev/fake-google-contacts/consent',
  callback: `${BASE}/callback`,
};
let t: TestApp;
afterEach(async () => {
  await t?.close();
});

const account = () =>
  (JSON.parse(t.ctx.settings.getSecret(CONTACTS)!) as { account: string }).account;
/** Another connector of this install, signed in with `email`. */
const signedIn = (setting: string, email: string | null) =>
  t.ctx.settings.setSecret(
    setting,
    JSON.stringify({
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: Date.now() + 3_600_000,
      account: email,
      scope: [],
      connectedAt: 1,
    }),
  );
const revoked = () => getGoogleContacts(t.ctx).fake!.calls.filter((c) => c === 'revoke').length;

async function connected() {
  const app = await connectorTestApp();
  t = app.t;
  await connectThroughFake(t, PATHS, app.admin);
  return () => connectorRequests(t).post(`${BASE}/disconnect`, app.admin);
}

describe('a Google account shared by several connectors', () => {
  it('knows every Google connector', () => {
    expect([...GOOGLE_TOKEN_SETTINGS].sort()).toEqual([CALENDAR, CONTACTS, DRIVE, SHEETS].sort());
  });

  it.each([CALENDAR, SHEETS, DRIVE])(
    'Disconnect forgets only its own sign-in while %s uses the same account',
    async (other) => {
      const disconnect = await connected();
      signedIn(other, account().toUpperCase());
      const out = await disconnect();
      expect(out.json().state).toBe('disconnected');
      expect(t.ctx.settings.getSecret(CONTACTS)).toBeNull();
      expect(t.ctx.settings.getSecret(other)).not.toBeNull();
      expect(revoked()).toBe(0);
    },
  );

  it('never revokes while another sign-in has an unknown account', async () => {
    const disconnect = await connected();
    signedIn(SHEETS, null);
    await disconnect();
    expect(revoked()).toBe(0);
  });

  it('revokes at Google when it is the last one, or the others use another account', async () => {
    const disconnect = await connected();
    signedIn(SHEETS, 'someone.else@example.com');
    await disconnect();
    expect(revoked()).toBe(1);
  });

  it('a sign-in without the needed permission does not cancel the other connectors', async () => {
    const app = await connectorTestApp();
    t = app.t;
    const fake = getGoogleContacts(t.ctx).fake!;
    signedIn(CALENDAR, null);
    const start = (await connectorRequests(t).post(`${BASE}/connect`, app.admin)).json() as {
      authorizationUrl: string;
    };
    const url = new URL(start.authorizationUrl);
    const code = fake.issueCode(url.searchParams.get('code_challenge')!, 'openid email');
    const page = await t.app.inject({
      method: 'GET',
      url: `${PATHS.callback}?state=${url.searchParams.get('state')}&code=${code}`,
    });
    expect(page.statusCode).toBe(400);
    expect(page.body).toContain('access was not allowed');
    expect(revoked()).toBe(0);
  });
});
