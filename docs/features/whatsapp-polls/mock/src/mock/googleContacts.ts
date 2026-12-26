import { useSyncExternalStore } from 'react';
import { api } from '@/api/client';

/**
 * Proposed (google-contacts): stand-in for the two-way Google Contacts sync. Nothing calls Google: the
 * sign-in and the syncs are simulated in this browser (localStorage keeps them across a reload). The
 * real server part is built (`/api/connectors/google-contacts/*`, docs/google-contacts.md); this mock
 * shows the screens before the web UI is written.
 */
export type ContactsState = 'disconnected' | 'connected' | 'expired' | 'unavailable';
export type ContactField = 'name' | 'company' | 'email' | 'address';

export interface ContactsSyncResult {
  at: number;
  ok: boolean;
  kind: 'full' | 'changes';
  read: number;
  filled: number;
  saved: number;
  ambiguous: number;
}

export interface ContactsSettings {
  saveNamed: boolean;
  saveEveryChat: boolean;
}

export interface ContactLink {
  fromGoogle: ContactField[];
  createdByEzyChat: boolean;
}

export interface ContactsMockState {
  state: ContactsState;
  account: string | null;
  settings: ContactsSettings;
  lastSync: ContactsSyncResult | null;
  /** Chat phone digits → link (stand-in for google_contact_links). */
  links: Record<string, ContactLink>;
}

export const CONTACTS_ACCOUNT = 'kopiapong.penang@gmail.com';
export const SYNC_EVERY_HOURS = 6;

/** Demo: which seeded customers the first sync finds in Google, and what it fills. */
const DEMO_MATCHES: Record<string, ContactLink> = {
  '60125550142': { fromGoogle: ['company', 'email'], createdByEzyChat: false },
  '60127020388': { fromGoogle: ['address'], createdByEzyChat: false },
  '60128814455': { fromGoogle: [], createdByEzyChat: false },
  '60129001234': { fromGoogle: ['email'], createdByEzyChat: false },
};
/** Demo values of those Google contacts (demo data only), written into empty Customer details. */
const DEMO_VALUES: Record<string, Partial<Record<ContactField, string>>> = {
  '60125550142': { company: 'Zulkifli Trading', email: 'ahmad@zulkifli-trading.example' },
  '60127020388': { address: '12 Lebuh Chulia, 10200 George Town, Penang' },
  '60129001234': { email: 'orders@example.com' },
};

type ProfileFields = Record<ContactField | 'otherPhone', string> & { tags: string[] };

/** Stand-in for the server's Google → EzyChat fill: only empty fields, through the normal save. */
async function fillFromGoogle(phone: string) {
  const values = DEMO_VALUES[phone];
  if (!values) return;
  const path = `/chats/${encodeURIComponent(`${phone}@s.whatsapp.net`)}/profile`;
  try {
    const { profile } = await api<{ profile: ProfileFields }>(path);
    const body: ProfileFields = {
      name: profile.name ?? '',
      company: profile.company ?? '',
      email: profile.email ?? '',
      otherPhone: profile.otherPhone ?? '',
      address: profile.address ?? '',
      tags: profile.tags ?? [],
    };
    let changed = false;
    for (const [field, value] of Object.entries(values) as [ContactField, string][])
      if (!body[field]) {
        body[field] = value;
        changed = true;
      }
    if (changed) await api(path, { method: 'PUT', body });
  } catch {
    // The demo chat is not in this mock's seed: nothing to fill.
  }
}

/** Demo: named customers not in Google: the first sync saves them, in the "EzyChat" group. */
const DEMO_SAVED: readonly string[] = ['60123110021', '60126677889'];

const KEY = 'ezychat-mock-google-contacts-v1';
const initial = (): ContactsMockState => ({
  state: 'disconnected',
  account: null,
  settings: { saveNamed: true, saveEveryChat: false },
  lastSync: null,
  links: {},
});

function load(): ContactsMockState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...initial(), ...(JSON.parse(raw) as ContactsMockState) };
  } catch {
    // Private window or blocked storage: start empty.
  }
  return initial();
}

let current: ContactsMockState = load();
const listeners = new Set<() => void>();

function set(next: ContactsMockState) {
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Kept in memory only.
  }
  for (const listener of listeners) listener();
}

export function readContactsState(): ContactsState {
  return current.state;
}

export function useGoogleContacts(): ContactsMockState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}

export function contactsStatus(state: ContactsState): 'connected' | 'attention' | 'notConnected' {
  if (state === 'connected') return 'connected';
  if (state === 'expired' || state === 'unavailable') return 'attention';
  return 'notConnected';
}

/** The link of a chat's number, while connected (Customer details shows it). */
export function contactLinkOf(state: ContactsMockState, phone: string | null | undefined) {
  if (!phone || state.state === 'disconnected') return null;
  return state.links[phone.replace(/\D/g, '')] ?? null;
}

function runSync(kind: 'full' | 'changes'): ContactsSyncResult {
  if (current.state === 'unavailable')
    return { at: Date.now(), ok: false, kind, read: 0, filled: 0, saved: 0, ambiguous: 0 };
  const links = { ...current.links };
  let filled = 0;
  let saved = 0;
  if (kind === 'full') {
    for (const [phone, link] of Object.entries(DEMO_MATCHES)) {
      links[phone] = link;
      if (link.fromGoogle.length) {
        filled++;
        void fillFromGoogle(phone);
      }
    }
    if (current.settings.saveNamed)
      for (const phone of DEMO_SAVED) {
        links[phone] = { fromGoogle: [], createdByEzyChat: true };
        saved++;
      }
  }
  set({ ...current, links });
  return {
    at: Date.now(),
    ok: true,
    kind,
    read: kind === 'full' ? 214 : 0,
    filled,
    saved,
    ambiguous: kind === 'full' ? 1 : 0,
  };
}

export const contactsActions = {
  connect() {
    // The first (full) sync runs through syncNow(), started by the page right after sign-in.
    set({ ...current, state: 'connected', account: CONTACTS_ACCOUNT, lastSync: null });
  },
  setState(state: Exclude<ContactsState, 'disconnected'>) {
    set({ ...current, state });
  },
  syncNow() {
    const lastSync = runSync(current.lastSync?.ok ? 'changes' : 'full');
    set({ ...current, lastSync });
    return lastSync;
  },
  saveSettings(settings: ContactsSettings) {
    set({ ...current, settings });
  },
  /** A teammate named a customer: saved to Google in the background (stand-in: at once). */
  saved(phone: string) {
    if (current.state !== 'connected' || !current.settings.saveNamed) return;
    const digits = phone.replace(/\D/g, '');
    if (current.links[digits]) return;
    set({
      ...current,
      links: { ...current.links, [digits]: { fromGoogle: [], createdByEzyChat: true } },
    });
  },
  disconnect() {
    // Everything read from Google is forgotten; what EzyChat saved in Google stays there.
    set({ ...initial(), settings: current.settings });
  },
  reset() {
    set(initial());
  },
};
