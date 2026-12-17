# Workbook: fix/installer-service-restart

Branch: `fix/installer-service-restart` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | skip | owner bug report | 811ad09 | 2026-12-17 |
| Dev | done | build/installer.nsh: customInit stops a running service (waits 60 s), customInstall starts an installed service; silent installs (update helper) skipped; nsis.include | 811ad09 | 2026-12-17 |
| Unit tests | pass | product.test.ts 45 pass (installer hooks pinned to serviceId, IfSilent guards); both PowerShell commands parsed and dry-run with a missing service: exit 0 | 811ad09 | 2026-12-17 |
| E2E | skip | installer only | 811ad09 | 2026-12-17 |
| Dev Build | todo | build the installer (--dir is not enough: NSIS) and run it by hand over a service install | 811ad09 | 2026-12-17 |
| Screen review | skip | no UI | 811ad09 | 2026-12-17 |

## Log

- 2026-12-17 Dev: done — build/installer.nsh: customInit stops a running service (waits 60 s), customInstall starts an installed service; silent installs (update helper) skipped; nsis.include (811ad09)
- 2026-12-17 Unit tests: pass — product.test.ts 45 pass (installer hooks pinned to serviceId, IfSilent guards); both PowerShell commands parsed and dry-run with a missing service: exit 0 (811ad09)
- 2026-12-17 Dev Build: todo — build the installer (--dir is not enough: NSIS) and run it by hand over a service install (811ad09)
- 2026-12-17 E2E: skip — installer only (811ad09)
- 2026-12-17 Screen review: skip — no UI (811ad09)
- 2026-12-17 Design: skip — owner bug report (811ad09)
