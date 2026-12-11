// pickListenWork: which waiting messages of a listening group become the next turn
// (docs/ai-group-listen.md). Pure: no database, no timers.
import { describe, expect, it } from 'vitest';
import {
  LISTEN_CHUNK_MAX,
  LISTEN_LATE_MS,
  LISTEN_MAX_AGE_MS,
  LISTEN_MAX_WAIT_MS,
  LISTEN_QUIET_MS,
  pickListenWork,
  type ListenRow,
} from '../src/ai/group-listen.js';

const T = 1_800_000_000_000;
let n = 0;
const row = (o: Partial<ListenRow> & { senderKey?: string; at?: number } = {}): ListenRow => {
  const at = o.at ?? T;
  return {
    messageId: o.messageId ?? `m-${String(++n).padStart(3, '0')}`,
    senderKey: o.senderKey ?? 'farah',
    timestamp: o.timestamp ?? at,
    receivedAt: o.receivedAt ?? at,
    attempts: o.attempts ?? 0,
    retryAt: o.retryAt ?? 0,
    image: o.image ?? false,
  };
};

describe('pickListenWork', () => {
  it('nothing waiting is empty', () => {
    expect(pickListenWork([], T, 3)).toEqual({ kind: 'empty' });
  });

  it('waits for the sender to be quiet, then takes only that sender', () => {
    const rows = [
      row({ senderKey: 'farah', at: T }),
      row({ senderKey: 'arjun', at: T + 1000 }),
      row({ senderKey: 'farah', at: T + 2000 }),
    ];
    expect(pickListenWork(rows, T + 5000, 3)).toEqual({
      kind: 'wait',
      at: T + 1000 + LISTEN_QUIET_MS,
    });
    const pick = pickListenWork(rows, T + 2000 + LISTEN_QUIET_MS, 3);
    expect(pick).toEqual({
      kind: 'chunk',
      senderKey: 'farah',
      ids: [rows[0]!.messageId, rows[2]!.messageId],
      attempts: 0,
      late: false,
    });
  });

  it('a sender still waiting does not hold back another who is quiet', () => {
    const rows = [row({ senderKey: 'farah', at: T }), row({ senderKey: 'arjun', at: T + 100 })];
    // farah keeps posting, so she is not quiet; arjun is
    rows.push(row({ senderKey: 'farah', at: T + 9000 }));
    const pick = pickListenWork(rows, T + 9000, 3);
    expect(pick).toMatchObject({ kind: 'chunk', senderKey: 'arjun', ids: [rows[1]!.messageId] });
  });

  it('a sender who keeps posting gets a turn at the latest after the maximum wait', () => {
    const rows = [0, 7, 14, 21, 28].map((s) => row({ at: T + s * 1000 }));
    expect(pickListenWork(rows, T + 28_500, 3)).toEqual({
      kind: 'wait',
      at: T + LISTEN_MAX_WAIT_MS,
    });
    expect(pickListenWork(rows, T + LISTEN_MAX_WAIT_MS, 3)).toMatchObject({
      kind: 'chunk',
      ids: rows.map((r) => r.messageId),
    });
  });

  it('cuts a chunk at the photo limit so every photo gets its own turn later', () => {
    const rows = [
      row({ image: true }),
      row({ image: true }),
      row({ image: false }),
      row({ image: true }),
      row({ image: true }),
    ];
    const pick = pickListenWork(rows, T + LISTEN_QUIET_MS, 3);
    expect(pick).toMatchObject({ kind: 'chunk', ids: rows.slice(0, 4).map((r) => r.messageId) });
    // a limit below one photo still takes one photo per turn
    expect(pickListenWork(rows, T + LISTEN_QUIET_MS, 0)).toMatchObject({
      ids: [rows[0]!.messageId],
    });
  });

  it('cuts a chunk at the message limit', () => {
    const rows = Array.from({ length: LISTEN_CHUNK_MAX + 5 }, () => row());
    const pick = pickListenWork(rows, T + LISTEN_QUIET_MS, 3);
    expect(pick).toMatchObject({ kind: 'chunk' });
    expect((pick as { ids: string[] }).ids).toHaveLength(LISTEN_CHUNK_MAX);
  });

  it('a retry is due at its time, needs no quiet window and carries its attempts', () => {
    const rows = [row({ attempts: 1, retryAt: T + 60_000 })];
    expect(pickListenWork(rows, T + 1000, 3)).toEqual({ kind: 'wait', at: T + 60_000 });
    expect(pickListenWork(rows, T + 60_000, 3)).toMatchObject({ kind: 'chunk', attempts: 1 });
  });

  it('marks a chunk late after an hour and hands over messages older than a day', () => {
    const late = [row({ timestamp: T - LISTEN_LATE_MS - 1, receivedAt: T - 60_000 })];
    expect(pickListenWork(late, T, 3)).toMatchObject({ kind: 'chunk', late: true });
    const old = row({ timestamp: T - LISTEN_MAX_AGE_MS - 1 });
    const fresh = row({ at: T });
    expect(pickListenWork([old, fresh], T + LISTEN_QUIET_MS, 3)).toEqual({
      kind: 'expired',
      ids: [old.messageId],
    });
    // a paused hand-over waits for its time like any other retry
    const waiting = { ...old, retryAt: T + 60_000 };
    expect(pickListenWork([waiting], T, 3)).toEqual({ kind: 'wait', at: T + 60_000 });
  });
});
