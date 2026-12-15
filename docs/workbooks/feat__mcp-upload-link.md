# Workbook: feat/mcp-upload-link

Branch: `feat/mcp-upload-link` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | skip | Owner 2026-12-12: no mock, backend-heavy; the link page is a plain server page (no app screen) | 859b2af | 2026-12-12 |
| Dev | done | create_upload_link + /mcp/upload-links/<secret> (one-time, 15 min, hashed secret, no-script page) | 859b2af | 2026-12-12 |
| Unit tests | done | mcp-upload-link.test.ts 14/14; related MCP/token/log tests 224/224; changed lines 95.3 % | 859b2af | 2026-12-12 |
| E2E | pass | npm run e2e on 859b2af8: 209 passed, 36 skipped, 1 failed: push-freshness (notifications) also fails alone on this PC; the branch does not touch push or web, and main CI passes it. The link route has no e2e (no app screen); its route tests cover it | 859b2af8 | 2026-12-12 |
| Dev Build | pass | Owner's live test from claude.ai on the Enterprise Dev Build core.4fba8000 (contains this PR unchanged): create_upload_link, upload to the link, send_file ok; log row 2026-12-13 (real: claude.ai client) | 30c29caf | 2026-12-13 |
| Screen review | skip | No app screen changes; the link page is checked in the Dev Build | 859b2af | 2026-12-12 |

## Log

- 2026-12-12 Design: skip — Owner 2026-12-12: no mock, backend-heavy; the link page is a plain server page (no app screen) (859b2af)
- 2026-12-12 Dev: done — create_upload_link + /mcp/upload-links/<secret> (one-time, 15 min, hashed secret, no-script page) (859b2af)
- 2026-12-12 Unit tests: done — mcp-upload-link.test.ts 14/14; related MCP/token/log tests 224/224; changed lines 95.3 % (859b2af)
- 2026-12-12 Screen review: skip — No app screen changes; the link page is checked in the Dev Build (859b2af)
- 2026-12-12 E2E: pass — npm run e2e on 859b2af8: 209 passed, 36 skipped, 1 failed: push-freshness (notifications) also fails alone on this PC; the branch does not touch push or web, and main CI passes it. The link route has no e2e (no app screen); its route tests cover it (859b2af8)
- 2026-12-12 Dev Build: doing — Enterprise 0.1.47+dev.4c0c8ea.core.30c29caf installed on the owner's PC (port 7440); live route check: a made-up link answers 404 page/JSON upload_link_gone. Waiting: owner's live test from claude.ai (create_upload_link → browser upload → send) (30c29caf)
- 2026-12-13 Dev Build: pass — Owner's live test from claude.ai on the Enterprise Dev Build core.4fba8000 (contains this PR unchanged): create_upload_link, upload to the link, send_file ok; log row 2026-12-13 (real: claude.ai client) (30c29caf)
