/**
 * The Google Contacts sync's rules as pure functions (docs/google-contacts.md):
 * - match by phone number only (digits, E.164), never by name; a number two Google contacts share is
 *   ambiguous and left alone;
 * - Google → EzyChat fills only empty Customer details, and updates a value only while it is still the
 *   one Google gave (nobody changed it since);
 * - EzyChat → Google fills only empty Google fields; it never overwrites or deletes.
 */
import {
  GOOGLE_CONTACT_FIELDS,
  normalizeLocalPhone,
  type GoogleContactField,
} from '@ezychat/shared';
import type { ContactValues, Person } from './people.js';

export type Filled = Partial<Record<GoogleContactField, string>>;
export type Profile = Record<GoogleContactField, string | null>;

const empty = (value: string | null | undefined) => !value || !value.trim();

/** A Google phone number as digits: Google's canonical form, else the typed number read locally. */
export function phoneDigits(
  phone: { canonical: string | null; value: string },
  defaultCountry: string,
): string | null {
  if (phone.canonical && /^[1-9]\d{7,14}$/.test(phone.canonical)) return phone.canonical;
  return normalizeLocalPhone(phone.value, defaultCountry);
}

/** Every number of the contact as digits, without duplicates. */
export function personDigits(person: Pick<Person, 'phones'>, defaultCountry: string): string[] {
  return [...new Set(person.phones.flatMap((p) => phoneDigits(p, defaultCountry) ?? []))];
}

/**
 * Number → the one Google contact that has it. Numbers more than one contact has go to `ambiguous`
 * and are never matched.
 */
export function phoneIndex(contacts: Array<{ resourceName: string; digits: string[] }>): {
  byPhone: Map<string, string>;
  ambiguous: Set<string>;
} {
  const owners = new Map<string, Set<string>>();
  for (const c of contacts)
    for (const d of c.digits) owners.set(d, (owners.get(d) ?? new Set()).add(c.resourceName));
  const byPhone = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const [digits, set] of owners)
    if (set.size === 1) byPhone.set(digits, [...set][0]!);
    else ambiguous.add(digits);
  return { byPhone, ambiguous };
}

/** In `filled`: a value Google gave that a teammate cleared on purpose. Google never fills it again. */
export const CLEARED = '';

/**
 * What Google may write into one customer's details. A field is set when it is empty in EzyChat, or
 * when EzyChat still holds the value Google gave last time and Google changed it. A value a teammate
 * changed is theirs from then on (it leaves `filled`); one a teammate cleared stays empty (`CLEARED`).
 */
export function planFill(
  profile: Profile,
  filled: Filled,
  google: ContactValues,
): { set: Partial<Profile>; filled: Filled } {
  const set: Partial<Profile> = {};
  const next: Filled = { ...filled };
  for (const field of GOOGLE_CONTACT_FIELDS) {
    const current = profile[field]?.trim() || null;
    const given = filled[field];
    if (given === CLEARED) {
      // Cleared by a teammate: stays empty; a value they type later is theirs.
      if (current !== null) delete next[field];
      continue;
    }
    if (given !== undefined && current !== given) {
      if (current === null) {
        next[field] = CLEARED;
        continue;
      }
      delete next[field];
    }
    const value = google[field]?.trim() || null;
    if (!value) continue;
    if (current === null || (given !== undefined && current === given && value !== current)) {
      set[field] = value;
      next[field] = value;
    }
  }
  return { set, filled: next };
}

/** The Google fields EzyChat may fill on an existing contact: empty there, set here. */
export function planPush(profile: Profile, google: ContactValues): Partial<ContactValues> {
  const out: Partial<ContactValues> = {};
  for (const field of GOOGLE_CONTACT_FIELDS)
    if (empty(google[field]) && !empty(profile[field])) out[field] = profile[field]!.trim();
  return out;
}

/**
 * The details of a new Google contact: the customer's details, the WhatsApp name when the team gave
 * no name. Empty fields are left out.
 */
export function newContact(profile: Profile, whatsappName: string | null): Partial<ContactValues> {
  const out: Partial<ContactValues> = {};
  for (const field of GOOGLE_CONTACT_FIELDS)
    if (!empty(profile[field])) out[field] = profile[field]!.trim();
  if (!out.name && !empty(whatsappName)) out.name = whatsappName!.trim();
  return out;
}

/**
 * Values Google filled that are still unchanged: the disconnect clears exactly these (the rest is the
 * team's own).
 */
export function untouchedFilled(profile: Profile, filled: Filled): GoogleContactField[] {
  return GOOGLE_CONTACT_FIELDS.filter(
    (f) => !!filled[f] && (profile[f]?.trim() || null) === filled[f],
  );
}
