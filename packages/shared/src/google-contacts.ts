import { z } from 'zod';
import { GoogleCalendarState } from './connectors.js';

/**
 * Google Contacts sync (core connector; lasting rules docs/google-contacts.md). A system sync, never
 * an AI tool: Google → EzyChat fills empty Customer details by phone number; EzyChat → Google saves
 * named customers (and, when switched on, every new customer chat) and fills empty Google fields.
 * Nothing is ever overwritten or deleted on either side.
 */
export const GoogleContactsState = GoogleCalendarState;
export type GoogleContactsState = z.infer<typeof GoogleContactsState>;

/** The customer fields the sync reads and writes (Customer details names). */
export const GOOGLE_CONTACT_FIELDS = ['name', 'company', 'email', 'address'] as const;
export type GoogleContactField = (typeof GOOGLE_CONTACT_FIELDS)[number];

export const GoogleContactsSettings = z.object({
  /** Save a customer to Google once a teammate gives them a name in Customer details. */
  saveNamed: z.boolean().default(true),
  /** Also save every new direct customer chat (named by WhatsApp or not). Off by default. */
  saveEveryChat: z.boolean().default(false),
});
export type GoogleContactsSettings = z.infer<typeof GoogleContactsSettings>;

export const GoogleContactsSyncResult = z.object({
  at: z.number().int(),
  ok: z.boolean(),
  /** `full` when every contact was read again (first sync, or Google's sync token ran out). */
  kind: z.enum(['full', 'changes']),
  /** Google contacts read in this run. */
  read: z.number().int().nonnegative(),
  /** Chats whose Customer details got a value from Google. */
  filled: z.number().int().nonnegative(),
  /** Contacts EzyChat created or filled in Google. */
  saved: z.number().int().nonnegative(),
  /** Numbers two Google contacts share: left alone. */
  ambiguous: z.number().int().nonnegative(),
});
export type GoogleContactsSyncResult = z.infer<typeof GoogleContactsSyncResult>;

export const GoogleContactsStatus = z.object({
  state: GoogleContactsState,
  account: z.string().nullable(),
  connectedAt: z.number().int().nullable(),
  problemSince: z.number().int().nullable(),
  settings: GoogleContactsSettings,
  /** Customers linked to a Google contact. */
  linked: z.number().int().nonnegative(),
  /** A sync is running now. */
  syncing: z.boolean(),
  lastSync: GoogleContactsSyncResult.nullable(),
  /** When the next scheduled sync runs (epoch ms), null when not connected. */
  nextSyncAt: z.number().int().nullable(),
  /** True when this request comes from the computer that runs EzyChat (sign-in finishes there). */
  onThisComputer: z.boolean().default(true),
});
export type GoogleContactsStatus = z.infer<typeof GoogleContactsStatus>;

/** Customer details: whether this customer is linked to a Google contact. */
export const GoogleContactLink = z.object({
  linked: z.boolean(),
  /** Fields whose value came from Google. */
  fromGoogle: z.array(z.enum(GOOGLE_CONTACT_FIELDS)),
  /** EzyChat created this contact in Google. */
  createdByEzyChat: z.boolean(),
});
export type GoogleContactLink = z.infer<typeof GoogleContactLink>;
