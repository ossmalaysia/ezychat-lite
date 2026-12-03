# Workbook: Ask Ezy: set up a group agent

Branch: `feat/ask-ezy-group-agent` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | done | Confirmed mock docs/features/ask-ezy-group-agent (owner 2026-12-04, ok implement); decisions in design.md 13 | cedb2f5 | 2026-12-03 |
| Dev | done | shared block + 12,000 admin question, server tool/apply/undo, web card, en/ms/zh-CN; review fixes (history cut, discarded card) | cedb2f5 | 2026-12-03 |
| Unit tests | pass | 139 related tests (ask-ezy-group-agent 28, setup, contract, shared, web Ask Ezy, i18n); typecheck all workspaces; ESLint clean | cedb2f5 | 2026-12-03 |
| E2E | pass | Final head: npm run e2e 199 passed, 32 skipped (5.6 min); npm run e2e:electron-links 19/19 screens | 78548c05 | 2026-12-03 |
| Dev Build | pass | Final head, real Ask Ezy on the owner test data, 4 runs (1 by hand, 3 scripted): card in one answer, Apply (agent off, texts word for word, item, group, listen), Undo removes all; test data left with its one agent (docs/dev-build-checks.md) | 78548c05 | 2026-12-03 |
| Screen review | pass | Real app at the final head, Playwright: 360 px light + dark and 1280 px light (plus 1420 px dark by hand), states proposed, applied, undone: no horizontal overflow, no page error, focus moves to the card heading after Apply; compared with the confirmed mock: same layout, two known differences (number name without the phone number, no member count; design.md 14). My own look, not a separate designer review; refusal states and long text only in the mock and unit tests; docs/screenshots not refreshed (captures use the owner test data) | 78548c05 | 2026-12-03 |

## Log

- 2026-12-03 Design: done — Confirmed mock docs/features/ask-ezy-group-agent (owner 2026-12-04, ok implement); decisions in design.md 13 (cedb2f5)
- 2026-12-03 Dev: done — shared block + 12,000 admin question, server tool/apply/undo, web card, en/ms/zh-CN; review fixes (history cut, discarded card) (cedb2f5)
- 2026-12-03 Unit tests: pass — 139 related tests (ask-ezy-group-agent 28, setup, contract, shared, web Ask Ezy, i18n); typecheck all workspaces; ESLint clean (cedb2f5)
- 2026-12-03 E2E: pass — npm run e2e: 199 passed, 32 skipped (6.7 min, at 786ba568; later commits change tests only); npm run e2e:electron-links: 19/19 screens (cedb2f5)
- 2026-12-03 Dev Build: pass — Real Ask Ezy on the owner test data: card in one answer, Apply (agent off, texts word for word, item, group, listen), Undo removes all (docs/dev-build-checks.md) (cedb2f5)
- 2026-12-03 Screen review: todo — Card seen at 1420 px dark in the Dev Build (proposed, applied); 360 px, light and the refusal states not captured from the real app (cedb2f5)
- 2026-12-03 E2E: pass — Final head: npm run e2e 199 passed, 32 skipped (5.6 min); npm run e2e:electron-links 19/19 screens (78548c05)
- 2026-12-03 Dev Build: pass — Final head, real Ask Ezy on the owner test data, 4 runs (1 by hand, 3 scripted): card in one answer, Apply (agent off, texts word for word, item, group, listen), Undo removes all; test data left with its one agent (docs/dev-build-checks.md) (78548c05)
- 2026-12-03 Screen review: pass — Real app at the final head, Playwright: 360 px light + dark and 1280 px light (plus 1420 px dark by hand), states proposed, applied, undone: no horizontal overflow, no page error, focus moves to the card heading after Apply; compared with the confirmed mock: same layout, two known differences (number name without the phone number, no member count; design.md 14). My own look, not a separate designer review; refusal states and long text only in the mock and unit tests; docs/screenshots not refreshed (captures use the owner test data) (78548c05)
