# Workbook: claude/project-thread-47tuij

Branch: `claude/project-thread-47tuij` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | done | docs/ai-group-listen.md (3 Dec design + 11 Dec decisions A1, B, per-sender turns); server only, no screen change | c8ba6e4 | 2026-12-11 |
| Dev | done | Saved listen queue, one turn per sender, photo chunks, retries, 24 h rule, loop guard | c8ba6e4 | 2026-12-11 |
| Unit tests | pass | Listening-group simulation: real server, fake WhatsApp, scripted model, stub Studio submit (7 scenarios: burst of 3 hosts, 5 photos, Studio time-out saved/not saved, 3 failures hand-over, model down twice, restart with backlog, late and >24 h) all pass | 64f378b | 2026-12-11 |
| E2E | skip | no screen change; the Enterprise e2e screenshot-intake spec passes on this core | c7807a6 | 2026-12-11 |
| Dev Build | pass | Packaged Lite build, real model: `e2e/devbuild-group-listen-check.mjs`, 5 scenarios pass (burst, failed call, partner down, killed app, 50 messages) | c7807a6 | 2026-12-11 |
| Screen review | skip | no screen change | c8ba6e4 | 2026-12-11 |

## Log

- 2026-12-11 Dev: done — Saved listen queue, one turn per sender, photo chunks, retries, 24 h rule, loop guard (c8ba6e4)
- 2026-12-11 Unit tests: pass — ai-group-agents 21, pick 8, related suites pass; changed-lines coverage 91.7 % (c8ba6e4)
- 2026-12-11 Design: done — docs/ai-group-listen.md (3 Dec design + 11 Dec decisions A1, B, per-sender turns); server only, no screen change (c8ba6e4)
- 2026-12-11 Screen review: skip — no screen change (c8ba6e4)
- 2026-12-11 Dev Build: todo — 50-message burst + restart mid-backlog on fake WhatsApp, mock AI (c8ba6e4)
- 2026-12-11 Unit tests: pass — Listening-group simulation: real server, fake WhatsApp, scripted model, stub Studio submit (7 scenarios: burst of 3 hosts, 5 photos, Studio time-out saved/not saved, 3 failures hand-over, model down twice, restart with backlog, late and >24 h) all pass (64f378b)
- 2026-12-11 Dev: fix — a paused AI (restart in ChatGPT mode, closed gate, lost sign-in) no longer drops the queue, 3 tests (c7807a6)
- 2026-12-11 Dev Build: pass — packaged Lite build with the owner's AI sign-in, 5 scenarios (c7807a6)
