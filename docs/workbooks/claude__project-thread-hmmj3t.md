# Workbook: Two-way Google Contacts sync

Branch: `claude/project-thread-hmmj3t` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | done | Mock confirmed by Jazz 2026-12-11 (Confirm, build it): Settings → Contact sync + Customer details line | 42ca5c8 | 2026-12-11 |
| Dev | doing | server part done (connector, sync both ways, disconnect clean-up, routes); web UI after the mock |  | 2026-12-11 |
| Unit tests | done | google-contacts.test.ts (14), google-contacts-rules.test.ts (8), config, oauth-define, lite-import |  | 2026-12-11 |
| E2E | todo | with the web UI |  |  |
| Dev Build | todo | with the web UI (fake Google) |  |  |
| Screen review | todo | with the web UI |  |  |

## Log

- 2026-12-11 Dev: server part of the Google Contacts sync, fake Google, tests.
- 2026-12-11 Design: done — Mock confirmed by Jazz 2026-12-11 (Confirm, build it): Settings → Contact sync + Customer details line (42ca5c8)
