# Workbook: Two-way Google Contacts sync

Branch: `claude/project-thread-hmmj3t` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | done | Mock confirmed by Jazz 2026-12-11 (Confirm, build it): Settings → Contact sync + Customer details line | 42ca5c8 | 2026-12-11 |
| Dev | done | Web UI: Settings → Contact sync page, Customer details line, per-chat link route | b8d9581 | 2026-12-11 |
| Unit tests | done | server google-contacts (15), ContactSyncPage (7), CustomerPanel Google line (3), AdminLayout/extensions | b8d9581 | 2026-12-11 |
| E2E | todo | with the web UI |  |  |
| Dev Build | done | devbuild-contact-sync-check.mjs: 30 PASS on a fresh --fake-wa Dev Build (fake Google); real Google untested | b8d9581 | 2026-12-11 |
| Screen review | doing | 38 shots docs/screenshots/contact-sync (1280/360, light/dark), checked against the confirmed mock | b8d9581 | 2026-12-11 |

## Log

- 2026-12-11 Dev: server part of the Google Contacts sync, fake Google, tests.
- 2026-12-11 Design: done — Mock confirmed by Jazz 2026-12-11 (Confirm, build it): Settings → Contact sync + Customer details line (42ca5c8)
- 2026-12-11 Dev: done — Web UI: Settings → Contact sync page, Customer details line, per-chat link route (b8d9581)
- 2026-12-11 Unit tests: done — server google-contacts (15), ContactSyncPage (7), CustomerPanel Google line (3), AdminLayout/extensions (b8d9581)
- 2026-12-11 Dev Build: done — devbuild-contact-sync-check.mjs: 30 PASS on a fresh --fake-wa Dev Build (fake Google); real Google untested (b8d9581)
- 2026-12-11 Screen review: doing — 38 shots docs/screenshots/contact-sync (1280/360, light/dark), checked against the confirmed mock (b8d9581)
