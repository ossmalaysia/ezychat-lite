import { normalizeLid } from '../../chats/aliases.js';
import type { AppContext } from '../../context.js';
import type { AgentToolsSender } from './extension-tools.js';

const phoneDigits = (jid: string) => /^(\d+)(?::\d+)?@s\.whatsapp\.net$/.exec(jid)?.[1];

/** Uses the direct chat's WhatsApp address (`chats.wa_jid`), without the inbox suffix. */
export function agentToolsSender(
  ctx: Pick<AppContext, 'db' | 'extensions'>,
  waJid: string,
): AgentToolsSender | null {
  if (!ctx.extensions.some((ext) => ext.agentTools)) return null;
  // The Business API adapter also stores the customer's wa_id as a phone JID.
  const phone = phoneDigits(waJid);
  if (phone) return { phone: `+${phone}` };
  const lid = normalizeLid(waJid);
  if (!lid) return null;

  // AliasStore writes normalized PN keys. One canonical-JID index lookup detects ambiguity.
  const aliases = ctx.db
    .prepare(
      `SELECT alias_jid FROM jid_aliases
       WHERE canonical_jid = ? AND source IN ('message', 'lid-mapping', 'keystore')
         AND repointed_from IS NULL
       LIMIT 2`,
    )
    .all(lid) as { alias_jid: string }[];
  const aliasPhone = aliases.length === 1 ? phoneDigits(aliases[0]!.alias_jid) : undefined;
  return aliasPhone ? { lid, phone: `+${aliasPhone}` } : { lid };
}
