import type { WaStatus } from '@ezychat/shared';
import type { WaAdapter, WaPresence } from '@ezychat/wa';
import type { AppContext } from '../context.js';
import { PRIMARY_INBOX_ID, parseChatKey } from '../inboxes/keys.js';

/**
 * Customer typing in the inbox (owner decision 2026-12-14, "open chat only"; ported from EzyChat Cloud). Each signed-in
 * window says which chat it shows while visible (`viewing`). The direct chats open in any window are followed on their
 * inbox's WhatsApp connection (`WaAdapter.watchPresence`), which marks the number online: WhatsApp then sends no phone
 * notifications, the trade-off the owner accepted. When no chat of an inbox is open, the number goes offline after
 * `WATCH_OFFLINE_MS`, so a quick switch between chats keeps it online. Groups are never followed; an adapter without
 * `watchPresence` (e.g. the Business API) is skipped.
 */
export const WATCH_OFFLINE_MS = 30_000;
/** At most this many chats per number are followed (the newest windows' chats win). */
export const WATCH_MAX = 20;
const DIRECT_JID = /^\d{5,20}@(s\.whatsapp\.net|lid)$/;

export interface ContactTyping {
  /** A window shows this chat now (null: none, or the window is hidden). `owner` is its socket id. */
  view(owner: string, chatKey: string | null): void;
  close(): void;
}

export function createContactTyping(
  ctx: AppContext,
  emit: (chatKey: string, typing: boolean) => void,
  opts: { offlineMs?: number } = {},
): ContactTyping {
  const log = ctx.log.child({ mod: 'contact-typing' });
  const offlineMs = opts.offlineMs ?? WATCH_OFFLINE_MS;
  const viewing = new Map<string, string>();
  /** Per inbox: followed WhatsApp JID → chat key, as last given to the adapter. */
  const watched = new Map<number, Map<string, string>>();
  const offTimers = new Map<number, NodeJS.Timeout>();
  const listeners = new Map<number, { wa: WaAdapter; off: () => void }>();
  let closed = false;

  const adapterOf = (inboxId: number): WaAdapter | null => {
    if (inboxId === PRIMARY_INBOX_ID) return ctx.wa;
    try {
      return ctx.inboxes.connections.adapter(inboxId);
    } catch {
      return null;
    }
  };
  const apply = (inboxId: number, list: string[]) => {
    const wa = adapterOf(inboxId);
    if (!wa?.watchPresence || wa.status.state !== 'open') return;
    wa.watchPresence(list).catch((err: unknown) =>
      log.warn(
        { inboxId, code: (err as { code?: string })?.code ?? null },
        'watch presence failed',
      ),
    );
  };
  const listen = (inboxId: number, wa: WaAdapter) => {
    if (listeners.has(inboxId) || !wa.watchPresence) return;
    const onPresence = ({ chatJid, state }: WaPresence) => {
      const key = watched.get(inboxId)?.get(chatJid);
      if (key) emit(key, state === 'composing' || state === 'recording');
    };
    // A new WhatsApp socket follows nobody: follow the open chats again.
    const onStatus = (s: WaStatus) => {
      const list = watched.get(inboxId);
      if (s.state === 'open' && list?.size) apply(inboxId, [...list.keys()]);
    };
    wa.on('presence', onPresence);
    wa.on('status', onStatus);
    listeners.set(inboxId, {
      wa,
      off: () => {
        wa.off('presence', onPresence);
        wa.off('status', onStatus);
      },
    });
  };
  const unlisten = (inboxId: number) => {
    listeners.get(inboxId)?.off();
    listeners.delete(inboxId);
    watched.delete(inboxId);
    clearTimeout(offTimers.get(inboxId));
    offTimers.delete(inboxId);
  };
  listen(PRIMARY_INBOX_ID, ctx.wa);
  for (const [inboxId, wa] of ctx.inboxes.connections.entries()) listen(inboxId, wa);
  const onAdded = (inboxId: number, wa: WaAdapter) => listen(inboxId, wa);
  const onRemoved = (inboxId: number) => unlisten(inboxId);
  ctx.inboxes.connections.on('added', onAdded);
  ctx.inboxes.connections.on('removed', onRemoved);

  const isDirect = ctx.db.prepare<[string], { type: string }>(
    'SELECT type FROM chats WHERE jid = ?',
  );
  const sync = () => {
    if (closed) return;
    const want = new Map<number, Map<string, string>>();
    for (const key of [...new Set(viewing.values())].reverse()) {
      let parsed: { inboxId: number; waJid: string };
      try {
        parsed = parseChatKey(key);
      } catch {
        continue;
      }
      if (!DIRECT_JID.test(parsed.waJid) || isDirect.get(key)?.type !== 'dm') continue;
      const list = want.get(parsed.inboxId) ?? new Map<string, string>();
      if (list.size < WATCH_MAX) list.set(parsed.waJid, key);
      want.set(parsed.inboxId, list);
    }
    for (const inboxId of new Set([...want.keys(), ...watched.keys()])) {
      const next = want.get(inboxId) ?? new Map<string, string>();
      const before = watched.get(inboxId);
      const same =
        !!before &&
        before.size === next.size &&
        [...next].every(([jid, key]) => before.get(jid) === key);
      if (same && (next.size || offTimers.has(inboxId))) continue;
      if (next.size) {
        clearTimeout(offTimers.get(inboxId));
        offTimers.delete(inboxId);
        watched.set(inboxId, next);
        apply(inboxId, [...next.keys()]);
      } else if (!offTimers.has(inboxId)) {
        // Nobody forwards this inbox's typing now, but the number stays online for a short while.
        watched.set(inboxId, next);
        const timer = setTimeout(() => {
          offTimers.delete(inboxId);
          if (watched.get(inboxId)?.size) return;
          watched.delete(inboxId);
          apply(inboxId, []);
        }, offlineMs);
        timer.unref?.();
        offTimers.set(inboxId, timer);
      }
    }
  };

  return {
    view(owner, chatKey) {
      if ((viewing.get(owner) ?? null) === chatKey) return;
      if (chatKey) viewing.set(owner, chatKey);
      else viewing.delete(owner);
      sync();
    },
    close() {
      closed = true;
      ctx.inboxes.connections.off('added', onAdded);
      ctx.inboxes.connections.off('removed', onRemoved);
      for (const inboxId of [...listeners.keys()]) unlisten(inboxId);
    },
  };
}
