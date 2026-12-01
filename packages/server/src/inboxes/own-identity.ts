import type { AppContext } from '../context.js';

/** Setting with the linked number's own LID and WhatsApp name, kept while it is offline (mentions). */
export const ownIdentityKey = (inboxId: number) => `inbox_own_identity:${inboxId}`;

export interface OwnIdentity {
  lid: string | null;
  name: string | null;
}

/**
 * Saves the own LID and WhatsApp name of an open connection, so a tag of the number in a group still
 * names it after a log out or a restart (ported from Cloud `inbox_own_lids` / `inbox_own_names`).
 */
export function rememberOwnIdentity(
  ctx: AppContext,
  inboxId: number,
  me: { lid?: string | null; name?: string | null },
): void {
  const before = ctx.settings.get<OwnIdentity | null>(ownIdentityKey(inboxId), null);
  const next: OwnIdentity = {
    lid: me.lid ?? before?.lid ?? null,
    name: me.name?.trim() || before?.name || null,
  };
  if (before?.lid === next.lid && before?.name === next.name) return;
  ctx.settings.set(ownIdentityKey(inboxId), next);
}
