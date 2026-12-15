# Google Contacts sync

Lasting rules and decisions for the two-way Google Contacts sync (core connector, Lite and Enterprise).
Read this before changing the sync, and add a decision line when you change a rule.

## What it does

- One Google account per install, signed in by an admin in Admin → Connectors → Google Contacts (PKCE,
  loopback callback, this computer only; tokens in the encrypted `google_contacts_tokens` setting).
- **Google → EzyChat.** The first run reads every contact; later runs read only the changes (Google's sync
  token; when Google refuses an old token, about 7 days, the run reads everything again). A contact is
  matched to a direct chat **by phone number only** (digits, E.164; a local `0…` number gets the first
  inbox's country, else +60). It fills **empty** Customer details (name, company, email, address). A value
  Google filled follows later changes in Google only while nobody in the team changed it; one a teammate
  cleared stays empty (marked `CLEARED` in the link) until they type their own.
- **EzyChat → Google.** When a teammate saves Customer details (`customers/service.ts#save`), and on each
  run, a customer with a name (setting "Save named customers", on) or every new direct chat (setting "Save
  every new chat", off; only chats whose first message came after the switch was turned on, setting
  `google_contacts_every_chat_since`, never the old history) is saved to Google: an existing contact with that number only gets its **empty**
  fields filled (etag-guarded, one re-read on a conflict); otherwise a new contact is created with the
  number, in the contact group **"EzyChat"** (name from Customer details, else the WhatsApp name). When
  Google refuses the saved group (deleted or renamed there), it is looked up or made again once.
- **Never** an overwrite of a value on either side, never a delete on either side. A number two Google
  contacts share is ambiguous: not matched, and EzyChat adds no third contact. A contact deleted in Google
  is never created again from EzyChat (the link is kept as `gone`; after Disconnect only the chat key stays,
  without the Google id or any value).
- When: a sync starts right after sign-in, a minute after start, then every 6 hours; **Sync now** (admins).
  Writes to Google run one at a time (Google's rule for contact changes; one save loop at a time), at most
  200 a run; a customer whose save failed because Google was unreachable waits for the next run.
- **Disconnect** deletes everything read from Google (`google_contacts`, `google_contact_links`, the sync
  token) and clears the Customer details values Google filled that nobody changed since. It first stops
  new saves and waits for a sync or save in progress, so nothing is written back after it. What EzyChat saved
  in Google stays in Google.

## Why it is a system sync, not an AI tool

Google's Workspace AI Tools Addendum (published 2026-11-24, enforced from 2027-02-01) requires a tool that is
or is driven by an AI agent to reach Workspace data through Google's MCP servers or the Workspace CLI. The
Contacts sync is a deterministic system integration started by a timer or a person, so it stays on the
People REST API. To keep it clearly outside the rule:

1. **No AI tool** reads or writes Google Contacts, and no AI turn starts a sync. The AI sees only Customer
   details, as before.
2. **Its own OAuth client** (`GOOGLE_CONTACTS_OAUTH_CLIENT_ID` / `_SECRET`, bundled by
   `scripts/google-oauth-define.mjs`), never one ticked "Use this client for an AI-powered agent". Without
   it the sync falls back to the app's Google client.
3. **Delete on disconnect** (above).

Google's People MCP server is read-only (developer preview, 2026-04-22), so it could not do the
EzyChat → Google half anyway.

## Data and privacy

- Scope `https://www.googleapis.com/auth/contacts` (sensitive: Google's verification of the consent screen,
  no paid security assessment).
- Tables (migration 049): `google_contacts` (cache of the fields the sync uses and the numbers as digits) and
  `google_contact_links` (chat ↔ contact, the values Google filled, `created_by_ezychat`, `gone`). In
  `CHAT_TABLES`/`DELETE_PLAN`, moved by `chats/merge.ts`, skipped by the Lite import (it re-links after
  connecting).
- Logs and audit (`settings.google_contacts`, `google_contacts.sync`, `google_contacts.forget`,
  `google_contacts.connect|disconnect`) hold counts and states only: never names, numbers, emails or
  addresses.
- Tests and Dev Builds use `FakeGooglePeople` (`--fake-wa` without a Google app); they never call Google.

## Code

`packages/server/src/connectors/google-contacts/` (`people.ts` People API client, `rules.ts` pure rules,
`repo.ts` the only SQL, `service.ts`, `fake.ts`), routes `routes/connector-google-contacts.ts`
(`/api/connectors/google-contacts*`, admins; dev `/api/dev/fake-google-contacts*`), shared contract
`packages/shared/src/google-contacts.ts`.

## Decision log

- 2026-12-11 (owner): two-way sync, Lite core and Enterprise first, Cloud later. A system sync (not an AI
  agent tool), so it stays on the REST API with its own OAuth client, no AI tool and delete on disconnect.
- 2026-12-11: match by phone number only, fill only empty values, never overwrite or delete on either side;
  new contacts from EzyChat go into the "EzyChat" group. A value a teammate clears may be filled again from
  Google on the next run: to remove it, change it in Google too.
- 2026-12-11 (owner): not in Admin → Connectors, which lists only what AI agents can use. It gets its own page,
  Settings → Contact sync (`/admin/contact-sync`), so nobody reads it as an AI connector; no connector-list entry.
  The API stays under `/api/connectors/google-contacts/*`.
- 2026-12-11 (owner confirmed the mock): web UI as in docs/features/google-contacts/ (`admin/ContactSyncPage.tsx`,
  Overview / Settings tabs, Sync now, Disconnect confirm). Customer details shows one line from
  `GET /api/chats/:jid/google-contact` (any teammate who may open the chat; which fields came from Google, never
  the contact itself).
- 2026-12-11 (code review before merge): one save loop at a time; Disconnect waits for it; a cleared value stays
  cleared; "Save every new chat" never uploads old chats; the "EzyChat" group is found again when deleted in Google;
  a failed save is retried next run; a deleted-in-Google marker (chat key only) survives Disconnect.
- 2026-12-12 (owner's test with a real Gmail): the sync uses the app's own Google client ("EzyChat Desktop") until a
  separate one exists. Google keeps one grant per person and project, so every Google connector asks only for its own
  permissions (no `include_granted_scopes`), and Disconnect revokes at Google only when no other Google connector of this
  install uses the same (or an unknown) account; else it deletes only its own sign-in. Another install with the same
  account is not known here: its access can still end. A run without changes says so instead of "0 contacts read".
