import { afterEach, describe, expect, it, vi } from 'vitest';
import { CustomerRepo } from '../src/customers/repo.js';
import { getGoogleContacts } from '../src/connectors/google-contacts/service.js';
import type { FakeGooglePeople } from '../src/connectors/google-contacts/fake.js';
import {
  defaultCountry,
  link,
  mergeGoogleContactRows,
  saveLink,
} from '../src/connectors/google-contacts/repo.js';
import { getMessages } from '../src/wa-bridge/index.js';
import {
  connectorRequests,
  connectorTestApp,
  connectThroughFake,
  expectAdminOnly,
  expectCallbackHostOnly,
  expectRemoteCannotStart,
  type GooglePaths,
} from './google-connector-helpers.js';
import type { TestApp } from './helpers.js';

const PATHS: GooglePaths = {
  connect: '/api/connectors/google-contacts/connect',
  consent: '/api/dev/fake-google-contacts/consent',
  callback: '/api/connectors/google-contacts/callback',
};
const BASE = '/api/connectors/google-contacts';
const AISYAH = '60123456789@s.whatsapp.net'; // in the fake Google as +60 12-345 6789
const TAN = '60128881234@s.whatsapp.net'; // in the fake Google as 012-888 1234 (local form)
const NEW = '60177770000@s.whatsapp.net'; // not in Google
const empty = { name: '', company: '', email: '', otherPhone: '', address: '', tags: [] };

let t: TestApp;
let seq = 0;
afterEach(async () => {
  await t?.close();
});

async function setUp() {
  const app = await connectorTestApp();
  t = app.t;
  return app;
}
const req = () => connectorRequests(t);
const service = () => getGoogleContacts(t.ctx);
const fake = () => service().fake as FakeGooglePeople;
const profile = (jid: string) => new CustomerRepo(t.ctx.db).get(jid);
const enc = encodeURIComponent;

async function incoming(chatJid: string, senderName: string, at = Date.now() + seq) {
  seq += 1;
  await getMessages(t.ctx).ingest(
    {
      id: `gc-${seq}`,
      chatJid,
      senderJid: chatJid,
      senderName,
      fromMe: false,
      type: 'text',
      body: 'hi',
      quotedId: null,
      timestamp: at,
      media: null,
    },
    'live',
  );
}

async function connectAndSync(admin: string) {
  const { callback } = await connectThroughFake(t, PATHS, admin);
  expect(callback.statusCode).toBe(200);
  // The first sync starts with the sign-in; wait for it.
  return vi.waitFor(async () => {
    const status = (await req().get(BASE, admin)).json();
    expect(status.lastSync).not.toBeNull();
    expect(status.syncing).toBe(false);
    return status;
  });
}

/** Waits until the background save to Google is done (it shares the sync's queue). */
const settle = () => service().sync();

const saveProfile = (jid: string, cookie: string, body: Partial<typeof empty>) =>
  t.app.inject({
    method: 'PUT',
    url: `/api/chats/${enc(jid)}/profile`,
    headers: { ...connectorHeaders(cookie) },
    payload: { ...empty, ...body },
  });
const connectorHeaders = (cookie: string) => ({
  cookie,
  origin: 'http://localhost',
  host: 'localhost',
});

const contactWith = (digits: string) =>
  [...fake().contacts.values()].find(
    (c) => !c.deleted && c.phones.some((p) => p.replace(/\D/g, '').endsWith(digits.slice(2))),
  );

describe('Google Contacts routes', () => {
  it('are admin only, and the callback answers only on this computer', async () => {
    const { agent } = await setUp();
    await expectAdminOnly(t, agent, [
      ['GET', BASE],
      ['POST', `${BASE}/connect`],
      ['GET', `${BASE}/connect/0123456789abcdef01234567`],
      ['PUT', `${BASE}/settings`],
      ['POST', `${BASE}/sync`],
      ['POST', `${BASE}/disconnect`],
      ['POST', '/api/dev/fake-google-contacts'],
      ['POST', '/api/dev/fake-google-contacts/contacts'],
      ['GET', '/api/dev/fake-google-contacts/contacts'],
    ]);
    await expectCallbackHostOnly(t, `${BASE}/callback?state=x&code=y`);
  });

  it('starts the Google sign-in only on the computer that runs EzyChat', async () => {
    const { admin } = await setUp();
    await expectRemoteCannotStart(t, admin, BASE, [`${BASE}/connect`]);
  });

  it('refuses Sync now before a sign-in, and saves settings with an audit row', async () => {
    const { admin } = await setUp();
    expect((await req().get(BASE, admin)).json()).toMatchObject({
      state: 'disconnected',
      linked: 0,
      settings: { saveNamed: true, saveEveryChat: false },
      onThisComputer: true,
    });
    expect((await req().post(`${BASE}/sync`, admin)).statusCode).toBe(409);
    const put = await req().put(`${BASE}/settings`, admin, {
      saveNamed: false,
      saveEveryChat: true,
    });
    expect(put.json().settings).toEqual({ saveNamed: false, saveEveryChat: true });
    expect((await req().put(`${BASE}/settings`, admin, { saveNamed: 'x' })).statusCode).toBe(400);
    const audits = t.ctx.db
      .prepare("SELECT meta FROM audit_log WHERE action = 'settings.google_contacts'")
      .all() as Array<{ meta: string }>;
    expect(audits).toHaveLength(1);
    expect(JSON.parse(audits[0]!.meta).after).toEqual({ saveNamed: false, saveEveryChat: true });
  });

  it('expired sign-in links and the fake consent page', async () => {
    const { admin } = await setUp();
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: '/api/dev/fake-google-contacts/consent?state=nope',
        })
      ).statusCode,
    ).toBe(400);
    expect((await req().get(`${BASE}/connect/${'b'.repeat(24)}`, admin)).statusCode).toBe(404);
    const { callback } = await connectThroughFake(t, PATHS, admin, 'cancel');
    expect((await req().get(BASE, admin)).json().state).toBe('disconnected');
    expect(callback.statusCode).toBeGreaterThanOrEqual(200);
  });
});

describe('Google Contacts sync', () => {
  it('fills empty Customer details from Google by phone number, never overwriting', async () => {
    const { admin } = await setUp();
    await incoming(AISYAH, 'Aisyah WA');
    await incoming(TAN, 'Tan WA');
    await incoming(NEW, 'Someone');
    new CustomerRepo(t.ctx.db).save(
      TAN,
      { name: 'Tan Ah Kow', company: null, email: null, otherPhone: null, address: null },
      [],
      null,
      1,
    );
    const status = await connectAndSync(admin);
    expect(status).toMatchObject({
      state: 'connected',
      account: 'demo.contacts@example.com',
      linked: 2,
      lastSync: { ok: true, kind: 'full', read: 2, filled: 2, ambiguous: 0 },
    });
    expect(profile(AISYAH)).toMatchObject({ name: 'Aisyah Rahman', company: 'Kedai Aisyah' });
    // The team's own name stays; only the empty email came from Google.
    expect(profile(TAN)).toMatchObject({ name: 'Tan Ah Kow', email: 'tan@example.com' });
    expect(service().linkOf(TAN)).toEqual({
      linked: true,
      fromGoogle: ['email'],
      createdByEzyChat: false,
    });
    expect(service().linkOf(NEW)).toEqual({
      linked: false,
      fromGoogle: [],
      createdByEzyChat: false,
    });
    // Logs and audit: counts only.
    const sync = t.ctx.db
      .prepare("SELECT meta FROM audit_log WHERE action = 'google_contacts.sync'")
      .get() as { meta: string };
    expect(sync.meta).not.toMatch(/Aisyah|Kedai|tan@|6012/);
  });

  it("tells Customer details which values came from Google, only inside the caller's chats", async () => {
    const { admin } = await setUp();
    await incoming(AISYAH, 'Aisyah WA');
    const link = (jid: string) => req().get(`/api/chats/${enc(jid)}/google-contact`, admin);
    expect((await link(AISYAH)).json()).toEqual({
      linked: false,
      fromGoogle: [],
      createdByEzyChat: false,
    });
    await connectAndSync(admin);
    const after = (await link(AISYAH)).json();
    expect(after).toMatchObject({ linked: true, createdByEzyChat: false });
    expect(after.fromGoogle).toEqual(expect.arrayContaining(['name', 'company']));
    expect((await link('60100000000@s.whatsapp.net')).statusCode).toBe(404);
  });

  it('saves a customer a teammate names to Google, in the EzyChat group, and fills empty Google fields', async () => {
    const { admin } = await setUp();
    await incoming(TAN, 'Tan WA');
    await incoming(NEW, 'Someone');
    await connectAndSync(admin);
    // A new name: a new Google contact with the number, in the "EzyChat" group.
    expect((await saveProfile(NEW, admin, { name: 'Farah', company: 'Farah Co' })).statusCode).toBe(
      200,
    );
    await settle();
    const created = contactWith('60177770000')!;
    expect(created).toMatchObject({ name: 'Farah', company: 'Farah Co' });
    expect(created.phones).toEqual(['+60177770000']);
    expect([...fake().groups.values()]).toEqual(['EzyChat']);
    expect(created.groups).toHaveLength(1);
    expect(service().linkOf(NEW)).toMatchObject({ linked: true, createdByEzyChat: true });
    // An existing Google contact: only its empty fields are filled; its own name stays.
    const tan = contactWith('60128881234')!;
    await saveProfile(TAN, admin, {
      name: 'Tan Ah Kow',
      company: 'Tan Trading',
      email: 'tan@example.com',
    });
    await settle();
    expect(fake().contacts.get(tan.resourceName)).toMatchObject({
      name: 'Mr Tan',
      company: 'Tan Trading',
      email: 'tan@example.com',
    });
    // Saving again changes nothing more in Google (no duplicate contact).
    await saveProfile(NEW, admin, { name: 'Farah', company: 'Farah Co', email: 'f@x.my' });
    await settle();
    expect([...fake().contacts.values()].filter((c) => !c.deleted)).toHaveLength(3);
    expect(contactWith('60177770000')!.email).toBe('f@x.my');
    expect(
      (await req().get('/api/dev/fake-google-contacts/contacts', admin)).json().contacts,
    ).toHaveLength(3);
  });

  it('retries once when the contact changed in Google meanwhile (etag)', async () => {
    const { admin } = await setUp();
    await incoming(TAN, 'Tan WA');
    await connectAndSync(admin);
    const tan = contactWith('60128881234')!;
    // Google changes the contact between EzyChat's read and its write.
    const client = fake();
    let changes = 0;
    client.beforeUpdate = (resourceName) => {
      if (changes++ === 0) client.edit(resourceName, { address: 'Penang' });
    };
    await saveProfile(TAN, admin, { name: 'Tan', company: 'Tan Trading' });
    await settle();
    expect(client.contacts.get(tan.resourceName)).toMatchObject({
      company: 'Tan Trading',
      address: 'Penang',
    });
  });

  it('follows changes in Google, reads all again when the sync token expired, and forgets deleted contacts', async () => {
    const { admin } = await setUp();
    await incoming(AISYAH, 'Aisyah WA');
    await incoming(TAN, 'Tan WA');
    await connectAndSync(admin);
    const aisyah = contactWith('60123456789')!;
    const tan = contactWith('60128881234')!;
    fake().edit(aisyah.resourceName, { name: 'Aisyah binti Rahman' });
    let result = await service().sync();
    expect(result).toMatchObject({ ok: true, kind: 'changes', read: 1 });
    expect(profile(AISYAH)!.name).toBe('Aisyah binti Rahman');
    // A teammate's own value is never replaced.
    new CustomerRepo(t.ctx.db).save(
      AISYAH,
      { ...profile(AISYAH)!, name: 'Puan Aisyah' },
      [],
      null,
      2,
    );
    fake().edit(aisyah.resourceName, { name: 'A. Rahman' });
    fake().expireSyncTokens();
    result = await service().sync();
    expect(result).toMatchObject({ ok: true, kind: 'full' });
    expect(profile(AISYAH)!.name).toBe('Puan Aisyah');
    // Deleted in Google: the link is gone and EzyChat never creates it again.
    fake().remove(tan.resourceName);
    await service().sync();
    expect(service().linkOf(TAN).linked).toBe(false);
    await saveProfile(TAN, admin, { name: 'Tan again' });
    await settle();
    expect(contactWith('60128881234')).toBeUndefined();
  });

  it('leaves a number two Google contacts share alone', async () => {
    const { admin } = await setUp();
    await incoming(AISYAH, 'Aisyah WA');
    expect(
      (
        await req().post('/api/dev/fake-google-contacts/contacts', admin, {
          name: 'Aisyah (office)',
          phone: '+60123456789',
        })
      ).statusCode,
    ).toBe(200);
    const status = await connectAndSync(admin);
    expect(status.lastSync).toMatchObject({ ambiguous: 1, filled: 0 });
    expect((await req().post(`${BASE}/sync`, admin)).json().lastSync).toMatchObject({
      kind: 'changes',
      ambiguous: 1,
    });
    expect(profile(AISYAH)?.name ?? null).toBeNull();
    // A teammate names it: still not written to either contact, and no third one.
    await saveProfile(AISYAH, admin, { name: 'Aisyah' });
    await settle();
    expect([...fake().contacts.values()]).toHaveLength(3);
  });

  it('with "every new chat" on, saves a new chat under its WhatsApp name', async () => {
    const { admin } = await setUp();
    await connectAndSync(admin);
    await req().put(`${BASE}/settings`, admin, { saveNamed: true, saveEveryChat: true });
    await incoming(NEW, 'Ali Hassan');
    await settle();
    expect(contactWith('60177770000')).toMatchObject({ name: 'Ali Hassan' });
  });

  it('"every new chat" saves only chats that start after it was switched on, once each', async () => {
    const { admin } = await setUp();
    const OLD = '60177771111@s.whatsapp.net';
    await incoming(OLD, 'Old Customer', Date.now() - 86_400_000);
    await connectAndSync(admin);
    await req().put(`${BASE}/settings`, admin, { saveNamed: true, saveEveryChat: true });
    // An old chat writing again, and the next sync: the history is never uploaded.
    await incoming(OLD, 'Old Customer');
    await service().sync();
    expect(contactWith('60177771111')).toBeUndefined();
    // A new chat while a sync runs: one contact, never two.
    await incoming(NEW, 'Ali Hassan');
    await Promise.all([service().sync(), settle()]);
    const made = [...fake().contacts.values()].filter((c) =>
      c.phones.some((p) => p.endsWith('177770000')),
    );
    expect(made).toHaveLength(1);
    // Switched off and on again: the time moves, old chats stay out.
    await req().put(`${BASE}/settings`, admin, { saveNamed: true, saveEveryChat: false });
    await req().put(`${BASE}/settings`, admin, { saveNamed: true, saveEveryChat: true });
    await service().sync();
    expect(contactWith('60177771111')).toBeUndefined();
  });

  it('finds the EzyChat group again when it was deleted in Google', async () => {
    const { admin } = await setUp();
    await incoming(NEW, 'Someone');
    await connectAndSync(admin);
    await saveProfile(NEW, admin, { name: 'Farah' });
    await settle();
    const [first] = [...fake().groups.keys()];
    fake().groups.clear();
    const OTHER = '60177772222@s.whatsapp.net';
    await incoming(OTHER, 'Other');
    await saveProfile(OTHER, admin, { name: 'Other Person' });
    await settle();
    const created = contactWith('60177772222')!;
    expect(created).toMatchObject({ name: 'Other Person' });
    expect([...fake().groups.values()]).toEqual(['EzyChat']);
    expect(created.groups).toEqual([...fake().groups.keys()]);
    expect(created.groups).not.toContain(first);
  });

  it('keeps a change for Google while Google is unreachable, and saves it on the next run', async () => {
    const { admin } = await setUp();
    await incoming(TAN, 'Tan WA');
    await connectAndSync(admin);
    const tan = contactWith('60128881234')!;
    await req().post('/api/dev/fake-google-contacts', admin, { state: 'unavailable' });
    await saveProfile(TAN, admin, { name: 'Tan', company: 'Tan Trading' });
    await vi.waitFor(() => expect(service().status().syncing).toBe(false));
    await settle();
    expect(fake().contacts.get(tan.resourceName)!.company ?? null).toBeNull();
    await req().post('/api/dev/fake-google-contacts', admin, { state: 'ok' });
    await settle();
    expect(fake().contacts.get(tan.resourceName)).toMatchObject({ company: 'Tan Trading' });
  });

  it('stops while Google is unreachable and reports the failed run', async () => {
    const { admin } = await setUp();
    await connectAndSync(admin);
    await req().post('/api/dev/fake-google-contacts', admin, { state: 'unavailable' });
    const result = await service().sync();
    expect(result).toMatchObject({ ok: false, read: 0 });
    expect((await req().get(BASE, admin)).json().lastSync.ok).toBe(false);
  });

  it('disconnect forgets what came from Google and clears only unchanged values', async () => {
    const { admin } = await setUp();
    await incoming(AISYAH, 'Aisyah WA');
    await incoming(TAN, 'Tan WA');
    await connectAndSync(admin);
    // A teammate changed Aisyah's company: it is theirs and stays.
    new CustomerRepo(t.ctx.db).save(
      AISYAH,
      { ...profile(AISYAH)!, company: 'Aisyah Sdn Bhd' },
      [],
      null,
      3,
    );
    const r = await req().post(`${BASE}/disconnect`, admin);
    expect(r.json()).toMatchObject({ state: 'disconnected', linked: 0, lastSync: null });
    expect(profile(AISYAH)).toMatchObject({ name: null, company: 'Aisyah Sdn Bhd' });
    expect(profile(TAN)).toMatchObject({ name: null, email: null });
    const count = (table: string) =>
      (t.ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    expect(count('google_contacts')).toBe(0);
    expect(count('google_contact_links')).toBe(0);
    const forget = t.ctx.db
      .prepare("SELECT meta FROM audit_log WHERE action = 'google_contacts.forget'")
      .get() as { meta: string };
    expect(JSON.parse(forget.meta)).toEqual({ cleared: 2 });
  });

  it('disconnect waits for a save in progress, so nothing from Google is written back after it', async () => {
    const { admin } = await setUp();
    await incoming(NEW, 'Someone');
    await connectAndSync(admin);
    // Google answers the new contact only after Disconnect has started.
    let creating!: () => void;
    const created = new Promise<void>((resolve) => (creating = resolve));
    let release!: () => void;
    fake().beforeCreate = () => {
      creating();
      return new Promise<void>((resolve) => (release = resolve));
    };
    await saveProfile(NEW, admin, { name: 'Farah' });
    await created;
    const disconnecting = req().post(`${BASE}/disconnect`, admin);
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    expect((await disconnecting).statusCode).toBe(200);
    // Let a save that Disconnect did not wait for finish before counting.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const count = (table: string) =>
      (t.ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    expect(count('google_contacts')).toBe(0);
    expect(count('google_contact_links')).toBe(0);
  });

  it('a contact deleted in Google is not created again after a new sign-in', async () => {
    const { admin } = await setUp();
    await incoming(TAN, 'Tan WA');
    await connectAndSync(admin);
    await saveProfile(TAN, admin, { name: 'Tan' });
    await settle();
    fake().remove(contactWith('60128881234')!.resourceName);
    await service().sync();
    await req().post(`${BASE}/disconnect`, admin);
    // Only a bare marker stays: no Google id, no Google value.
    expect(link(t.ctx.db, TAN)).toMatchObject({ resourceName: '', filled: {}, gone: true });
    await connectAndSync(admin);
    await saveProfile(TAN, admin, { name: 'Tan Ah Kow' });
    await settle();
    expect(contactWith('60128881234')).toBeUndefined();
  });
});

describe('Google Contacts tables', () => {
  it("reads a local Google number with the inbox's own country, else Malaysia", async () => {
    await setUp();
    expect(defaultCountry(t.ctx.db)).toBe('60');
    t.ctx.db
      .prepare("UPDATE inboxes SET own_jid = '6591234567:3@s.whatsapp.net' WHERE id = 1")
      .run();
    expect(defaultCountry(t.ctx.db)).toBe('65');
  });

  it('moves a link with a merged chat, keeping the one the target already has', async () => {
    await setUp();
    const db = t.ctx.db;
    saveLink(db, { chatJid: 'a', resourceName: 'people/a', filled: { name: 'A' } }, 1);
    mergeGoogleContactRows(db, 'a', 'b');
    expect(link(db, 'a')).toBeNull();
    expect(link(db, 'b')).toMatchObject({ resourceName: 'people/a', filled: { name: 'A' } });
    saveLink(db, { chatJid: 'c', resourceName: 'people/c', filled: {} }, 2);
    mergeGoogleContactRows(db, 'c', 'b');
    expect(link(db, 'c')).toBeNull();
    expect(link(db, 'b')!.resourceName).toBe('people/a');
  });
});
