import type { DB } from '../db/index.js';

/**
 * "Reads every message" groups drop no message (docs/ai-group-listen.md). Every live member message of
 * a listening group is saved in `ai_group_listen_queue` (this file is its only SQL) and leaves it only
 * when one agent turn handled it: an answer, `no_reply`, or one visible hand-over. One turn answers
 * one sender's messages (so a group write acts for that member and may use their photos), oldest
 * sender first; a restart, a failed turn or a pause keeps the messages waiting.
 */

/** A turn starts once a sender has been quiet this long (a claim = caption + photos + PDF)… */
export const LISTEN_QUIET_MS = 8_000;
/** …or at the latest this long after their oldest waiting message, even while they keep posting. */
export const LISTEN_MAX_WAIT_MS = 30_000;
/** At most this many of one sender's messages in one turn; the rest go in the next turn. */
export const LISTEN_CHUNK_MAX = 30;
/** A turn about messages older than this says it comes late (`late` in the Current situation). */
export const LISTEN_LATE_MS = 60 * 60_000;
/** Messages older than this are not answered any more: one hand-over line gives their count. */
export const LISTEN_MAX_AGE_MS = 24 * 60 * 60_000;
/** Waits after a failed turn (AI or tool failure); after the last one the messages are handed over. */
export const LISTEN_RETRY_MS = [60_000, 5 * 60_000] as const;
/** A failed turn is tried this many times in all, then handed over. */
export const LISTEN_MAX_ATTEMPTS = LISTEN_RETRY_MS.length + 1;
/** A paused group (AI connection not ready, access closed) looks again after this long. */
export const LISTEN_PAUSE_MS = 60_000;

export interface ListenRow {
  messageId: string;
  senderKey: string;
  timestamp: number;
  receivedAt: number;
  attempts: number;
  retryAt: number;
  /** The stored message is a photo (counts against the photo limit of one turn). */
  image: boolean;
}

export type ListenPick =
  | { kind: 'empty' }
  /** Nothing is due yet: look again at `at`. */
  | { kind: 'wait'; at: number }
  /** Older than `LISTEN_MAX_AGE_MS`: handed over together, never answered. */
  | { kind: 'expired'; ids: string[] }
  | {
      kind: 'chunk';
      senderKey: string;
      ids: string[];
      /** The most failed tries of any message in the chunk. */
      attempts: number;
      late: boolean;
    };

/**
 * The next piece of work of one group, from its waiting messages (oldest first). Pure: the caller
 * reads the rows and acts on the result. A sender is due once quiet for `LISTEN_QUIET_MS`, at the
 * latest `LISTEN_MAX_WAIT_MS` after their oldest message, or at once when retrying; senders take
 * turns by their oldest waiting message. A chunk holds at most `LISTEN_CHUNK_MAX` messages and
 * `maxImages` photos (always at least one message), so no photo is left out of a turn.
 */
export function pickListenWork(
  rows: readonly ListenRow[],
  now: number,
  maxImages: number,
): ListenPick {
  if (!rows.length) return { kind: 'empty' };
  const eligible = rows.filter((row) => row.retryAt <= now);
  const expired = eligible.filter((row) => now - row.timestamp > LISTEN_MAX_AGE_MS);
  if (expired.length) return { kind: 'expired', ids: expired.map((row) => row.messageId) };
  let wakeAt = Math.min(...rows.filter((row) => row.retryAt > now).map((row) => row.retryAt));
  const senders = [...new Set(eligible.map((row) => row.senderKey))];
  for (const sender of senders) {
    const own = eligible.filter((row) => row.senderKey === sender);
    const first = own[0]!;
    const retrying = own.some((row) => row.attempts > 0);
    const dueAt = Math.min(
      Math.max(...own.map((row) => row.receivedAt)) + LISTEN_QUIET_MS,
      first.receivedAt + LISTEN_MAX_WAIT_MS,
    );
    if (!retrying && dueAt > now) {
      wakeAt = Math.min(wakeAt, dueAt);
      continue;
    }
    const ids: string[] = [];
    let images = 0;
    let attempts = 0;
    for (const row of own) {
      if (ids.length >= LISTEN_CHUNK_MAX) break;
      if (row.image && images >= Math.max(1, maxImages) && ids.length) break;
      if (row.image) images++;
      ids.push(row.messageId);
      attempts = Math.max(attempts, row.attempts);
    }
    return {
      kind: 'chunk',
      senderKey: sender,
      ids,
      attempts,
      late: now - first.timestamp > LISTEN_LATE_MS,
    };
  }
  return Number.isFinite(wakeAt) ? { kind: 'wait', at: wakeAt } : { kind: 'empty' };
}

/** Saves one live member message of a listening group (a repeat of the same id changes nothing). */
export function enqueueListen(
  db: DB,
  row: {
    messageId: string;
    chatJid: string;
    senderKey: string;
    timestamp: number;
    receivedAt: number;
  },
): void {
  db.prepare(
    `INSERT OR IGNORE INTO ai_group_listen_queue
       (message_id, chat_jid, sender_key, timestamp, received_at) VALUES (?, ?, ?, ?, ?)`,
  ).run(row.messageId, row.chatJid, row.senderKey, row.timestamp, row.receivedAt);
}

/** The waiting messages of one group, oldest first (a removed message no longer waits). */
export function listenRows(db: DB, jid: string): ListenRow[] {
  const rows = db
    .prepare(
      `SELECT q.message_id AS messageId, q.sender_key AS senderKey, q.timestamp, q.received_at AS receivedAt,
              q.attempts, q.retry_at AS retryAt, coalesce(m.type, '') = 'image' AS image
         FROM ai_group_listen_queue q LEFT JOIN messages m ON m.id = q.message_id
        WHERE q.chat_jid = ? ORDER BY q.timestamp, q.message_id`,
    )
    .all(jid) as Array<Omit<ListenRow, 'image'> & { image: number }>;
  return rows.map((row) => ({ ...row, image: row.image === 1 }));
}

/** Groups with waiting messages (start-up and the catch-up sweep). */
export function listenGroups(db: DB): string[] {
  return (
    db.prepare('SELECT DISTINCT chat_jid AS jid FROM ai_group_listen_queue').all() as Array<{
      jid: string;
    }>
  ).map((row) => row.jid);
}

/** Handled: these messages leave the queue. */
export function removeListen(db: DB, ids: readonly string[]): void {
  const del = db.prepare('DELETE FROM ai_group_listen_queue WHERE message_id = ?');
  db.transaction(() => {
    for (const id of ids) del.run(id);
  })();
}

/** A failed turn (`attempts` = tries so far) or a pause (attempts kept): try again at `retryAt`. */
export function retryListen(
  db: DB,
  ids: readonly string[],
  retryAt: number,
  attempts?: number,
): void {
  const set = db.prepare(
    'UPDATE ai_group_listen_queue SET retry_at = ?, attempts = coalesce(?, attempts) WHERE message_id = ?',
  );
  db.transaction(() => {
    for (const id of ids) set.run(retryAt, attempts ?? null, id);
  })();
}

/** Listening off, another agent or the AI off for the group: its waiting messages go. Returns how many. */
export function clearListen(db: DB, jid: string): number {
  return db.prepare('DELETE FROM ai_group_listen_queue WHERE chat_jid = ?').run(jid).changes;
}
