# Workbook: OpenAI models after January 2027

Branch: `claude/project-thread-lvhscm` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | skip | No new screen: model names, one hint line and server rules (docs/ai-models.md) | a158581 | 2026-12-26 |
| Dev | done | Current OpenAI models, automatic switch on the shutdown day | a158581 | 2026-12-26 |
| Unit tests | pass | 1,340 AI-related tests, also with the clock at 17 Jan and April 2027; Enterprise on this core: 833 | a43ff8f | 2026-12-26 |
| E2E | pass | Playwright: 220 passed, 38 skipped; Enterprise on this core: 15 passed | a43ff8f | 2026-12-26 |
| Dev Build | pass | Data folder made by 0.1.103 keeps answering after 14 Jan (stand-in OpenAI) | a158581 | 2026-12-26 |
| Screen review | pass | Settings, AI: connection and AI models at 1280 and 360 px (only a test file changed since) | a43ff8f | 2026-12-26 |

## Log

- 2026-12-26 Design: skip — No new screen: model names, one hint line and server rules (docs/ai-models.md) (a158581)
- 2026-12-26 Dev: done — Current OpenAI models, automatic switch on the shutdown day (a158581)
- 2026-12-26 Unit tests: pass — 1,340 AI-related tests, also with the clock at 17 Jan and April 2027; Enterprise on this core: 833 (a158581)
- 2026-12-26 E2E: pass — Playwright: 220 passed, 38 skipped; Enterprise on this core: 15 passed (a158581)
- 2026-12-26 Dev Build: pass — Data folder made by 0.1.103 keeps answering after 14 Jan (stand-in OpenAI) (a158581)
- 2026-12-26 Screen review: pass — Settings, AI: connection and AI models at 1280 and 360 px (a158581)
- 2026-12-26 Unit tests: pass — 1,340 AI-related tests, also with the clock at 17 Jan and April 2027; Enterprise on this core: 833 (a43ff8f)
- 2026-12-26 Screen review: pass — Settings, AI: connection and AI models at 1280 and 360 px (only a test file changed since) (a43ff8f)
- 2026-12-26 E2E: pass — Playwright: 220 passed, 38 skipped; Enterprise on this core: 15 passed (a43ff8f)
