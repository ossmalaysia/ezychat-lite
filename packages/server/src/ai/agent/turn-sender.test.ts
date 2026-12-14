import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AliasSource } from '../../chats/aliases.js';
import { openDb, type DB } from '../../db/index.js';
import { agentToolsSender } from './turn-sender.js';

const lid = '123456789@lid';
const pn = '60123456789@s.whatsapp.net';
const otherPn = '60198765432@s.whatsapp.net';
const extensions = [{ name: 'probe', agentTools: async () => null }];
let db: DB;

beforeEach(() => {
  db = openDb(':memory:');
});
afterEach(() => db.close());

function alias(jid: string, source: AliasSource, repointedFrom: string | null = null) {
  db.prepare(
    `INSERT INTO jid_aliases (alias_jid, canonical_jid, source, learned_at, repointed_from)
     VALUES (?, ?, ?, 1, ?)`,
  ).run(jid, lid, source, repointedFrom);
}

it('gives only the LID when there is no alias', () => {
  expect(agentToolsSender({ db, extensions }, lid)).toEqual({ lid });
});

it.each(['message', 'lid-mapping', 'keystore'] as const)(
  'gives a phone from a single %s alias in one indexed lookup',
  (source) => {
    alias(pn, source);
    alias(otherPn, 'contacts');
    const prepare = vi.spyOn(db, 'prepare');
    expect(agentToolsSender({ db, extensions }, lid)).toEqual({ lid, phone: '+60123456789' });
    expect(prepare).toHaveBeenCalledTimes(1);
    const [query] = prepare.mock.calls[0]!;
    prepare.mockRestore();
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${query}`).all(lid) as { detail: string }[];
    expect(plan.map((row) => row.detail).join('\n')).toContain('idx_jid_aliases_canonical');
  },
);

it.each(['contacts', 'history'] as const)(
  'ignores a %s alias and saved display numbers',
  (source) => {
    alias(pn, source);
    db.prepare(
      "INSERT INTO chats (jid, type, name, updated_at, phone) VALUES (?, 'dm', '', 1, ?)",
    ).run(lid, '60123456789');
    db.prepare('INSERT INTO contacts (jid, phone) VALUES (?, ?)').run(lid, '60123456789');
    expect(agentToolsSender({ db, extensions }, lid)).toEqual({ lid });
  },
);

it('ignores a re-pointed alias even with a trusted source', () => {
  alias(pn, 'message', '987654321@lid');
  expect(agentToolsSender({ db, extensions }, lid)).toEqual({ lid });
});

it('gives no phone when two aliases qualify', () => {
  alias(pn, 'message');
  alias(otherPn, 'keystore');
  expect(agentToolsSender({ db, extensions }, lid)).toEqual({ lid });
});

it('reads a phone JID without a lookup and rejects an unrecognized address', () => {
  const prepare = vi.spyOn(db, 'prepare');
  expect(agentToolsSender({ db, extensions }, pn)).toEqual({ phone: '+60123456789' });
  expect(agentToolsSender({ db, extensions }, 'customer@s.whatsapp.net')).toBeNull();
  expect(prepare).not.toHaveBeenCalled();
});

it('returns the same sender identity when WhatsApp includes a device suffix', () => {
  alias(pn, 'message');
  expect(agentToolsSender({ db, extensions }, '60123456789:4@s.whatsapp.net')).toEqual({
    phone: '+60123456789',
  });
  expect(agentToolsSender({ db, extensions }, '123456789:4@lid')).toEqual({
    lid,
    phone: '+60123456789',
  });
});

it('skips the lookup when no extensions provide tools', () => {
  const prepare = vi.spyOn(db, 'prepare');
  expect(agentToolsSender({ db, extensions: [] }, lid)).toBeNull();
  expect(prepare).not.toHaveBeenCalled();
});
