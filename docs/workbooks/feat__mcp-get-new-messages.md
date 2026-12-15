# Workbook: feat/mcp-get-new-messages

Branch: `feat/mcp-get-new-messages` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | skip | MCP-only tool, no UI: no design or mock | 57ece68 | 2026-12-15 |
| Dev | done | get_new_messages tool, MessageService.listSince, repo pageAscAfter | 57ece68 | 2026-12-15 |
| Unit tests | pass | mcp-new-messages.test.ts 10 tests; all mcp-*.test.ts + mcp.test.ts + ask-ezy.test.ts: 245 pass | 57ece68 | 2026-12-15 |
| E2E | skip | MCP-only, no screen change | 57ece68 | 2026-12-15 |
| Dev Build | todo | Run get_new_messages from a real MCP client on a Dev Build | 57ece68 | 2026-12-15 |
| Screen review | skip | No UI change (MCP tool only) | 57ece68 | 2026-12-15 |

## Log

- 2026-12-15 Design: skip — MCP-only tool, no UI: no design or mock (57ece68)
- 2026-12-15 Dev: done — get_new_messages tool, MessageService.listSince, repo pageAscAfter (57ece68)
- 2026-12-15 E2E: skip — MCP-only, no screen change (57ece68)
- 2026-12-15 Unit tests: pass — mcp-new-messages.test.ts 10 tests; all mcp-*.test.ts + mcp.test.ts + ask-ezy.test.ts: 245 pass (57ece68)
- 2026-12-15 Screen review: skip — No UI change (MCP tool only) (57ece68)
- 2026-12-15 Dev Build: todo — Run get_new_messages from a real MCP client on a Dev Build (57ece68)
