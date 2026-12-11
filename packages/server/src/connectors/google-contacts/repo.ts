/**
 * The only SQL of the Google Contacts sync: the cache of Google contacts, the chat ↔ contact links,
 * and the direct chats it can match. Customer details are written through CustomerRepo.
 */
import { NEW_CHAT_FALLBACK_COUNTRY, countryCodeOf } from '@ezychat/shared';
import type { DB } from '../../db/index.js';
import type { Person } from './people.js';
import type { Filled } from './rules.js';

export interface CachedContact {
  resourceName: string;
  etag: string | null;
  name: string | null;
  company: string | null;
  email: string | null;
  address: string | null;
  digits: string[];
}

export interface Link {
  chatJid: string;
  resourceName: string;
  filled: Filled;
  createdByEzyChat: boolean;
  gone: boolean;
}

export interface DirectChat {
  jid: string;
  phone: string;
  inboxId: number;
  /** WhatsApp's name for the person (saved or push name), for a new Google contact. */
  whatsappName: string | null;
}

interface CacheRow {
  resource_name: string;
  etag: string | null;
  name: string | null;
  company: string | null;
  email: string | null;
  address: string | null;
  phones: string;
}
interface LinkRow {
  chat_jid: string;
  resource_name: string;
  filled: string;
  created_by_ezychat: number;
  gone: number;
}

const parse = <T>(text: string, fallback: T): T => {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
};
const toCached = (r: CacheRow): CachedContact => ({
  resourceName: r.resource_name,
  etag: r.etag,
  name: r.name,
  company: r.company,
  email: r.email,
  address: r.address,
  digits: parse<string[]>(r.phones, []),
});
const toLink = (r: LinkRow): Link => ({
  chatJid: r.chat_jid,
  resourceName: r.resource_name,
  filled: parse<Filled>(r.filled, {}),
  createdByEzyChat: r.created_by_ezychat === 1,
  gone: r.gone === 1,
});

export function saveContact(db: DB, person: Person, digits: string[], now: number): void {
  db.prepare(
    `INSERT INTO google_contacts (resource_name, etag, name, company, email, address, phones, updated_at)
     VALUES (@resourceName, @etag, @name, @company, @email, @address, @phones, @now)
     ON CONFLICT(resource_name) DO UPDATE SET etag = excluded.etag, name = excluded.name,
       company = excluded.company, email = excluded.email, address = excluded.address,
       phones = excluded.phones, updated_at = excluded.updated_at`,
  ).run({
    resourceName: person.resourceName,
    etag: person.etag,
    name: person.name,
    company: person.company,
    email: person.email,
    address: person.address,
    phones: JSON.stringify(digits),
    now,
  });
}

/** A contact deleted in Google: out of the cache; its links stay (marked gone) for the clean-up. */
export function forgetContact(db: DB, resourceName: string, now: number): void {
  db.prepare('DELETE FROM google_contacts WHERE resource_name = ?').run(resourceName);
  db.prepare(
    'UPDATE google_contact_links SET gone = 1, updated_at = ? WHERE resource_name = ?',
  ).run(now, resourceName);
}

export function cachedContacts(db: DB): CachedContact[] {
  return (db.prepare('SELECT * FROM google_contacts').all() as CacheRow[]).map(toCached);
}

export function cachedContact(db: DB, resourceName: string): CachedContact | null {
  const r = db
    .prepare('SELECT * FROM google_contacts WHERE resource_name = ?')
    .get(resourceName) as CacheRow | undefined;
  return r ? toCached(r) : null;
}

export function link(db: DB, chatJid: string): Link | null {
  const r = db.prepare('SELECT * FROM google_contact_links WHERE chat_jid = ?').get(chatJid) as
    LinkRow | undefined;
  return r ? toLink(r) : null;
}

export function links(db: DB): Link[] {
  return (db.prepare('SELECT * FROM google_contact_links').all() as LinkRow[]).map(toLink);
}

export function linkCount(db: DB): number {
  return (
    db.prepare('SELECT COUNT(*) AS n FROM google_contact_links WHERE gone = 0').get() as {
      n: number;
    }
  ).n;
}

export function saveLink(
  db: DB,
  input: { chatJid: string; resourceName: string; filled: Filled; createdByEzyChat?: boolean },
  now: number,
): void {
  db.prepare(
    `INSERT INTO google_contact_links (chat_jid, resource_name, filled, created_by_ezychat, gone, updated_at)
     VALUES (@chatJid, @resourceName, @filled, @created, 0, @now)
     ON CONFLICT(chat_jid) DO UPDATE SET resource_name = excluded.resource_name, filled = excluded.filled,
       created_by_ezychat = MAX(created_by_ezychat, excluded.created_by_ezychat), gone = 0,
       updated_at = excluded.updated_at`,
  ).run({
    chatJid: input.chatJid,
    resourceName: input.resourceName,
    filled: JSON.stringify(input.filled),
    created: input.createdByEzyChat ? 1 : 0,
    now,
  });
}

/**
 * Disconnect: every row read from Google or linked to it goes (Workspace AI Tools Addendum §2(d)).
 * Only a bare marker stays for a chat whose contact was deleted in Google (chat key, no Google id or
 * value), so a later sign-in never creates that contact again.
 */
export function forgetAll(db: DB): void {
  db.prepare('DELETE FROM google_contact_links WHERE gone = 0').run();
  db.prepare(
    "UPDATE google_contact_links SET resource_name = '', filled = '{}', created_by_ezychat = 0",
  ).run();
  db.prepare('DELETE FROM google_contacts').run();
}

/** Direct chats (not hidden) with a phone number, optionally only these chat keys. */
export function directChats(db: DB, jids?: readonly string[]): DirectChat[] {
  const only = jids ? 'AND c.jid IN (SELECT value FROM json_each(@jids))' : '';
  const rows = db
    .prepare(
      `SELECT c.jid, c.phone, c.inbox_id,
         COALESCE(NULLIF(TRIM(ct.saved_name), ''), NULLIF(TRIM(ct.push_name), '')) AS wa_name
       FROM chats c LEFT JOIN contacts ct ON ct.jid = c.wa_jid
       WHERE c.type = 'dm' AND c.phone IS NOT NULL AND c.phone <> '' AND c.hidden_at IS NULL ${only}`,
    )
    .all(jids ? { jids: JSON.stringify(jids) } : {}) as Array<{
    jid: string;
    phone: string;
    inbox_id: number | null;
    wa_name: string | null;
  }>;
  return rows.flatMap((r) => {
    const phone = r.phone.replace(/\D/g, '');
    return phone ? [{ jid: r.jid, phone, inboxId: r.inbox_id ?? 1, whatsappName: r.wa_name }] : [];
  });
}

/** The time of a chat's first stored message, or null. */
export function firstMessageAt(db: DB, chatJid: string): number | null {
  const r = db
    .prepare('SELECT MIN(timestamp) AS at FROM messages WHERE chat_jid = ?')
    .get(chatJid) as { at: number | null };
  return r.at;
}

/** The country a local Google number (leading 0) gets: the first inbox's own number's, else Malaysia. */
export function defaultCountry(db: DB): string {
  const row = db
    .prepare(
      "SELECT own_jid FROM inboxes WHERE own_jid IS NOT NULL AND own_jid <> '' ORDER BY id LIMIT 1",
    )
    .get() as { own_jid: string } | undefined;
  const digits = (row?.own_jid ?? '').split(/[:@]/)[0] ?? '';
  return (/^\d+$/.test(digits) && countryCodeOf(digits)) || NEW_CHAT_FALLBACK_COUNTRY;
}

/** A chat merged into another (same person under two keys): the link moves when `to` has none. */
export function mergeGoogleContactRows(db: DB, from: string, to: string): void {
  db.prepare('UPDATE OR IGNORE google_contact_links SET chat_jid = ? WHERE chat_jid = ?').run(
    to,
    from,
  );
  db.prepare('DELETE FROM google_contact_links WHERE chat_jid = ?').run(from);
}
