/**
 * In-process stand-in for Google (sign-in and the People API), used ONLY when the server runs with
 * `--fake-wa` (tests, e2e, Dev Builds) and no Google app is configured. Nothing here touches the
 * network: `fetch` answers the requests PeopleClient sends to the fake base URLs. Sync tokens, etags
 * (a changed contact refuses an update with an old etag) and contact groups behave like Google's.
 */
import { randomBytes } from 'node:crypto';
import { FakeGoogleAuth, fakeJson as json } from '../google-fake-auth.js';
import type { GoogleEndpoints } from '../google-calendar/google.js';
import { CONTACTS_SCOPES } from './people.js';

const BASE = 'https://fake-google-people.invalid';
export const FAKE_PEOPLE_ENDPOINTS: GoogleEndpoints = {
  auth: `${BASE}/o/oauth2/v2/auth`,
  token: `${BASE}/token`,
  api: `${BASE}/v1`,
  revoke: `${BASE}/revoke`,
};
export const FAKE_PEOPLE_APP = { clientId: 'fake-client', clientSecret: 'fake-secret' };
export const FAKE_PEOPLE_ACCOUNT = 'demo.contacts@example.com';

export interface FakeContact {
  resourceName: string;
  etag: string;
  name: string | null;
  company: string | null;
  email: string | null;
  address: string | null;
  phones: string[];
  groups: string[];
  deleted: boolean;
  /** The change counter when it last changed (sync tokens compare against it). */
  version: number;
}

type Body = Record<string, unknown>;
const first = (value: unknown, key: string): string | null => {
  const list = Array.isArray(value) ? (value as Body[]) : [];
  const v = list[0]?.[key];
  return typeof v === 'string' && v ? v : null;
};

export class FakeGooglePeople extends FakeGoogleAuth {
  readonly contacts = new Map<string, FakeContact>();
  readonly groups = new Map<string, string>(); // resourceName → name
  private version = 0;
  /** Tests: runs as an update arrives (e.g. a change made in Google meanwhile). */
  beforeUpdate: ((resourceName: string) => void) | null = null;
  /** Tests: awaited as a new contact arrives (e.g. to hold a save while Disconnect starts). */
  beforeCreate: (() => Promise<void>) | null = null;
  /** Sync tokens older than this answer 400 (Google: EXPIRED_SYNC_TOKEN). */
  private oldestToken = 0;

  constructor() {
    super(FAKE_PEOPLE_ACCOUNT, CONTACTS_SCOPES.join(' '));
    this.add({ name: 'Aisyah Rahman', phones: ['+60 12-345 6789'], company: 'Kedai Aisyah' });
    this.add({ name: 'Mr Tan', phones: ['012-888 1234'], email: 'tan@example.com' });
  }

  private etag = () => `etag-${randomBytes(4).toString('hex')}`;

  /** A contact as if typed in Google Contacts (tests and the dev seed). */
  add(input: {
    name?: string | null;
    phones?: string[];
    company?: string | null;
    email?: string | null;
    address?: string | null;
  }): FakeContact {
    const contact: FakeContact = {
      resourceName: `people/c${randomBytes(6).toString('hex')}`,
      etag: this.etag(),
      name: input.name ?? null,
      company: input.company ?? null,
      email: input.email ?? null,
      address: input.address ?? null,
      phones: input.phones ?? [],
      groups: [],
      deleted: false,
      version: ++this.version,
    };
    this.contacts.set(contact.resourceName, contact);
    return contact;
  }

  /** A change made in Google (new etag, shows in the next sync). */
  edit(resourceName: string, change: Partial<Omit<FakeContact, 'resourceName'>>): void {
    const c = this.contacts.get(resourceName);
    if (!c) return;
    Object.assign(c, change, { etag: this.etag(), version: ++this.version });
  }

  remove(resourceName: string): void {
    this.edit(resourceName, { deleted: true });
  }

  /** Every sync token issued so far stops working (Google keeps them about 7 days). */
  expireSyncTokens(): void {
    this.oldestToken = this.version + 1;
  }

  private person(c: FakeContact): Body {
    const canonical = (value: string) => {
      const digits = value.replace(/\D/g, '');
      return value.trim().startsWith('+') ? `+${digits}` : undefined;
    };
    return {
      resourceName: c.resourceName,
      etag: c.etag,
      ...(c.deleted ? { metadata: { deleted: true } } : { metadata: {} }),
      ...(c.deleted
        ? {}
        : {
            names: c.name ? [{ displayName: c.name, unstructuredName: c.name }] : [],
            organizations: c.company ? [{ name: c.company }] : [],
            emailAddresses: c.email ? [{ value: c.email }] : [],
            addresses: c.address ? [{ formattedValue: c.address }] : [],
            phoneNumbers: c.phones.map((value) => ({ value, canonicalForm: canonical(value) })),
          }),
    };
  }

  private write(c: FakeContact, body: Body, mask: string[] | null) {
    const set = (field: string) => !mask || mask.includes(field);
    if (set('names') && body.names !== undefined) c.name = first(body.names, 'unstructuredName');
    if (set('organizations') && body.organizations !== undefined)
      c.company = first(body.organizations, 'name');
    if (set('emailAddresses') && body.emailAddresses !== undefined)
      c.email = first(body.emailAddresses, 'value');
    if (set('addresses') && body.addresses !== undefined)
      c.address = first(body.addresses, 'formattedValue');
    if (set('phoneNumbers') && Array.isArray(body.phoneNumbers))
      c.phones = (body.phoneNumbers as Body[]).flatMap((p) =>
        typeof p.value === 'string' ? [p.value] : [],
      );
  }

  readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input : input.url,
    );
    const denied = this.authorize(url.pathname, init);
    if (denied) return denied;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = (() => {
      try {
        return typeof init?.body === 'string' ? (JSON.parse(init.body) as Body) : {};
      } catch {
        return {};
      }
    })();
    const path = url.pathname.replace(/^\/v1/, '');
    this.calls.push(`${method} ${path.replace(/c[0-9a-f]{12}/, ':id')}`);

    if (path === '/people/me/connections' && method === 'GET') {
      const sync = url.searchParams.get('syncToken');
      let since = 0;
      if (sync) {
        since = Number(sync.replace(/^sync-/, ''));
        if (!Number.isInteger(since) || since < this.oldestToken)
          return json(400, { error: { code: 400, status: 'FAILED_PRECONDITION' } });
      }
      const all = [...this.contacts.values()]
        .filter((c) => (sync ? c.version > since : !c.deleted))
        .sort((a, b) => a.version - b.version);
      const size = Number(url.searchParams.get('pageSize') ?? 100);
      const start = Number(url.searchParams.get('pageToken') ?? 0);
      const page = all.slice(start, start + size);
      const more = start + size < all.length;
      return json(200, {
        connections: page.map((c) => this.person(c)),
        ...(more
          ? { nextPageToken: String(start + size) }
          : { nextSyncToken: `sync-${this.version}` }),
      });
    }
    if (path === '/people:createContact' && method === 'POST') {
      await this.beforeCreate?.();
      const groups = (Array.isArray(body.memberships) ? (body.memberships as Body[]) : []).map(
        (m) => (m.contactGroupMembership as Body | undefined)?.contactGroupResourceName,
      );
      // Google refuses a membership of a group that no longer exists.
      if (groups.some((g) => typeof g === 'string' && !this.groups.has(g)))
        return json(400, { error: { code: 400 } });
      const c = this.add({});
      this.write(c, body, null);
      for (const m of Array.isArray(body.memberships) ? (body.memberships as Body[]) : []) {
        const g = (m.contactGroupMembership as Body | undefined)?.contactGroupResourceName;
        if (typeof g === 'string') c.groups.push(g);
      }
      return json(200, this.person(c));
    }
    if (path === '/contactGroups' && method === 'GET')
      return json(200, {
        contactGroups: [...this.groups].map(([resourceName, name]) => ({
          resourceName,
          name,
          groupType: 'USER_CONTACT_GROUP',
        })),
      });
    if (path === '/contactGroups' && method === 'POST') {
      const resourceName = `contactGroups/${randomBytes(4).toString('hex')}`;
      const name = (body.contactGroup as Body | undefined)?.name;
      this.groups.set(resourceName, typeof name === 'string' ? name : 'Group');
      return json(200, { resourceName, name });
    }
    const members = /^\/(contactGroups\/[a-z0-9]+)\/members:modify$/.exec(path);
    if (members && method === 'POST') {
      if (!this.groups.has(members[1]!)) return json(404, { error: { code: 404 } });
      for (const r of Array.isArray(body.resourceNamesToAdd)
        ? (body.resourceNamesToAdd as string[])
        : [])
        this.contacts.get(r)?.groups.push(members[1]!);
      return json(200, {});
    }
    const update = /^\/(people\/[A-Za-z0-9_-]+):updateContact$/.exec(path);
    if (update && method === 'PATCH') {
      this.beforeUpdate?.(update[1]!);
      const c = this.contacts.get(update[1]!);
      if (!c || c.deleted) return json(404, { error: { code: 404 } });
      if (body.etag !== c.etag)
        return json(400, { error: { code: 400, status: 'FAILED_PRECONDITION' } });
      this.write(c, body, (url.searchParams.get('updatePersonFields') ?? '').split(','));
      c.etag = this.etag();
      c.version = ++this.version;
      return json(200, this.person(c));
    }
    const get = /^\/(people\/[A-Za-z0-9_-]+)$/.exec(path);
    if (get && method === 'GET') {
      const c = this.contacts.get(get[1]!);
      if (!c || c.deleted) return json(404, { error: { code: 404 } });
      return json(200, this.person(c));
    }
    return json(404, { error: { code: 404 } });
  };
}
