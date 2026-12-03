# Workbook: AI agent: 8 steps, AI did line, change audit

Branch: `fix/agent-turn-eight-steps` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | done | Owner decisions 2026-12-03 in docs/connector-design.md (last section): 8 steps, AI did line, ai.tool_change audit, 25 s set-up window | 4664a5cf | 2026-12-03 |
| Dev | done | turn.ts, extension-tools.ts, chats/service.ts, providers (120 s turn bound), web EventItem + audit label | 4664a5cf | 2026-12-03 |
| Unit tests | pass | Related suites: 479 tests pass (agent turn, extension tools, groups, AI); typecheck and ESLint clean | 4664a5cf | 2026-12-03 |
| E2E | pass | Final head after merging main: npm run e2e 199 passed, 32 skipped (5.9 min); npm run e2e:electron-links 19/19 screens | 22802c91 | 2026-12-03 |
| Dev Build | pass | Enterprise on a local pack of this core, real Service Portal + real AI, group agent: customer, deal, draft quotation in one turn; AI did line and audit row seen; 3-seat correction after the 25 s window (docs/dev-build-checks.md, 2 rows). NOT re-run after 3a685d57 (120 s bound, audit guard) and 4664a5cf (decision-only retry) | ae356e65 | 2026-12-03 |
| Screen review | todo | AI did chat line seen at 1280 dark in the Dev Build only; 360 px and light not captured | 4664a5cf | 2026-12-03 |

## Log

- 2026-12-03 Design: done — Owner decisions 2026-12-03 in docs/connector-design.md (last section): 8 steps, AI did line, ai.tool_change audit, 25 s set-up window (4664a5cf)
- 2026-12-03 Dev: done — turn.ts, extension-tools.ts, chats/service.ts, providers (120 s turn bound), web EventItem + audit label (4664a5cf)
- 2026-12-03 Unit tests: pass — Related suites: 479 tests pass (agent turn, extension tools, groups, AI); typecheck and ESLint clean (4664a5cf)
- 2026-12-03 E2E: pass — npm run e2e: 196 passed, 32 skipped (6.1 min); npm run e2e:electron-links: 19/19 screens (4664a5cf)
- 2026-12-03 Dev Build: pass — Enterprise on a local pack of this core, real Service Portal + real AI, group agent: customer, deal, draft quotation in one turn; AI did line and audit row seen; 3-seat correction after the 25 s window (docs/dev-build-checks.md, 2 rows). NOT re-run after 3a685d57 (120 s bound, audit guard) and 4664a5cf (decision-only retry) (ae356e65)
- 2026-12-03 Screen review: todo — AI did chat line seen at 1280 dark in the Dev Build only; 360 px and light not captured (4664a5cf)
- 2026-12-03 E2E: pass — Final head after merging main: npm run e2e 199 passed, 32 skipped (5.9 min); npm run e2e:electron-links 19/19 screens (22802c91)
