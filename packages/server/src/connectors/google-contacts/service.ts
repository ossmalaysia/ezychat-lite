/**
 * Google Contacts sync (core connector; lasting rules and decisions docs/google-contacts.md).
 *
 * A system sync, never an AI tool (Google Workspace AI Tools Addendum, 2026-11-24): it runs on its
 * own timer (a minute after start, then every 6 hours), on Sync now and when a teammate saves Customer
 * details; no AI turn can call it, and its sign-in can use its own OAuth client
 * (`config.googleContactsOAuth`). One Google account per install.
 *
 * - Google → EzyChat: contacts are read (all the first time, then only changes with Google's sync
 *   token) and matched to direct chats by phone number only; empty Customer details are filled.
 * - EzyChat → Google: a customer a teammate named (and, when switched on, every new direct chat) is
 *   saved: an existing contact with that number only gets its empty fields filled (etag-guarded);
 *   otherwise a new contact is created in the "EzyChat" group. Never an overwrite, never a delete.
 * - Disconnect deletes everything read from Google, and clears Customer details values that came
 *   from Google and nobody changed since.
 *
 * Logs and audit carry counts and states only: never names, numbers, emails or addresses.
 */
import {
  GOOGLE_CONTACT_FIELDS,
  GoogleContactsSettings,
  type GoogleContactLink,
  type GoogleContactsStatus,
  type GoogleContactsSyncResult,
} from '@ezychat/shared';
import type { AppContext } from '../../context.js';
import { audit } from '../../db/audit.js';
import { CustomerRepo, type ProfileFields } from '../../customers/repo.js';
import { getChats } from '../../wa-bridge/index.js';
import { createGoogleAccount } from '../google-account.js';
import { GoogleError } from '../google-calendar/google.js';
import { FAKE_PEOPLE_APP, FAKE_PEOPLE_ENDPOINTS, FakeGooglePeople } from './fake.js';
import {
  CONTACTS_REQUIRED_SCOPES,
  CONTACTS_SCOPES,
  MAX_PAGES,
  PEOPLE_ENDPOINTS,
  PeopleClient,
  personBody,
  type ContactValues,
  type Person,
} from './people.js';
import {
  cachedContact,
  cachedContacts,
  defaultCountry,
  directChats,
  firstMessageAt,
  forgetAll,
  forgetContact,
  link,
  linkCount,
  links,
  saveContact,
  saveLink,
  type CachedContact,
  type DirectChat,
} from './repo.js';
import {
  newContact,
  personDigits,
  phoneIndex,
  planFill,
  planPush,
  untouchedFilled,
  type Profile,
} from './rules.js';

declare module '../../context.js' {
  interface Services {
    googleContacts?: GoogleContactsService;
  }
}

export const TOKENS_SETTING = 'google_contacts_tokens';
export const PROBLEM_SETTING = 'google_contacts_problem';
export const SETTINGS_SETTING = 'google_contacts_settings';
export const SYNC_SETTING = 'google_contacts_sync';
/** When "save every new chat" was switched on: only chats that start after it are saved. */
export const EVERY_CHAT_SINCE_SETTING = 'google_contacts_every_chat_since';
export const FAKE_CONSENT_PATH = '/api/dev/fake-google-contacts/consent';
export const GROUP_NAME = 'EzyChat';
export const SYNC_EVERY_MS = 6 * 60 * 60_000;
export const FIRST_SYNC_DELAY_MS = 60_000;
/** Contacts EzyChat writes to Google in one run at most (the rest wait for the next run). */
export const MAX_PUSHES_PER_RUN = 200;

interface SyncState {
  syncToken: string | null;
  group: string | null;
  lastSync: GoogleContactsSyncResult | null;
}
const EMPTY_STATE: SyncState = { syncToken: null, group: null, lastSync: null };

export interface GoogleContactsServiceOptions {
  /** Overrides the client (tests); default from the build's Google app, or the fake with --fake-wa. */
  client?: PeopleClient | null;
  fake?: FakeGooglePeople | null;
  now?: () => number;
  /** false: no timers (tests drive sync() themselves). */
  timer?: boolean;
}

function defaultFake(ctx: AppContext): FakeGooglePeople | null {
  const useFake =
    ctx.config.fakeWa &&
    ctx.config.mode !== 'service' &&
    !ctx.config.googleOAuth &&
    !ctx.config.googleContactsOAuth;
  return useFake ? new FakeGooglePeople() : null;
}

function defaultClient(ctx: AppContext, fake: FakeGooglePeople | null): PeopleClient | null {
  if (fake) return new PeopleClient(FAKE_PEOPLE_APP, FAKE_PEOPLE_ENDPOINTS, fake.fetch);
  const app = ctx.config.googleContactsOAuth ?? ctx.config.googleOAuth;
  return app ? new PeopleClient(app, PEOPLE_ENDPOINTS) : null;
}

const profileOf = (fields: ProfileFields | null): Profile => ({
  name: fields?.name ?? null,
  company: fields?.company ?? null,
  email: fields?.email ?? null,
  address: fields?.address ?? null,
});

export function createGoogleContactsService(
  ctx: AppContext,
  options: GoogleContactsServiceOptions = {},
) {
  const log = ctx.log.child({ mod: 'google-contacts' });
  const now = options.now ?? Date.now;
  const fake = options.fake === undefined ? defaultFake(ctx) : options.fake;
  const client = options.client === undefined ? defaultClient(ctx, fake) : options.client;
  const customers = new CustomerRepo(ctx.db);

  const account = createGoogleAccount(ctx, {
    key: 'google_contacts',
    label: 'Google Contacts',
    tokensSetting: TOKENS_SETTING,
    problemSetting: PROBLEM_SETTING,
    scopes: CONTACTS_SCOPES,
    requiredScopes: CONTACTS_REQUIRED_SCOPES,
    client,
    fake,
    fakeConsentPath: FAKE_CONSENT_PATH,
    now,
  });

  let running: Promise<GoogleContactsSyncResult | null> | null = null;
  let draining: Promise<number> | null = null;
  const queue = new Set<string>();
  let closed = false;
  /** Set while Disconnect runs: nothing new is read or saved until it is done. */
  let disconnecting = false;
  let timer: NodeJS.Timeout | undefined;
  let nextSyncAt: number | null = null;

  const linked = () => {
    const state = account.state();
    return state === 'connected' || state === 'unavailable';
  };
  const readState = (): SyncState => ({
    ...EMPTY_STATE,
    ...ctx.settings.get<Partial<SyncState> | null>(SYNC_SETTING, null),
  });
  const writeState = (change: Partial<SyncState>) =>
    ctx.settings.set(SYNC_SETTING, { ...readState(), ...change });
  const settings = (): GoogleContactsSettings =>
    GoogleContactsSettings.parse(ctx.settings.get<unknown>(SETTINGS_SETTING, null) ?? {});
  const open = () => !closed && !disconnecting && ctx.access.state().open;
  const country = () => defaultCountry(ctx.db);

  function schedule(delay: number) {
    if (options.timer === false || closed) return;
    clearTimeout(timer);
    nextSyncAt = now() + delay;
    timer = setTimeout(() => {
      void service.sync().finally(() => schedule(SYNC_EVERY_MS));
    }, delay);
    timer.unref?.();
  }

  /** Reads every page of the account's contacts (or of the changes since `syncToken`). */
  async function readAll(
    syncToken: string | null,
  ): Promise<{ people: Person[]; nextSyncToken: string | null }> {
    const people: Person[] = [];
    let pageToken: string | null = null;
    let nextSyncToken: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = await account.withToken((token) =>
        client!.list(token, { pageToken, syncToken }),
      );
      people.push(...result.people);
      pageToken = result.nextPageToken;
      nextSyncToken = result.nextSyncToken ?? nextSyncToken;
      if (!pageToken) break;
    }
    return { people, nextSyncToken };
  }

  const changedChats = new Set<string>();

  /** Fills one chat's Customer details from its Google contact; links them. */
  function fillChat(chat: DirectChat, contact: CachedContact): boolean {
    const current = customers.get(chat.jid);
    const fields: ProfileFields = {
      name: current?.name ?? null,
      company: current?.company ?? null,
      email: current?.email ?? null,
      otherPhone: current?.otherPhone ?? null,
      address: current?.address ?? null,
    };
    const before = link(ctx.db, chat.jid);
    const plan = planFill(profileOf(fields), before?.filled ?? {}, contact);
    const set = Object.keys(plan.set).length > 0;
    ctx.db.transaction(() => {
      if (set)
        customers.save(chat.jid, { ...fields, ...plan.set }, customers.tags(chat.jid), null, now());
      if (
        !before ||
        before.gone ||
        before.resourceName !== contact.resourceName ||
        JSON.stringify(before.filled) !== JSON.stringify(plan.filled)
      )
        saveLink(
          ctx.db,
          {
            chatJid: chat.jid,
            resourceName: contact.resourceName,
            filled: plan.filled,
            createdByEzyChat: before?.createdByEzyChat,
          },
          now(),
        );
    })();
    if (set) changedChats.add(chat.jid);
    return set;
  }

  /** Every direct chat matched to its Google contact by number, empty details filled. */
  function matchAll(): { filled: number; ambiguous: number } {
    const contacts = cachedContacts(ctx.db);
    const byResource = new Map(contacts.map((c) => [c.resourceName, c]));
    const { byPhone, ambiguous } = phoneIndex(contacts);
    const linkOf = new Map(links(ctx.db).map((l) => [l.chatJid, l]));
    let filled = 0;
    let skipped = 0;
    for (const chat of directChats(ctx.db)) {
      const existing = linkOf.get(chat.jid);
      if (existing?.gone) continue;
      const kept = existing ? byResource.get(existing.resourceName) : undefined;
      const resource = kept?.resourceName ?? byPhone.get(chat.phone);
      if (!resource) {
        if (ambiguous.has(chat.phone)) skipped++;
        continue;
      }
      if (fillChat(chat, byResource.get(resource)!)) filled++;
    }
    return { filled, ambiguous: skipped };
  }

  /** May EzyChat write this customer to Google? */
  function eligible(chatJid: string, profile: Profile): boolean {
    const s = settings();
    if (s.saveNamed && !!profile.name?.trim()) return true;
    if (!s.saveEveryChat) return false;
    // "Every new chat": only chats that started after the switch was turned on, never the history.
    const since = ctx.settings.get<number | null>(EVERY_CHAT_SINCE_SETTING, null);
    const first = firstMessageAt(ctx.db, chatJid);
    return since !== null && first !== null && first >= since;
  }

  async function groupResource(): Promise<string | null> {
    const state = readState();
    if (state.group) return state.group;
    return lookUpGroup();
  }

  async function lookUpGroup(): Promise<string | null> {
    try {
      const group = await account.withToken((token) => client!.group(token, GROUP_NAME));
      writeState({ group });
      return group;
    } catch (error) {
      if (error instanceof GoogleError && error.kind === 'rejected') return null;
      throw error;
    }
  }

  /** Fills empty fields of a linked Google contact; re-reads once when Google's etag moved. */
  async function fillGoogle(resourceName: string, profile: Profile, ownFields: Set<string>) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const person = await account.withToken((token) => client!.get(token, resourceName));
      if (!person) {
        forgetContact(ctx.db, resourceName, now());
        return false;
      }
      saveContact(ctx.db, person, personDigits(person, country()), now());
      const values = planPush(profile, person);
      for (const f of ownFields) delete values[f as keyof ContactValues];
      const fields = GOOGLE_CONTACT_FIELDS.filter((f) => values[f]);
      if (!fields.length || !person.etag) return false;
      try {
        const updated = await account.withToken((token) =>
          client!.update(token, resourceName, person.etag!, fields, personBody(values)),
        );
        saveContact(ctx.db, updated, personDigits(updated, country()), now());
        return true;
      } catch (error) {
        // 400: the contact changed in Google meanwhile (etag); read it again once.
        if (!(error instanceof GoogleError && error.status === 400) || attempt === 1) throw error;
      }
    }
    return false;
  }

  /** Saves one customer to Google (fill empty fields, or create). True when Google changed. */
  async function push(chatJid: string): Promise<boolean> {
    const chat = directChats(ctx.db, [chatJid])[0];
    if (!chat) return false;
    const profile = profileOf(customers.get(chat.jid));
    if (!eligible(chat.jid, profile)) return false;
    let l = link(ctx.db, chat.jid);
    if (l?.gone) return false; // deleted in Google on purpose: never brought back
    if (!l) {
      const { byPhone, ambiguous } = phoneIndex(cachedContacts(ctx.db));
      // Two Google contacts have this number: the team sorts it out in Google, EzyChat adds none.
      if (ambiguous.has(chat.phone)) return false;
      const match = byPhone.get(chat.phone);
      const contact = match ? cachedContact(ctx.db, match) : null;
      if (contact) {
        fillChat(chat, contact);
        l = link(ctx.db, chat.jid);
      }
    }
    if (l) return fillGoogle(l.resourceName, profile, new Set(Object.keys(l.filled)));
    const values = newContact(profile, chat.whatsappName);
    const bodyWith = (group: string | null) => ({
      ...personBody(values, chat.phone),
      ...(group
        ? { memberships: [{ contactGroupMembership: { contactGroupResourceName: group } }] }
        : {}),
    });
    const group = await groupResource();
    let person: Person;
    try {
      person = await account.withToken((token) => client!.create(token, bodyWith(group)));
    } catch (error) {
      // The saved "EzyChat" group was deleted or renamed in Google: find (or make) it again, once.
      if (!group || !(error instanceof GoogleError && error.kind === 'rejected')) throw error;
      writeState({ group: null });
      const again = await lookUpGroup();
      person = await account.withToken((token) => client!.create(token, bodyWith(again)));
    }
    if (disconnecting) return false;
    saveContact(ctx.db, person, personDigits(person, country()), now());
    saveLink(
      ctx.db,
      { chatJid: chat.jid, resourceName: person.resourceName, filled: {}, createdByEzyChat: true },
      now(),
    );
    return true;
  }

  async function drain(): Promise<number> {
    let saved = 0;
    while (queue.size && open() && linked() && saved < MAX_PUSHES_PER_RUN) {
      const jid = queue.values().next().value!;
      queue.delete(jid);
      try {
        if (await push(jid)) saved++;
      } catch (error) {
        log.warn(
          { event: 'google_contacts_push_failed', status: (error as GoogleError)?.status ?? null },
          'Google Contacts save failed',
        );
        if (!(error instanceof GoogleError && error.kind === 'rejected')) {
          // Google unreachable or sign-in expired: this customer waits for the next run.
          queue.add(jid);
          break;
        }
      }
    }
    return saved;
  }

  /** One drain at a time: a new one starts only after the one running ends. */
  function runDrain(): Promise<number> {
    const next = (draining ?? Promise.resolve(0))
      .catch(() => 0)
      .then(() => drain())
      .then((saved) => {
        emitChanged();
        return saved;
      });
    const tracked = next.finally(() => {
      if (draining === tracked) draining = null;
    });
    draining = tracked;
    return next;
  }

  function kickDrain() {
    if (!queue.size || disconnecting) return;
    void runDrain()
      .then((saved) => {
        if (saved) log.info({ event: 'google_contacts_saved', saved }, 'Google Contacts saved');
      })
      .catch(() => null);
  }

  function emitChanged() {
    const all = getChats(ctx);
    for (const jid of changedChats) {
      const chat = all.get(jid);
      if (chat) ctx.bus.emit('chat:updated', chat);
    }
    changedChats.clear();
  }

  const onMessage = ({ chat }: { chat: { jid: string; type: string } }) => {
    if (chat.type !== 'dm' || !settings().saveEveryChat || !linked() || disconnecting) return;
    if (link(ctx.db, chat.jid)) return;
    queue.add(chat.jid);
    kickDrain();
  };
  ctx.bus.on('message:received', onMessage);

  account.onChange(() => {
    // Just signed in: the first sync starts at once (Sync now joins it), then every 6 hours.
    if (account.tokens()) {
      clearTimeout(timer);
      void service.sync().finally(() => schedule(SYNC_EVERY_MS));
    } else {
      clearTimeout(timer);
      nextSyncAt = null;
    }
  });

  const service = {
    fake,
    account,
    configured: () => account.configured(),

    status(): Omit<GoogleContactsStatus, 'onThisComputer'> {
      const tokens = account.configured() ? account.tokens() : null;
      return {
        state: account.state(),
        account: tokens?.account ?? null,
        connectedAt: tokens?.connectedAt ?? null,
        problemSince: account.problemSince(),
        settings: settings(),
        linked: linkCount(ctx.db),
        syncing: running !== null,
        lastSync: readState().lastSync,
        nextSyncAt: linked() ? nextSyncAt : null,
      };
    },

    putSettings(next: GoogleContactsSettings, actor: { userId: number; ip: string | null }) {
      const before = settings();
      const after = GoogleContactsSettings.parse(next);
      ctx.settings.set(SETTINGS_SETTING, after);
      if (after.saveEveryChat !== before.saveEveryChat)
        ctx.settings.set(EVERY_CHAT_SINCE_SETTING, after.saveEveryChat ? now() : null);
      if (JSON.stringify(before) !== JSON.stringify(after))
        audit(ctx.db, {
          userId: actor.userId,
          action: 'settings.google_contacts',
          ip: actor.ip,
          meta: { before, after },
        });
      return service.status();
    },

    /** Customer details: is this chat linked to a Google contact, and what came from Google. */
    linkOf(chatJid: string): GoogleContactLink {
      const l = link(ctx.db, chatJid);
      return {
        linked: !!l && !l.gone,
        fromGoogle: l && !l.gone ? GOOGLE_CONTACT_FIELDS.filter((f) => !!l.filled[f]) : [],
        createdByEzyChat: !!l?.createdByEzyChat,
      };
    },

    /** A teammate saved Customer details of these chats: save them to Google (in the background). */
    profileSaved(chatJids: readonly string[]) {
      if (!linked() || disconnecting) return;
      for (const jid of chatJids) queue.add(jid);
      kickDrain();
    },

    /** One sync run (concurrent calls share it). null when not connected or paused. */
    sync(): Promise<GoogleContactsSyncResult | null> {
      running ??= (async () => {
        if (!linked() || !open() || !client) return null;
        const state = readState();
        let kind: GoogleContactsSyncResult['kind'] = state.syncToken ? 'changes' : 'full';
        const at = now();
        try {
          let read: { people: Person[]; nextSyncToken: string | null };
          try {
            read = await readAll(state.syncToken);
          } catch (error) {
            // Google keeps a sync token about 7 days: read everything again.
            if (kind !== 'changes' || !(error instanceof GoogleError && error.kind === 'rejected'))
              throw error;
            kind = 'full';
            read = await readAll(null);
          }
          const c = country();
          ctx.db.transaction(() => {
            if (kind === 'full') {
              const seen = new Set(read.people.map((p) => p.resourceName));
              for (const cached of cachedContacts(ctx.db))
                if (!seen.has(cached.resourceName)) forgetContact(ctx.db, cached.resourceName, at);
            }
            for (const person of read.people)
              if (person.deleted) forgetContact(ctx.db, person.resourceName, at);
              else saveContact(ctx.db, person, personDigits(person, c), at);
          })();
          const matched = matchAll();
          emitChanged();
          // Customers to save to Google: named ones (or every chat) not linked yet.
          for (const chat of directChats(ctx.db))
            if (!link(ctx.db, chat.jid) && eligible(chat.jid, profileOf(customers.get(chat.jid))))
              queue.add(chat.jid);
          const saved = await runDrain();
          const result: GoogleContactsSyncResult = {
            at,
            ok: true,
            kind,
            read: read.people.length,
            filled: matched.filled,
            saved,
            ambiguous: matched.ambiguous,
          };
          writeState({ syncToken: read.nextSyncToken, lastSync: result });
          audit(ctx.db, {
            userId: null,
            action: 'google_contacts.sync',
            ip: null,
            meta: { ...result },
          });
          log.info({ event: 'google_contacts_synced', ...result }, 'Google Contacts synced');
          return result;
        } catch (error) {
          const result: GoogleContactsSyncResult = {
            at,
            ok: false,
            kind,
            read: 0,
            filled: 0,
            saved: 0,
            ambiguous: 0,
          };
          writeState({ lastSync: result });
          log.warn(
            {
              event: 'google_contacts_sync_failed',
              status: (error as GoogleError)?.status ?? null,
            },
            'Google Contacts sync failed',
          );
          return result;
        }
      })().finally(() => {
        running = null;
      });
      return running;
    },

    startConnect: account.startConnect,
    progress: account.progress,
    callback: account.callback,
    fakeConsent: account.fakeConsent,

    /**
     * Signs out of Google and forgets everything read from it: the cache, the links and the Customer
     * details values Google filled that nobody changed since. What EzyChat saved in Google stays there.
     */
    async disconnect(actor: { userId: number; ip: string | null }): Promise<void> {
      disconnecting = true;
      try {
        await forget(actor);
      } finally {
        disconnecting = false;
      }
    },

    shutdown() {
      closed = true;
      clearTimeout(timer);
      queue.clear();
      ctx.bus.off('message:received', onMessage);
      account.shutdown();
    },
  };

  /** Disconnect's work, after every running sync and save has ended (nothing writes back after it). */
  async function forget(actor: { userId: number; ip: string | null }): Promise<void> {
    queue.clear();
    await running?.catch(() => null);
    await draining?.catch(() => 0);
    queue.clear();
    let cleared = 0;
    ctx.db.transaction(() => {
      for (const l of links(ctx.db)) {
        const current = customers.get(l.chatJid);
        if (!current) continue;
        const fields = untouchedFilled(profileOf(current), l.filled);
        if (!fields.length) continue;
        const next: ProfileFields = {
          name: current.name,
          company: current.company,
          email: current.email,
          otherPhone: current.otherPhone,
          address: current.address,
        };
        for (const f of fields) next[f] = null;
        customers.save(l.chatJid, next, customers.tags(l.chatJid), actor.userId, now());
        changedChats.add(l.chatJid);
        cleared++;
      }
      forgetAll(ctx.db);
      ctx.settings.set(SYNC_SETTING, null);
    })();
    emitChanged();
    audit(ctx.db, {
      userId: actor.userId,
      action: 'google_contacts.forget',
      ip: actor.ip,
      meta: { cleared },
    });
    await account.disconnect(actor);
  }

  if (account.tokens()) schedule(FIRST_SYNC_DELAY_MS);
  return service;
}

export type GoogleContactsService = ReturnType<typeof createGoogleContactsService>;

export function initGoogleContacts(ctx: AppContext) {
  ctx.services.googleContacts = createGoogleContactsService(ctx);
}

export function getGoogleContacts(ctx: AppContext): GoogleContactsService {
  const service = ctx.services.googleContacts;
  if (!service) throw new Error('Google Contacts service not initialised');
  return service;
}
