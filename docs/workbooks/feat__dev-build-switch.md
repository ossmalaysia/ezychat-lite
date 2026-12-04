# Workbook: feat/dev-build-switch

Branch: `feat/dev-build-switch` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | skip | No UI. Owner design 2026-12-04 (chat); lasting rules docs/dev-builds.md | c78c1b3 | 2026-12-04 |
| Dev | done | dev-build.ps1 (own folder, DEV installer, build.json, Enterprise on local core then npm ci) + switch-build.ps1 (-Build/-Latest/-Rollback/-List, update-helper steps, locked stages, DB copy, schema guard, undo); code review 10 findings fixed | c78c1b3 | 2026-12-04 |
| Unit tests | pass | scripts/switch-build.test.mjs + dev-build.test.mjs 7 pass; -SelfTest OK; -List checked read-only on the owner's PC | c78c1b3 | 2026-12-04 |
| E2E | skip | Scripts only; no app code changed | c78c1b3 | 2026-12-04 |
| Dev Build | doing | Built enterprise-0.1.43-aed7204-core-cf2a3715 (PR #457 core) with dev-build.ps1; the switch waits for the owner's Administrator run | c78c1b3 | 2026-12-04 |
| Screen review | skip | No UI | c78c1b3 | 2026-12-04 |

## Log

- 2026-12-04 Design: skip — No UI. Owner design 2026-12-04 (chat); lasting rules docs/dev-builds.md (c78c1b3)
- 2026-12-04 Dev: done — dev-build.ps1 (own folder, DEV installer, build.json, Enterprise on local core then npm ci) + switch-build.ps1 (-Build/-Latest/-Rollback/-List, update-helper steps, locked stages, DB copy, schema guard, undo); code review 10 findings fixed (c78c1b3)
- 2026-12-04 Unit tests: pass — scripts/switch-build.test.mjs + dev-build.test.mjs 7 pass; -SelfTest OK; -List checked read-only on the owner's PC (c78c1b3)
- 2026-12-04 Screen review: skip — No UI (c78c1b3)
- 2026-12-04 E2E: skip — Scripts only; no app code changed (c78c1b3)
- 2026-12-04 Dev Build: doing — Built enterprise-0.1.43-aed7204-core-cf2a3715 (PR #457 core) with dev-build.ps1; the switch waits for the owner's Administrator run (c78c1b3)
