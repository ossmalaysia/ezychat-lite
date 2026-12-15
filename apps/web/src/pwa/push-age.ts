/**
 * The oldest notification the service worker still shows. The server asks push services to keep an
 * alert for only 2 minutes (`PUSH_TTL_SECONDS`); this check catches a push that arrives later anyway.
 * It allows a few minutes more, because the clocks of the computer running EzyChat and of this device
 * can differ.
 */
export const PUSH_MAX_AGE_MS = 10 * 60_000;

/** True for a push sent more than `PUSH_MAX_AGE_MS` ago. A push without a valid time is shown. */
export function isStalePush(sentAt: unknown, now: number): boolean {
  return typeof sentAt === 'number' && Number.isFinite(sentAt) && now - sentAt > PUSH_MAX_AGE_MS;
}
