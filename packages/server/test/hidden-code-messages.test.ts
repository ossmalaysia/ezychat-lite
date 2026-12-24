import Database from 'better-sqlite3';
import { HIDDEN_CODE_PREVIEW } from '@ezychat/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computeInboxStats } from '../src/chats/stats.js';
import { migrate } from '../src/db/migrate.js';
import { getChats, getMessages } from '../src/wa-bridge/index.js';
import { createUserAndLogin } from './auth-helpers.js';
import { makeTestApp, type TestApp } from './helpers.js';

const BANK = '60125550199@s.whatsapp.net';
let t: TestApp;
beforeEach(async () => {
  t = await makeTestApp();
});
afterEach(async () => {
  await t.close();
});

const receive = (id: string, type: 'text' | 'hidden_code', body: string, at = Date.now()) =>
  getMessages(t.ctx).ingest(
    {
      id,
      chatJid: BANK,
      senderJid: BANK,
      senderName: 'Demo Bank',
      fromMe: false,
      type,
      body,
      quotedId: null,
      timestamp: at,
      media: null,
    },
    'live',
  );

describe('one-time codes that only the phone shows', () => {
  it('shows in the chat and the list, counts as unread and notifies', async () => {
    const notified: string[] = [];
    t.ctx.bus.on('inbound:notify', ({ message }) => notified.push(message.type));
    await receive('CODE', 'hidden_code', '');
    const chat = getChats(t.ctx)
      .list({ assigned: 'any', limit: 10 }, 1)
      .chats.find((c) => c.jid === BANK);
    expect(chat).toMatchObject({ lastMessagePreview: HIDDEN_CODE_PREVIEW, unreadCount: 1 });
    expect(getMessages(t.ctx).list(BANK, { limit: 5 }).messages[0]).toMatchObject({
      type: 'hidden_code',
      body: '',
    });
    expect(notified).toEqual(['hidden_code']);
  });

  it('cannot be reacted to, replied to or downloaded', async () => {
    await receive('CODE', 'hidden_code', '');
    const { user } = await createUserAndLogin(t, { role: 'admin' });
    const messages = getMessages(t.ctx);
    await expect(messages.sendReaction('CODE', '👍', user.id)).rejects.toThrow(
      'cannot get a reaction',
    );
    await expect(messages.redownload('CODE')).rejects.toThrow('no media');
    expect(() =>
      messages.sendText(BANK, { text: 'Hi', clientId: 'c-1', quotedId: 'CODE' }, user.id),
    ).toThrow('cannot be replied to');
  });

  it('is not a customer who waits, and statistics do not count it', async () => {
    const at = Date.now() - 5000;
    await receive('CODE', 'hidden_code', '', at);
    const stats = () =>
      computeInboxStats(t.ctx.db, { days: 7, timeZone: 'Asia/Kuala_Lumpur', now: Date.now() });
    expect(stats().daily.reduce((n, d) => n + d.inbound, 0)).toBe(0);
    await receive('ASK', 'text', 'Are you open?', at + 1000);
    expect(stats().daily.reduce((n, d) => n + d.inbound, 0)).toBe(1);
  });

  it('migration 052 accepts the type and keeps every row, column and index', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    migrate(db, 51);
    const columns = () => db.prepare('PRAGMA table_info(messages)').all();
    const indexes = () =>
      db
        .prepare(
          "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'messages' ORDER BY name",
        )
        .all();
    const names = () => (columns() as { name: string }[]).map((c) => c.name);
    db.prepare(
      "INSERT INTO chats (jid, type, name, updated_at) VALUES (?, 'dm', 'Demo Bank', 1)",
    ).run(BANK);
    const add = (id: string, type: string) =>
      db
        .prepare(
          "INSERT INTO messages (id, chat_jid, from_me, type, body, status, timestamp, created_at) VALUES (?, ?, 0, ?, 'x', 'read', 1, 1)",
        )
        .run(id, BANK, type);
    add('OLD', 'contact');
    expect(() => add('CODE', 'hidden_code')).toThrow(/CHECK/);
    const before = {
      names: names(),
      indexes: indexes(),
      row: db.prepare('SELECT * FROM messages').get(),
    };
    migrate(db, 52);
    expect({
      names: names(),
      indexes: indexes(),
      row: db.prepare('SELECT * FROM messages').get(),
    }).toEqual(before);
    add('CODE', 'hidden_code');
    expect(() => add('BAD', 'nonsense')).toThrow(/CHECK/);
    db.close();
  });
});
