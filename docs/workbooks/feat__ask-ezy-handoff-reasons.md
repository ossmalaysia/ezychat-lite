# Workbook: feat/ask-ezy-handoff-reasons

Branch: `feat/ask-ezy-handoff-reasons` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | skip | bug fix from the owner's screenshot; no new screen | 2f9ac05 | 2026-12-17 |
| Dev | done | admin Ezy gets ai:setup for get_stats (hand-off reasons); get_stats customers.aiCompletion (shared aiCompletionRate); prompt: follow-ups only for tool data; answer.dropped + panel line (en/ms/zh-CN); layout measured: no overflow (owner screenshot cropped) | 2f9ac05 | 2026-12-17 |
| Unit tests | pass | server ask-ezy* 94 pass + mcp-ai-setup; web askezy 53 + ReportsPage 15 pass | 2f9ac05 | 2026-12-17 |
| E2E | todo | npm run e2e + electron links once at the end | 2f9ac05 | 2026-12-17 |
| Dev Build | todo | real-model Ask Ezy eval before/after on the owner's test build (7491) | 2f9ac05 | 2026-12-17 |
| Screen review | todo | panel line 'Part of this answer could not be shown' at 1280/360, light/dark | 2f9ac05 | 2026-12-17 |

## Log

- 2026-12-17 Design: skip — bug fix from the owner's screenshot; no new screen (2f9ac05)
- 2026-12-17 Dev: done — admin Ezy gets ai:setup for get_stats (hand-off reasons); get_stats customers.aiCompletion (shared aiCompletionRate); prompt: follow-ups only for tool data; answer.dropped + panel line (en/ms/zh-CN); layout measured: no overflow (owner screenshot cropped) (2f9ac05)
- 2026-12-17 Unit tests: pass — server ask-ezy* 94 pass + mcp-ai-setup; web askezy 53 + ReportsPage 15 pass (2f9ac05)
- 2026-12-17 Dev Build: todo — real-model Ask Ezy eval before/after on the owner's test build (7491) (2f9ac05)
- 2026-12-17 E2E: todo — npm run e2e + electron links once at the end (2f9ac05)
- 2026-12-17 Screen review: todo — panel line 'Part of this answer could not be shown' at 1280/360, light/dark (2f9ac05)
