# Workbook: fix/updater-safe-rollback

Branch: `fix/updater-safe-rollback` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | skip | bug fix from client logs, no UI | ec563a2 | 2026-12-17 |
| Dev | done | Restore-OldApp: wait for folder processes (no kill), copy old app to <install>.restore, swap by folder renames (undo on failure), in place only after every file opens for writing; service always restarted with the version in place | e9977aa | 2026-12-17 |
| Unit tests | pass | install.test.ts 24 pass (new: waits for a running program, swap leaves no side folder; a held file changes nothing); tsc/eslint clean for updater files | e9977aa | 2026-12-17 |
| E2E | skip | updater helper only, no screen | ec563a2 | 2026-12-17 |
| Dev Build | todo | real update with a held file on a Windows service install | ec563a2 | 2026-12-17 |
| Screen review | skip | no UI change | ec563a2 | 2026-12-17 |

## Log

- 2026-12-17 Dev: done — Restore-OldApp waits for install-folder processes, copies back with retries, removes new-only files last; rollback waits for the service to stop (ec563a2)
- 2026-12-17 Unit tests: pass — install.test.ts 24 pass (2 new: waits for a running program; removes nothing when a copy fails); tsc clean for updater files; eslint clean (ec563a2)
- 2026-12-17 E2E: skip — updater helper only, no screen (ec563a2)
- 2026-12-17 Screen review: skip — no UI change (ec563a2)
- 2026-12-17 Design: skip — bug fix from client logs, no UI (ec563a2)
- 2026-12-17 Dev Build: todo — real update with a held file on a Windows service install (ec563a2)
- 2026-12-17 Dev: done — Restore-OldApp: wait for folder processes (no kill), copy old app to <install>.restore, swap by folder renames (undo on failure), in place only after every file opens for writing; service always restarted with the version in place (e9977aa)
- 2026-12-17 Unit tests: pass — install.test.ts 24 pass (new: waits for a running program, swap leaves no side folder; a held file changes nothing); tsc/eslint clean for updater files (e9977aa)
