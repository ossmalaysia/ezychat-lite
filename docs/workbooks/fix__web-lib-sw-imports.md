# Workbook: Ship every file the service worker imports in @ezychat/web

Branch: `fix/web-lib-sw-imports` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | skip | Packaging fix, no feature design | cb4492be | 2026-12-10 |
| Dev | done | Service worker sources follow sw.ts's import graph (scripts/sw-sources.mjs); pack contract requires pwa/share-target.ts | cb4492be | 2026-12-10 |
| Unit tests | pass | scripts/sw-sources.test.mjs (5) + pack-contract (21): 26 passed; CI green on Linux, Windows, macOS | cb4492be | 2026-12-10 |
| E2E | pass | npm run e2e on the combined branch 0af976a4 (latest main + #459/#460/#458): 205 passed, 32 skipped; #463 changes only the library build script, not the Lite app | cb4492be | 2026-12-10 |
| Dev Build | pass | Enterprise dev build on core 595936b7 passes; the same branch without #463 (0af976a4) failed with UNRESOLVED_IMPORT ./pwa/share-target (docs/dev-build-checks.md 2026-12-10) | cb4492be | 2026-12-10 |
| Screen review | skip | No screen change: build script only | cb4492be | 2026-12-10 |

## Log

- 2026-12-10 Dev: done — Service worker sources follow sw.ts's import graph (scripts/sw-sources.mjs); pack contract requires pwa/share-target.ts (cb4492be)
- 2026-12-10 Unit tests: pass — scripts/sw-sources.test.mjs (5) + pack-contract (21): 26 passed; CI green on Linux, Windows, macOS (cb4492be)
- 2026-12-10 E2E: pass — npm run e2e on the combined branch 0af976a4 (latest main + #459/#460/#458): 205 passed, 32 skipped; #463 changes only the library build script, not the Lite app (cb4492be)
- 2026-12-10 Dev Build: pass — Enterprise dev build on core 595936b7 passes; the same branch without #463 (0af976a4) failed with UNRESOLVED_IMPORT ./pwa/share-target (docs/dev-build-checks.md 2026-12-10) (cb4492be)
- 2026-12-10 Screen review: skip — No screen change: build script only (cb4492be)
- 2026-12-10 Design: skip — Packaging fix, no feature design (cb4492be)
