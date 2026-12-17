import type { Logger } from 'pino';

/** How many undecrypted message ids one inbox remembers, and for how long. */
export const UNDECRYPTED_MAX = 500;
export const UNDECRYPTED_TTL_MS = 24 * 60 * 60_000;

/**
 * Diagnostics: remembers the ids of messages WhatsApp delivered but this link could not decrypt,
 * and logs `wa dropped message arrived later` when the same id arrives in a readable form (the
 * sender's phone sent it again). Read together with `wa message dropped`, the two counts show how
 * many undecrypted messages are really lost. Ids and timings only, never text or numbers.
 */
export function undecryptedTracker(log: Logger, inboxId: number, now: () => number = Date.now) {
  const seen = new Map<string, { at: number; detail?: string }>();
  return {
    remember(id: string, detail?: string): void {
      seen.delete(id);
      seen.set(id, { at: now(), ...(detail ? { detail } : {}) });
      // Map keeps insertion order: the first key is the oldest.
      while (seen.size > UNDECRYPTED_MAX) seen.delete(seen.keys().next().value as string);
    },
    arrived(id: string, source: 'live' | 'history'): void {
      const entry = seen.get(id);
      if (!entry) return;
      seen.delete(id);
      const afterMs = now() - entry.at;
      if (afterMs > UNDECRYPTED_TTL_MS) return;
      log.info(
        { inboxId, id, detail: entry.detail, source, afterMs },
        'wa dropped message arrived later',
      );
    },
  };
}
