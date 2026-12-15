import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { io as ioClient, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@ezychat/shared';
import { makeTestApp, type TestApp } from './helpers.js';
import { authHeaders, createUserAndLogin } from './auth-helpers.js';
import { createContactTyping } from '../src/realtime/contact-typing.js';

// Customer typing in the inbox (owner decision 2026-12-14, "open chat only"; ported from EzyChat Cloud): a window says
// which chat it shows (`viewing`); the open direct chats are followed on the number (`watchPresence`), and a followed
// customer's typing reaches the people who may open the chat as `contact:typing`. Groups are never followed; with no
// chat open the number goes offline after a short delay, so the phone gets its notifications back.
type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let t: TestApp;
const sockets: ClientSocket[] = [];
const customer = '60123450001@s.whatsapp.net';
const group = '120363000000000001@g.us';
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (check: () => boolean, ms = 2000) => {
  for (let waited = 0; !check() && waited < ms; waited += 20) await delay(20);
  expect(check()).toBe(true);
};

async function connect(cookie: string): Promise<ClientSocket> {
  const s: ClientSocket = ioClient(t.url!, {
    transports: ['websocket'],
    reconnection: false,
    extraHeaders: { cookie },
    forceNew: true,
  });
  sockets.push(s);
  await new Promise<void>((resolve, reject) => {
    s.once('connect', () => resolve());
    s.once('connect_error', reject);
  });
  return s;
}

beforeEach(async () => {
  t = await makeTestApp({ listen: true });
  t.wa.simulateStatus({ state: 'open' });
  t.wa.simulateIncoming({ chatJid: customer, body: 'Hello' });
  t.wa.simulateIncoming({
    chatJid: group,
    body: 'Hi all',
    senderJid: '60123450002@s.whatsapp.net',
  });
  await until(() => !!t.ctx.db.prepare('SELECT 1 FROM chats WHERE jid = ?').get(group));
});

afterEach(async () => {
  for (const s of sockets.splice(0)) s.disconnect();
  await t.close();
});

describe('customer typing', () => {
  it('follows an open direct chat and sends its typing to teammates; never a group', async () => {
    const a = await createUserAndLogin(t, { role: 'admin' });
    const b = await createUserAndLogin(t, { role: 'agent' });
    const viewer = await connect(a.cookie);
    const teammate = await connect(b.cookie);
    const seen: Array<{ chatJid: string; typing: boolean }> = [];
    teammate.on('contact:typing', (p) => seen.push(p));

    viewer.emit('viewing', { chatJid: group });
    await delay(150);
    expect(t.wa.watched).toEqual([]);

    viewer.emit('viewing', { chatJid: customer });
    await until(() => t.wa.watched.length === 1);
    expect(t.wa.watched).toEqual([customer]);

    t.wa.fakePresence(customer, 'composing');
    await until(() => seen.length === 1);
    expect(seen[0]).toEqual({ chatJid: customer, typing: true });
    t.wa.fakePresence(customer, 'paused');
    await until(() => seen.length === 2);
    expect(seen[1]).toEqual({ chatJid: customer, typing: false });
  });

  it('ignores a chat the user may not open', async () => {
    const a = await createUserAndLogin(t, { role: 'admin' });
    const s = await connect(a.cookie);
    s.emit('viewing', { chatJid: '60999999999@s.whatsapp.net#77' });
    s.emit('viewing', { chatJid: 'x'.repeat(300) });
    await delay(150);
    expect(t.wa.watched).toEqual([]);
  });

  it('a closed window stops forwarding at once; the number goes offline after the delay', async () => {
    const seen: boolean[] = [];
    const typing = createContactTyping(t.ctx, (_jid, on) => seen.push(on), { offlineMs: 80 });
    try {
      typing.view('window-1', customer);
      await until(() => t.wa.watched.length === 1);
      typing.view('window-1', null);
      t.wa.fakePresence(customer, 'composing');
      await delay(20);
      expect(seen).toEqual([]);
      expect(t.wa.watched).toEqual([customer]);
      // Another chat opened inside the delay keeps the number online.
      typing.view('window-2', customer);
      await delay(120);
      expect(t.wa.watched).toEqual([customer]);
      typing.view('window-2', null);
      await until(() => t.wa.watched.length === 0);
    } finally {
      typing.close();
    }
  });

  it('follows the open chats again after WhatsApp reconnects', async () => {
    const typing = createContactTyping(t.ctx, () => {}, { offlineMs: 50 });
    try {
      typing.view('window-1', customer);
      await until(() => t.wa.watched.length === 1);
      t.wa.watched = [];
      t.wa.simulateStatus({ state: 'connecting' });
      t.wa.simulateStatus({ state: 'open' });
      await until(() => t.wa.watched.length === 1);
    } finally {
      typing.close();
    }
  });
});

describe('POST /api/dev/fake-presence', () => {
  it('delivers typing only for a followed chat and refuses a bad state', async () => {
    const a = await createUserAndLogin(t, { role: 'admin' });
    const post = (payload: object) =>
      t.app.inject({
        method: 'POST',
        url: '/api/dev/fake-presence',
        headers: authHeaders(a.cookie),
        payload,
      });
    const before = await post({ chatJid: customer, state: 'composing' });
    expect(before.statusCode).toBe(200);
    expect(before.json()).toEqual({ delivered: false, watched: 0 });
    const viewer = await connect(a.cookie);
    const seen: Array<{ chatJid: string; typing: boolean }> = [];
    viewer.on('contact:typing', (p) => seen.push(p));
    viewer.emit('viewing', { chatJid: customer });
    await until(() => t.wa.watched.includes(customer));
    expect((await post({ chatJid: customer, state: 'composing' })).json()).toEqual({
      delivered: true,
      watched: 1,
    });
    await until(() => seen.length === 1);
    expect(seen).toEqual([{ chatJid: customer, typing: true }]);
    expect((await post({ chatJid: customer, state: 'shouting' })).statusCode).toBe(400);
    expect((await post({ chatJid: customer, state: 'paused', inboxId: 9 })).statusCode).toBe(404);
  });
});
