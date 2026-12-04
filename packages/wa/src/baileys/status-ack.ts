import type { BinaryNode } from 'baileys';
import type { Logger } from 'pino';

/** Baileys' websocket event for a top-level `<status>` stanza (a contact's Status update). */
export const STATUS_STANZA_EVENT = 'CB:status';

/** The part of a Baileys socket this needs (tests pass a small fake). */
export interface StatusAckSocket {
  ws?: { on(event: string, listener: (node: BinaryNode) => void): unknown };
  sendMessageAck(node: BinaryNode): Promise<void>;
}

/**
 * Acks every top-level `<status>` stanza WhatsApp sends. Baileys 7.0.0-rc14 has no handler for them,
 * so they are never acked: WhatsApp then holds back newer incoming messages for that number and ends
 * the stream about 50 minutes later with `<stream:error><ack class="status" …/>` (Baileys: 500), every
 * 50 minutes for the same Status (production logs 2026-12-02..04: 126 of 228 drops). Upstream
 * WhiskeySockets/Baileys#2858 (fix not merged as of 2026-12-04); remove this when Baileys acks them.
 *
 * Only the ack is sent (`class="status"`, the stanza's own id, `to` and `type`): nothing is read,
 * stored or shown, and no receipt goes out. Logs counts only, never ids or senders.
 */
export function ackStatusStanzas(sock: StatusAckSocket, log: Logger, alive: () => boolean): void {
  if (!sock.ws) return;
  let acked = 0;
  sock.ws.on(STATUS_STANZA_EVENT, (node) => {
    if (!alive()) return;
    sock
      .sendMessageAck(node)
      .then(() => {
        acked++;
        // One line per connection proves the fix runs in production without logging every Status.
        if (acked === 1) log.info({ type: node.attrs?.type }, 'wa status stanza acked');
      })
      .catch((err: unknown) => log.warn({ err }, 'wa status stanza ack failed'));
  });
}
