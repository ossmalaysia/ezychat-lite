import type { Message, MessagePoll } from '@ezychat/shared';
import { normalizeContactJid, pollOptionHash, type WaPoll, type WaPollVote } from '@ezychat/wa';
import type { AppContext } from '../context.js';
import type { DB } from '../db/index.js';
import { getAliases, type AliasStore } from '../chats/aliases.js';
import { OWN_REACTOR, createPeopleNamer } from './reactions.js';

export interface PollRow {
  message_id: string;
  /** JSON [{name, hash}] */
  options: string;
  /** answers one person may choose; 0 = any number */
  selectable: number;
  ref: string | null;
}

export interface PollVoteRow {
  /** stored message key of the poll (it may not be stored yet) */
  message_id: string;
  /** OWN_REACTOR or the voter's canonical JID (alias store) */
  voter: string;
  chat_wa_jid: string;
  /** JSON hashes of the chosen answers; [] = taken back (kept, so an older vote never returns) */
  hashes: string;
  sender_jid: string | null;
  sender_name: string | null;
  from_me: number;
  voted_at: number;
}

const placeholders = 'SELECT value FROM json_each(?)';

/** A message that got its WhatsApp id keeps its poll; votes that came first under that id stay. */
export function renamePollRows(db: DB, from: string, to: string): void {
  db.prepare('UPDATE OR REPLACE message_polls SET message_id = ? WHERE message_id = ?').run(
    to,
    from,
  );
}

/** A message removed from the database takes its poll with it; votes wait for the poll's own row. */
export function dropPollRows(db: DB, messageId: string): void {
  db.prepare('DELETE FROM message_polls WHERE message_id = ?').run(messageId);
}

/** SQL of tables message_polls and message_poll_votes (migration 053). */
export class PollRepo {
  constructor(private readonly db: DB) {}

  get(messageId: string): PollRow | null {
    return (
      (this.db.prepare('SELECT * FROM message_polls WHERE message_id = ?').get(messageId) as
        PollRow | undefined) ?? null
    );
  }

  save(messageId: string, poll: WaPoll): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO message_polls (message_id, options, selectable, ref) VALUES (?, ?, ?, ?)',
      )
      .run(messageId, JSON.stringify(poll.options), poll.selectable, poll.ref ?? null);
  }

  /** A poll the team sends: its answers, before WhatsApp gives it an id and a ref. */
  saveOutgoing(messageId: string, options: readonly string[], multiple: boolean): void {
    this.save(messageId, {
      options: options.map((name) => ({ name, hash: pollOptionHash(name) })),
      selectable: multiple ? 0 : 1,
    });
  }

  setRef(messageId: string, ref: string): void {
    this.db.prepare('UPDATE message_polls SET ref = ? WHERE message_id = ?').run(ref, messageId);
  }

  /**
   * Stores one person's choice unless a newer one is already stored, so a replayed or older history
   * vote never undoes a later change. True when something changed.
   */
  vote(row: PollVoteRow): boolean {
    const before = this.db
      .prepare('SELECT * FROM message_poll_votes WHERE message_id = ? AND voter = ?')
      .get(row.message_id, row.voter) as PollVoteRow | undefined;
    if (before && before.voted_at > row.voted_at) return false;
    // The time moves on also for the same answers: a late vote from in between must not win.
    this.db
      .prepare(
        `INSERT INTO message_poll_votes
           (message_id, voter, chat_wa_jid, hashes, sender_jid, sender_name, from_me, voted_at)
         VALUES (@message_id, @voter, @chat_wa_jid, @hashes, @sender_jid, @sender_name, @from_me, @voted_at)
         ON CONFLICT (message_id, voter) DO UPDATE SET chat_wa_jid = excluded.chat_wa_jid,
           hashes = excluded.hashes, sender_jid = excluded.sender_jid,
           sender_name = COALESCE(excluded.sender_name, message_poll_votes.sender_name),
           voted_at = excluded.voted_at`,
      )
      .run(row);
    return before?.hashes !== row.hashes || before.chat_wa_jid !== row.chat_wa_jid;
  }

  polls(ids: string[]): PollRow[] {
    return this.db
      .prepare(`SELECT * FROM message_polls WHERE message_id IN (${placeholders})`)
      .all(JSON.stringify(ids)) as PollRow[];
  }

  /** The stored choices, oldest first; [] = taken back. */
  votes(ids: string[]): PollVoteRow[] {
    return this.db
      .prepare(
        `SELECT * FROM message_poll_votes WHERE message_id IN (${placeholders})
         ORDER BY voted_at, voter`,
      )
      .all(JSON.stringify(ids)) as PollVoteRow[];
  }
}

/**
 * One choice per person: the newest. Someone who voted under a phone number and later under their WhatsApp ID has
 * two rows once the app learns that both are the same person. `rows` are oldest first; votes taken back go.
 */
function currentVotes(rows: readonly PollVoteRow[], aliases: Pick<AliasStore, 'resolve'>) {
  const newest = new Map<string, PollVoteRow>();
  for (const row of rows) {
    const person = row.voter === OWN_REACTOR ? row.voter : aliases.resolve(row.voter);
    newest.delete(person);
    newest.set(person, row);
  }
  return [...newest.values()].filter((row) => row.hashes !== '[]');
}

/** The row a WhatsApp vote becomes; null when it names no voter. */
export function pollVoteRow(
  v: WaPollVote,
  messageId: string,
  aliases: Pick<AliasStore, 'resolve'>,
): PollVoteRow | null {
  const sender = v.fromMe ? null : normalizeContactJid(v.senderJid);
  if (!v.fromMe && !sender) return null;
  const voter = sender ? aliases.resolve(sender) : null;
  return {
    message_id: messageId,
    voter: voter ?? OWN_REACTOR,
    chat_wa_jid: v.chatJid,
    hashes: JSON.stringify([...new Set(v.hashes)]),
    sender_jid: voter,
    sender_name: v.fromMe ? null : v.senderName?.trim() || null,
    from_me: v.fromMe ? 1 : 0,
    voted_at: v.timestamp,
  };
}

/** Attaches polls with their votes to presented messages (batched, as reactions). */
export function createPollPresenter(ctx: AppContext) {
  const repo = new PollRepo(ctx.db);
  const people = createPeopleNamer(ctx);

  const load = (messages: Array<{ id: string; chatJid: string }>): Map<string, MessagePoll> => {
    const out = new Map<string, MessagePoll>();
    if (!messages.length) return out;
    const ids = messages.map((m) => m.id);
    const votes = new Map<string, PollVoteRow[]>();
    for (const row of repo.votes(ids))
      votes.set(row.message_id, [...(votes.get(row.message_id) ?? []), row]);
    const chatOf = new Map(messages.map((m) => [m.id, m.chatJid]));
    const polls = repo.polls(ids);
    const named = people(
      polls.map((p) => ({
        rows: currentVotes(votes.get(p.message_id) ?? [], getAliases(ctx)),
        chatKey: chatOf.get(p.message_id)!,
      })),
    );
    polls.forEach((p, i) => {
      const choices = named[i]!.map(({ row, name }) => ({
        hashes: JSON.parse(row.hashes) as string[],
        voter: { jid: row.sender_jid, name, fromMe: row.from_me === 1 },
      }));
      const options = (JSON.parse(p.options) as WaPoll['options']).map((o) => ({
        name: o.name,
        voters: choices.filter((c) => c.hashes.includes(o.hash)).map((c) => c.voter),
      }));
      out.set(p.message_id, { multiple: p.selectable !== 1, voters: choices.length, options });
    });
    return out;
  };

  return {
    repo,
    forMessage: (id: string, chatJid: string): MessagePoll | null =>
      load([{ id, chatJid }]).get(id) ?? null,
    /** Poll messages with their poll; every other message untouched (a deleted poll has none). */
    attach(messages: Message[]): Message[] {
      const polls = load(messages.filter((m) => m.type === 'poll' && m.deletedAt == null));
      if (!polls.size) return messages;
      return messages.map((m) => (polls.has(m.id) ? { ...m, poll: polls.get(m.id)! } : m));
    },
  };
}
