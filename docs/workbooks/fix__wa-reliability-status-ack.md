# Workbook: fix/wa-reliability-status-ack

Branch: `fix/wa-reliability-status-ack` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | skip | No UI. Cause from production logs (Enterprise 2026-12-02..04): 126 of 228 drops are stream:error ack class=status from unacked status stanzas (Baileys rc14, upstream #2858); owner rule: never delete a login | c78c1b3 | 2026-12-04 |
| Dev | done | status-ack + never delete a login (code review 5 fixed) + non-blocking daily backup (db.backup + fs.promises.cp, .tmp then rename) found when a dev build start froze on the startup backup | cf2a371 | 2026-12-04 |
| Unit tests | pass | wa 24 files/298 tests + server 9 files/122 tests pass; wa + server typecheck; eslint/prettier clean | c78c1b3 | 2026-12-04 |
| E2E | todo |  |  |  |
| Dev Build | pass | Real WhatsApp, owner's live Enterprise (3 numbers) via switch-build: status stanzas acked, 0 drops 17:18-17:54 (was a 500 drop per ~50 min); log read directly. Watching continues hourly. | 9e22deb | 2026-12-04 |
| Screen review | skip | No screen changes | c78c1b3 | 2026-12-04 |

## Log

- 2026-12-04 Dev: done — status-ack.ts acks CB:status; AuthStore.archive() replaces wipe/backup/prune; 401 keeps the login in place; Log out/Link again/inbox removal move it aside (c78c1b3)
- 2026-12-04 Design: skip — No UI. Cause from production logs (Enterprise 2026-12-02..04): 126 of 228 drops are stream:error ack class=status from unacked status stanzas (Baileys rc14, upstream #2858); owner rule: never delete a login (c78c1b3)
- 2026-12-04 Design: skip — No UI. Cause from production logs (Enterprise 2026-12-02..04): 126 of 228 drops are stream:error ack class=status from unacked status stanzas (Baileys rc14, upstream #2858); owner rule: never delete a login (c78c1b3)
- 2026-12-04 Unit tests: pass — wa 107 + server inbox 43 pass; wa + server typecheck; eslint/prettier clean (c78c1b3)
- 2026-12-04 Screen review: skip — No screen changes (c78c1b3)
- 2026-12-04 Dev: done — status-ack.ts acks CB:status; AuthStore.archive() replaces wipe/backup/prune; 401 keeps the login (one resume try, then a connect moves it aside for a QR); failed move = WaLoginArchiveError/503, relink links nothing on top; backup + hand-over skip moved-aside copies; code review (5 findings) fixed (c78c1b3)
- 2026-12-04 Unit tests: pass — wa 24 files/298 tests + server 9 files/122 tests pass; wa + server typecheck; eslint/prettier clean (c78c1b3)
- 2026-12-04 Dev: done — status-ack + never delete a login (code review 5 fixed) + non-blocking daily backup (db.backup + fs.promises.cp, .tmp then rename) found when a dev build start froze on the startup backup (cf2a371)
