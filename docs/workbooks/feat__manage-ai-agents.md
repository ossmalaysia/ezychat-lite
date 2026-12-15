# Workbook: feat/manage-ai-agents

Branch: `feat/manage-ai-agents` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | done | Owner waived the HTML mock (2026-12-15); rules in docs/manage-ai-agents.md | bfded17 | 2026-12-14 |
| Dev | done | Server guard + routes, MCP scopeAiSetup, Members tick | bfded17 | 2026-12-14 |
| Unit tests | done | manage-ai-agents.test.ts (13), MemberChats.test.tsx (+3); related server suites green | bfded17 | 2026-12-14 |
| E2E | done | npm run e2e on dba57847: 209 passed, 36 skipped, 1 failed (push-freshness: no notification on this PC; no push code changed; fails alone too); e2e:electron-links 19/19 earlier | dba57847 | 2026-12-15 |
| Dev Build | done | node e2e/devbuild-manage-ai-check.mjs: 16/16 (member OAuth + real /mcp + app routes); see docs/dev-build-checks.md | 620af09a | 2026-12-14 |
| Screen review | done | 24 shots: Members badge and tick (12) + the member's AI agents list and agent page (12); 1280/360, light/dark; no page errors or overflow; 'Connect the AI below' fixed for members | 0634fc96 | 2026-12-15 |

## Log

- 2026-12-14 Design: done — Owner waived the HTML mock (2026-12-15); rules in docs/manage-ai-agents.md (bfded17)
- 2026-12-14 Dev: done — Server guard + routes, MCP scopeAiSetup, Members tick (bfded17)
- 2026-12-14 Unit tests: done — manage-ai-agents.test.ts (13), MemberChats.test.tsx (+3); related server suites green (bfded17)
- 2026-12-14 E2E: done — npm run e2e: 209 passed, 1 failed (push-freshness: no notification shown on this PC; branch changes no push code; fails alone too), e2e:electron-links 19/19 (d42626d)
- 2026-12-14 Screen review: done — 12 shots (Members badge, Edit member tick off/on; 1280/360, light/dark), no page errors or overflow; badge was missing on phones, fixed (d42626d)
- 2026-12-14 Dev Build: todo — a real MCP client (Claude) as a ticked member on a Dev Build with 2 inboxes: list, read, change only its agent (d42626d)
- 2026-12-14 Screen review: done — 12 shots (Members badge, Edit member tick off/on; 1280/360, light/dark), no page errors or overflow; web unchanged since the shots (620af09a)
- 2026-12-14 Dev Build: done — node e2e/devbuild-manage-ai-check.mjs: 16/16 (member OAuth + real /mcp + app routes); see docs/dev-build-checks.md (620af09a)
- 2026-12-15 E2E: done — npm run e2e on dba57847: 209 passed, 36 skipped, 1 failed (push-freshness: no notification on this PC; no push code changed; fails alone too); e2e:electron-links 19/19 earlier (dba57847)
- 2026-12-15 Screen review: done — 24 shots: Members badge and tick (12) + the member's AI agents list and agent page (12); 1280/360, light/dark; no page errors or overflow; 'Connect the AI below' fixed for members (0634fc96)
