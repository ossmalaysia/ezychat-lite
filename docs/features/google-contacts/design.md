# Google Contacts sync: screens (design)

Lasting rules: [docs/google-contacts.md](../../google-contacts.md). The server part is built (PR #466); this
folder holds the HTML mock of the screens, to be confirmed by the owner before the web UI is written.

## Baseline

A clone of the latest owner-confirmed mock, **nightly-updates** (`docs/features/nightly-updates/mock/`,
git revision `38a027359472ba9db95d68f77ff66c9ec90fe464`, confirmed 2026-12-03). Not carried over: the
ask-ezy-group-agent screens (confirmed 2026-12-04 on another clone); they are a gap of this mock, not a change.
Retention: six counted folders, so ai-models-per-task (oldest, order 49) is removed (its lasting design is
`docs/ai-models.md`; mock: `git show d3fb45fe:docs/features/ai-models-per-task/`).

## Changed or added files (mock)

- Added: `src/mock/googleContacts.ts` (stand-in state in localStorage; nothing calls Google),
  `src/admin/GoogleContactsPage.tsx`, `contacts-shots.mjs`.
- Changed: `src/admin/AdminLayout.tsx` (Settings → Contact sync, `/admin/contact-sync`, Business group after
  Connectors), `src/mock/connectorCatalog.ts` (entry `google-contacts`, used only for its icon; not in the gallery),
  `src/admin/ConnectorDetailPage.tsx` (`/admin/connectors/google-contacts` redirects to Contact sync),
  `src/inbox/CustomerPanel.tsx` (the Google Contacts line; a saved name is "saved to Google"),
  `src/i18n/locales/{en,ms,zh-CN}/{admin,inbox}.json` (`mockContacts.*`, `customer.google.*`).

## Screens and states

1. Settings menu (desktop side menu, phone Settings list): "Contact sync" under Business, after Connectors.
   Not in the Connectors gallery (owner decision 2026-12-11: Connectors is only what AI agents use).
2. Contact sync page ("A sync only: AI agents never use it"), Google Contacts with its status, Overview: what it does both ways, "never overwrites or deletes", "not an AI tool"; the
   Google account card: not connected (Connect), Google's consent (the `contacts` scope and a note that
   EzyChat never deletes), syncing, synced (last sync, counts, the "number in two contacts" note, schedule,
   Sync now), sign-in expired, Google unreachable (the failed run), Disconnect with what is removed and what
   stays; "Your data".
3. Settings: Save to Google Contacts: "Customers your team names" (on) and "Every new chat" (off, with the
   warning), the "EzyChat" group note, Save. Not connected: an empty state that points to Overview.
4. Customer details (inbox): one quiet line under the details: "From Google Contacts: company, email",
   "Saved in Google Contacts by EzyChat" or "Linked to Google Contacts".

No AI agent settings and no Activity tab: the sync is install-wide and not an AI tool; the audit log keeps the
counts.

Run: `npx tsx --conditions=ezychat-source docs/features/google-contacts/mock/run.ts --fake-wa`, open
`http://localhost:7489/admin/contact-sync`, sign in as `aisyah` / `demo-pass-123`.
Screenshots: `node docs/features/google-contacts/mock/contacts-shots.mjs` → `../screenshots/`.

## Confirmation

Owner (Jazz) confirmed 2026-12-11 with "Confirm, build it" on the screens: Settings → Contact sync (own page,
not in Connectors, his choice the same day) and the Google Contacts line in Customer details. The production
web UI follows this mock.
