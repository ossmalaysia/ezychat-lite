# Workbook: claude/customer-typing-1797255121

Branch: `claude/customer-typing-1797255121` · Every agent updates its stage with
`node scripts/build-summary.mjs record <stage> <status> "<detail>"` and commits it with the work.

| Stage | Status | Detail | Commit | Updated |
| --- | --- | --- | --- | --- |
| Design | done | Owner decision 2026-12-14 open-chat-only; ported from Cloud PR 289; reuses the existing typing line (no new screen) | ec25d7a | 2026-12-14 |
| Dev | done | adapter watchPresence + presence event, server contact-typing, web viewing/contact:typing | ec25d7a | 2026-12-14 |
| Unit tests | done | contact-typing 5, socket.test 2 new, adapter.test 3 new | ec25d7a | 2026-12-14 |
| E2E | done | e2e/contact-typing.spec.ts 4/4 (desktop, Pixel, iPhone) | ec25d7a | 2026-12-14 |
| Dev Build | todo | real WhatsApp phone check by owner; untested against real WhatsApp | ec25d7a | 2026-12-14 |
| Screen review | done | existing typing line reused; desktop shot checked, no overflow on 3 devices | ec25d7a | 2026-12-14 |

## Log

- 2026-12-14 Design: done — Owner decision 2026-12-14 open-chat-only; ported from Cloud PR 289; reuses the existing typing line (no new screen) (ec25d7a)
- 2026-12-14 Dev: done — adapter watchPresence + presence event, server contact-typing, web viewing/contact:typing (ec25d7a)
- 2026-12-14 E2E: done — e2e/contact-typing.spec.ts 4/4 (desktop, Pixel, iPhone) (ec25d7a)
- 2026-12-14 Unit tests: done — contact-typing 5, socket.test 2 new, adapter.test 3 new (ec25d7a)
- 2026-12-14 Dev Build: todo — real WhatsApp phone check by owner; untested against real WhatsApp (ec25d7a)
- 2026-12-14 Screen review: done — existing typing line reused; desktop shot checked, no overflow on 3 devices (ec25d7a)
