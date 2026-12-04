import { EventEmitter } from 'node:events';
import type { BinaryNode } from 'baileys';
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { STATUS_STANZA_EVENT, ackStatusStanzas, type StatusAckSocket } from './status-ack.js';

/** A top-level <status> stanza as WhatsApp sends it for a contact's Status update. */
const statusNode = (id: string, type = 'media'): BinaryNode => ({
  tag: 'status',
  attrs: { id, from: 'status@broadcast', participant: '60123456789@s.whatsapp.net', type },
  content: undefined,
});

function harness(sendMessageAck = vi.fn(async (_node: BinaryNode) => {})) {
  const ws = new EventEmitter();
  const sock: StatusAckSocket = { ws, sendMessageAck };
  const log = pino({ level: 'silent' });
  const info = vi.spyOn(log, 'info');
  const warn = vi.spyOn(log, 'warn');
  return { ws, sock, sendMessageAck, log, info, warn };
}

const flush = () => new Promise((r) => setImmediate(r));

describe('acks top-level <status> stanzas (Baileys never does; WhatsApp drops us every 50 min)', () => {
  it('acks each Status stanza with the stanza itself, and logs only the first one per connection', async () => {
    const { ws, sock, sendMessageAck, log, info } = harness();
    ackStatusStanzas(sock, log, () => true);
    ws.emit(STATUS_STANZA_EVENT, statusNode('S1'));
    ws.emit(STATUS_STANZA_EVENT, statusNode('S2', 'text'));
    await flush();
    expect(sendMessageAck.mock.calls.map(([n]) => n.attrs.id)).toEqual(['S1', 'S2']);
    // The ack Baileys builds from it is <ack class="status" id to type>: what WhatsApp waits for.
    expect(sendMessageAck.mock.calls[0]![0].tag).toBe('status');
    expect(info).toHaveBeenCalledOnce();
    expect(info).toHaveBeenCalledWith({ type: 'media' }, 'wa status stanza acked');
    // Never the id or the sender in a log line.
    expect(JSON.stringify(info.mock.calls)).not.toContain('S1');
    expect(JSON.stringify(info.mock.calls)).not.toContain('60123456789');
  });

  it('does nothing for a socket that is no longer the live one', async () => {
    const { ws, sock, sendMessageAck, log } = harness();
    ackStatusStanzas(sock, log, () => false);
    ws.emit(STATUS_STANZA_EVENT, statusNode('S1'));
    await flush();
    expect(sendMessageAck).not.toHaveBeenCalled();
  });

  it('logs a failed ack as a warning and keeps acking the next ones', async () => {
    const sendMessageAck = vi
      .fn(async (_node: BinaryNode) => {})
      .mockRejectedValueOnce(new Error('Connection Closed'));
    const { ws, sock, log, warn, info } = harness(sendMessageAck);
    ackStatusStanzas(sock, log, () => true);
    ws.emit(STATUS_STANZA_EVENT, statusNode('S1'));
    ws.emit(STATUS_STANZA_EVENT, statusNode('S2'));
    await flush();
    expect(warn).toHaveBeenCalledWith(
      { err: expect.any(Error) as Error },
      'wa status stanza ack failed',
    );
    expect(sendMessageAck).toHaveBeenCalledTimes(2);
    expect(info).toHaveBeenCalledOnce();
  });

  it('skips a socket without a websocket (test fakes)', () => {
    const sendMessageAck = vi.fn(async () => {});
    expect(() =>
      ackStatusStanzas({ sendMessageAck }, pino({ level: 'silent' }), () => true),
    ).not.toThrow();
  });
});
