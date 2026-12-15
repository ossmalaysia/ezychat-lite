# Workbook: Two-way Google Contacts sync

Branch: `claude/project-thread-hmmj3t` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | done | Mock confirmed by Jazz 2026-12-11 (Confirm, build it): Settings → Contact sync + Customer details line | 42ca5c8 | 2026-12-11 |
| Dev | done | Web UI: Settings → Contact sync page, Customer details line, per-chat link route | b8d9581 | 2026-12-11 |
| Unit tests | done | server google-contacts (15), ContactSyncPage (7), CustomerPanel Google line (3), AdminLayout/extensions | b8d9581 | 2026-12-11 |
| E2E | done | contact-sync.spec.ts + customer-profile.spec.ts on 67a5f25: 8 passed, 2 skipped; full suite 6654 passed, changed-lines coverage 95.2 % | 67a5f25 | 2026-12-11 |
| Dev Build | done | devbuild-contact-sync-check: ALL PASSED (31) on 67a5f25 after the code-review fixes | 67a5f25 | 2026-12-11 |
| Screen review | done | 38 shots recaptured on the reviewed code (67a5f25+), match the confirmed mock; no overflow | 53f7dba | 2026-12-11 |

## Log

- 2026-12-11 Dev: server part of the Google Contacts sync, fake Google, tests.
- 2026-12-11 Design: done — Mock confirmed by Jazz 2026-12-11 (Confirm, build it): Settings → Contact sync + Customer details line (42ca5c8)
- 2026-12-11 Dev: done — Web UI: Settings → Contact sync page, Customer details line, per-chat link route (b8d9581)
- 2026-12-11 Unit tests: done — server google-contacts (15), ContactSyncPage (7), CustomerPanel Google line (3), AdminLayout/extensions (b8d9581)
- 2026-12-11 Dev Build: done — devbuild-contact-sync-check.mjs: 30 PASS on a fresh --fake-wa Dev Build (fake Google); real Google untested (b8d9581)
- 2026-12-11 Screen review: doing — 38 shots docs/screenshots/contact-sync (1280/360, light/dark), checked against the confirmed mock (b8d9581)
- 2026-12-11 E2E: done — npm run e2e: 209 passed, 34 skipped (contact-sync.spec.ts included); electron-links not run (Windows only) (424d088)
- 2026-12-11 Screen review: done — 38 shots docs/screenshots/contact-sync (1280/360, light/dark), match the confirmed mock; no overflow (424d088)
- 2026-12-11 E2E: done — contact-sync.spec.ts + customer-profile.spec.ts rerun on the final code: 8 passed, 2 skipped (full npm run e2e 209 passed on 424d088) (afb257a)
- 2026-12-11 Screen review: done — 38 shots recaptured on the final code (8 Customer details shots changed), match the confirmed mock; no overflow (afb257a)
- 2026-12-11 Dev Build: done — devbuild-contact-sync-check: ALL PASSED (31) on 67a5f25 after the code-review fixes (67a5f25)
- 2026-12-11 E2E: done — contact-sync.spec.ts + customer-profile.spec.ts on 67a5f25: 8 passed, 2 skipped; full suite 6654 passed, changed-lines coverage 95.2 % (67a5f25)
- 2026-12-11 Screen review: done — 38 shots recaptured on the reviewed code (67a5f25+), match the confirmed mock; no overflow (53f7dba)
