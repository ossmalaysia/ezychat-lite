import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { migrate } from '../src/db/migrate.js';
import { makeTestApp, type TestApp } from './helpers.js';
import { getChats, getMessages } from '../src/wa-bridge/index.js';
import { previewOf } from '../src/messages/repo.js';

const GROUP = '120363000000077@g.us';
const CARD = 'Khairi IT\n+60 12-345 6789';
let t: TestApp;
beforeEach(async () => {
  t = await makeTestApp();
});
afterEach(async () => {
  await t.close();
});

describe('contact cards', () => {
  it('stores a shared contact with its text, shows it in the chat list and resolves a reply that quotes it', async () => {
    const base = {
      chatJid: GROUP,
      senderJid: '60124444444@s.whatsapp.net',
      senderName: 'Adrizal',
      fromMe: false,
      media: null,
    };
    await getMessages(t.ctx).ingest(
      {
        ...base,
        id: 'card',
        type: 'contact',
        body: CARD,
        quotedId: null,
        timestamp: Date.now() - 2000,
      },
      'live',
    );
    const card = getMessages(t.ctx)
      .list(GROUP, { limit: 10 })
      .messages.find((m) => m.id === 'card');
    expect(card).toMatchObject({ type: 'contact', body: CARD });
    expect(
      getChats(t.ctx)
        .list({ assigned: 'any', limit: 10 }, 1)
        .chats.find((c) => c.jid === GROUP)?.lastMessagePreview,
    ).toBe('[Contact] Khairi IT');
    await getMessages(t.ctx).ingest(
      {
        ...base,
        id: 'reply',
        type: 'text',
        body: 'Call him',
        quotedId: 'card',
        timestamp: Date.now(),
      },
      'live',
    );
    const reply = getMessages(t.ctx)
      .list(GROUP, { limit: 10 })
      .messages.find((m) => m.id === 'reply');
    expect(reply?.quotedId).toBe('card');
  });

  it('previews several contacts by name and an empty card by its label', () => {
    expect(previewOf({ type: 'contact', body: 'Khairi IT\n+60123\n\nAina\n+60199' })).toBe(
      '[Contact] Khairi IT, Aina',
    );
    expect(previewOf({ type: 'contact', body: '' })).toBe('[Contact]');
  });

  it('migration 048 keeps every message row, column and index', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    migrate(db, 47);
    const columns = () =>
      (db.prepare('PRAGMA table_info(messages)').all() as { name: string }[]).map((c) => c.name);
    const indexes = () =>
      (
        db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='messages' AND sql IS NOT NULL ORDER BY name",
          )
          .all() as { name: string }[]
      ).map((r) => r.name);
    const before = { columns: columns(), indexes: indexes() };
    db.prepare(
      "INSERT INTO messages (id, chat_jid, type, body, timestamp, created_at, voice_note, forwarding_score, client_id) VALUES ('m1', 'c@s.whatsapp.net', 'text', 'hi', 1, 1, 0, 2, 'cid')",
    ).run();
    expect(() =>
      db
        .prepare(
          "INSERT INTO messages (id, chat_jid, type, timestamp, created_at) VALUES ('m2', 'c', 'contact', 1, 1)",
        )
        .run(),
    ).toThrow();
    migrate(db);
    expect(columns()).toEqual(before.columns);
    expect(indexes()).toEqual(before.indexes);
    expect(
      db.prepare("SELECT body, forwarding_score, client_id FROM messages WHERE id='m1'").get(),
    ).toEqual({ body: 'hi', forwarding_score: 2, client_id: 'cid' });
    db.prepare(
      "INSERT INTO messages (id, chat_jid, type, body, timestamp, created_at) VALUES ('m2', 'c', 'contact', 'A', 1, 1)",
    ).run();
    expect(() =>
      db
        .prepare(
          "INSERT INTO messages (id, chat_jid, type, timestamp, created_at) VALUES ('m3', 'c', 'no_such_type', 1, 1)",
        )
        .run(),
    ).toThrow();
    db.close();
  });
});
