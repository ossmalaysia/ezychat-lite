/**
 * The few Google People API v1 calls the Google Contacts sync needs (list with a sync token, get,
 * create, update with an etag, one contact group). Base URLs and `fetch` are injectable, so tests and
 * `--fake-wa` never reach Google.
 *
 * Never log tokens, names, numbers, emails or addresses.
 */
import type { GoogleContactField } from '@ezychat/shared';
import {
  GOOGLE_ENDPOINTS,
  GoogleClient,
  GoogleError,
  type GoogleApp,
  type GoogleEndpoints,
} from '../google-calendar/google.js';

export const CONTACTS_SCOPE = 'https://www.googleapis.com/auth/contacts';
export const CONTACTS_SCOPES = ['openid', 'email', CONTACTS_SCOPE] as const;
export const CONTACTS_REQUIRED_SCOPES = [CONTACTS_SCOPE] as const;

export const PEOPLE_ENDPOINTS: GoogleEndpoints = {
  ...GOOGLE_ENDPOINTS,
  api: 'https://people.googleapis.com/v1',
};

const PERSON_FIELDS = 'names,phoneNumbers,emailAddresses,organizations,addresses,metadata';
/** Google's page size for a list (the 2 MB answer cap fits it with these fields). */
export const PAGE_SIZE = 500;
/** At most this many pages a run (25,000 contacts, Google's own limit per account). */
export const MAX_PAGES = 50;
const MAX_FIELD = 500;

export type ContactValues = Record<GoogleContactField, string | null>;

export interface Person extends ContactValues {
  resourceName: string;
  etag: string | null;
  /** Phone numbers as digits (E.164 without '+'), or the raw value when Google gave no canonical form. */
  phones: Array<{ canonical: string | null; value: string }>;
  deleted: boolean;
}

export interface ListPage {
  people: Person[];
  nextPageToken: string | null;
  nextSyncToken: string | null;
}

type Item = Record<string, unknown>;
const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
const items = (value: unknown): Item[] =>
  Array.isArray(value) ? (value.filter((v) => v && typeof v === 'object') as Item[]) : [];
/** The primary entry of a list, else the first. */
const primary = (value: unknown): Item | undefined => {
  const list = items(value);
  return (
    list.find((i) => (i.metadata as Item | undefined)?.primary === true) ?? list[0] ?? undefined
  );
};
const cut = (value: string | null) => (value ? value.slice(0, MAX_FIELD) : null);

export function toPerson(json: Item): Person | null {
  const resourceName = str(json.resourceName);
  if (!resourceName || !/^people\/[A-Za-z0-9_-]{1,200}$/.test(resourceName)) return null;
  const name = primary(json.names);
  const org = primary(json.organizations);
  const email = primary(json.emailAddresses);
  const address = primary(json.addresses);
  return {
    resourceName,
    etag: str(json.etag),
    name: cut(str(name?.displayName) ?? str(name?.unstructuredName)),
    company: cut(str(org?.name)),
    email: cut(str(email?.value)),
    address: cut(str(address?.formattedValue)),
    phones: items(json.phoneNumbers)
      .slice(0, 20)
      .flatMap((p) => {
        const value = str(p.value);
        const canonical = str(p.canonicalForm);
        const digits = canonical?.startsWith('+') ? canonical.slice(1).replace(/\D/g, '') : null;
        return value || digits ? [{ canonical: digits || null, value: value ?? '' }] : [];
      }),
    deleted: (json.metadata as Item | undefined)?.deleted === true,
  };
}

/** The Person body of a create or update: only the fields given (non-null). */
export function personBody(values: Partial<ContactValues>, phone?: string): Item {
  const body: Item = {};
  if (values.name) body.names = [{ unstructuredName: values.name }];
  if (values.company) body.organizations = [{ name: values.company }];
  if (values.email) body.emailAddresses = [{ value: values.email }];
  if (values.address) body.addresses = [{ formattedValue: values.address }];
  if (phone) body.phoneNumbers = [{ value: `+${phone}` }];
  return body;
}

/** Google's update mask names of the given fields. */
export function updateMask(fields: readonly GoogleContactField[]): string {
  const names: Record<GoogleContactField, string> = {
    name: 'names',
    company: 'organizations',
    email: 'emailAddresses',
    address: 'addresses',
  };
  return fields.map((f) => names[f]).join(',');
}

export class PeopleClient extends GoogleClient {
  constructor(
    app: GoogleApp,
    endpoints: GoogleEndpoints = PEOPLE_ENDPOINTS,
    fetchImpl?: typeof fetch,
  ) {
    super(app, endpoints, fetchImpl);
  }

  /**
   * One page of the account's contacts. With `syncToken`, only what changed since (deleted ones
   * carry `deleted`); a sync token Google no longer accepts answers `rejected` (400 or 410).
   */
  async list(
    token: string,
    input: { pageToken?: string | null; syncToken?: string | null },
    signal?: AbortSignal,
  ): Promise<ListPage> {
    const params = new URLSearchParams({
      personFields: PERSON_FIELDS,
      pageSize: String(PAGE_SIZE),
      requestSyncToken: 'true',
    });
    if (input.pageToken) params.set('pageToken', input.pageToken);
    if (input.syncToken) params.set('syncToken', input.syncToken);
    const { json } = await this.api(`/people/me/connections?${params}`, token, { signal });
    return {
      people: items(json.connections).flatMap((p) => toPerson(p) ?? []),
      nextPageToken: str(json.nextPageToken),
      nextSyncToken: str(json.nextSyncToken),
    };
  }

  async get(token: string, resourceName: string, signal?: AbortSignal): Promise<Person | null> {
    try {
      const { json } = await this.api(`/${resourceName}?personFields=${PERSON_FIELDS}`, token, {
        signal,
      });
      return toPerson(json);
    } catch (error) {
      if (error instanceof GoogleError && (error.status === 404 || error.status === 410))
        return null;
      throw error;
    }
  }

  async create(token: string, body: Item, signal?: AbortSignal): Promise<Person> {
    const { json } = await this.api(`/people:createContact?personFields=${PERSON_FIELDS}`, token, {
      method: 'POST',
      signal,
      body: JSON.stringify(body),
    });
    const person = toPerson(json);
    if (!person) throw new GoogleError('rejected');
    return person;
  }

  /**
   * Writes only `fields` of `body`, guarded by the contact's etag: a contact changed in Google
   * meanwhile answers `rejected` (400) and nothing is written.
   */
  async update(
    token: string,
    resourceName: string,
    etag: string,
    fields: readonly GoogleContactField[],
    body: Item,
    signal?: AbortSignal,
  ): Promise<Person> {
    const params = new URLSearchParams({
      updatePersonFields: updateMask(fields),
      personFields: PERSON_FIELDS,
    });
    const { json } = await this.api(`/${resourceName}:updateContact?${params}`, token, {
      method: 'PATCH',
      signal,
      body: JSON.stringify({ ...body, etag }),
    });
    const person = toPerson(json);
    if (!person) throw new GoogleError('rejected');
    return person;
  }

  /** The "EzyChat" contact group's resource name, created when missing. */
  async group(token: string, name: string, signal?: AbortSignal): Promise<string> {
    const { json } = await this.api('/contactGroups?pageSize=1000&groupFields=name', token, {
      signal,
    });
    const found = items(json.contactGroups).find(
      (g) => str(g.name) === name && str(g.groupType) !== 'SYSTEM_CONTACT_GROUP',
    );
    const existing = str(found?.resourceName);
    if (existing) return existing;
    const created = await this.api('/contactGroups', token, {
      method: 'POST',
      signal,
      body: JSON.stringify({ contactGroup: { name } }),
    });
    const resource = str(created.json.resourceName);
    if (!resource) throw new GoogleError('rejected');
    return resource;
  }

  /** Adds the contact to the group (best effort is the caller's choice). */
  async addToGroup(
    token: string,
    group: string,
    resourceName: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.api(`/${group}/members:modify`, token, {
      method: 'POST',
      signal,
      body: JSON.stringify({ resourceNamesToAdd: [resourceName] }),
    });
  }
}
