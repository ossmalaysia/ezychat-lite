# Workbook: claude/jolly-albattani-zf7zyg

Branch: `claude/jolly-albattani-zf7zyg` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | done | Owner chose both places: added the Status & Service window mock (status-mock, 17 shots) next to the Settings card (42 shots); waiting for mock confirmation | 184f4a1 | 2026-12-03 |
| Dev | done | Nightly updates built: server setting + routes (app and host-only), Windows night runner in the service (feed check, download, publisher signature, SYSTEM task helper, close/reopen windows, one try a night), Settings card, Status & Service block, en/ms/zh-CN | d2180e5 | 2026-12-03 |
| Unit tests | pass | Linux: all 525 files pass; changed-line coverage 95 % (288/303) | 3196770 | 2026-12-03 |
| E2E | pass | npm run e2e: 199 passed, 32 skipped; app-updates spec on desktop/mobile/iphone | 791e008 | 2026-12-03 |
| Dev Build | todo |  |  |  |
| Screen review | todo |  |  |  |

## Log

- 2026-12-03 Design: done — Nightly updates: design.md + mock (Settings → General → App updates, 8 scenarios, 42 shots) waiting for owner confirmation (9dbc338)
- 2026-12-03 Design: done — Owner chose both places: added the Status & Service window mock (status-mock, 17 shots) next to the Settings card (42 shots); waiting for mock confirmation (184f4a1)
- 2026-12-03 Dev: done — Nightly updates built: server setting + routes (app and host-only), Windows night runner in the service (feed check, download, publisher signature, SYSTEM task helper, close/reopen windows, one try a night), Settings card, Status & Service block, en/ms/zh-CN (d2180e5)
- 2026-12-03 Unit tests: pass — Linux: all 525 files pass; changed-line coverage 95 % (288/303) (3196770)
- 2026-12-03 E2E: pass — npm run e2e: 199 passed, 32 skipped; app-updates spec on desktop/mobile/iphone (791e008)
