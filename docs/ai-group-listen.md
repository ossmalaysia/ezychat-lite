# AI in groups, "Reads every message": no message dropped (design and plan)

Status: **implemented** (2026-12-11, owner "Yes go cursor design"), with the corrections in §7. §3.4 (one turn with
`items` per sender) and the team lines of §3.8 were replaced by §7. This file is the lasting record of how a listening group
("Reads every message", `ai_group_chats.listen`) handles member messages and why. Read it before changing the listen
path in `packages/server/src/ai/service.ts` (`onGroupInbound`, `flushListen`, `groupTurn`) and add a line to the
decision log when a rule changes.

## 1. Requirement (owner)

- The agent reads **every** member message of a listening group (owner, 2026-12-02: "the WhatsApp agent should read
  all WhatsApp group messages").
- **No message is dropped** (owner, 2026-12-03). A reply may come later; a message may never be lost silently.
- First user: Kaki Deco (claims sent to a group as text + photos + PDFs, recorded through Google Sheets "Add rows").

Guarantee this design gives: every live member message posted after Listen was switched on is **handled** by exactly
one successful agent turn (answer or `no_reply`), or, when the AI cannot handle it, by **one visible hand-over** to the
team. Nothing leaves the backlog without one of those two outcomes, across restarts, failures and pauses.

## 2. Today (0.1.96) and where messages drop

Flow: `onGroupInbound` appends the message id to an in-memory batch and restarts an 8 s timer
(`AI_GROUP_LISTEN_WINDOW_MS`); `flushListen` pushes the batch on an in-memory per-group queue; `drainGroup` runs
`groupTurn`, which reads the last `AI_GROUP_CONTEXT_MESSAGES` (20) messages, keeps the batch's ids among them, sends one
model call and one reply quoting the newest message.

| #   | Drop                                                                                              | Where                                                      |
| --- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| 1   | Batch, timer and queue live only in memory: a restart or update loses them                        | `listenBatches`, `listenTimers`, `groupQueues`             |
| 2   | More than 5 waiting batches per group: the rest are discarded (`queue_full`, log only)            | `GROUP_QUEUE_MAX`                                          |
| 3   | Batch keeps 30 ids, but the turn reads only the last 20 chat messages: older ids are cut silently | `AI_GROUP_LISTEN_BATCH_MAX` vs `AI_GROUP_CONTEXT_MESSAGES` |
| 4   | Photos above 3 (10 with Sheets "Add rows") are not given to the model                             | `batchFiles`, `AI_MAX_IMAGES` / `AI_MAX_RECORD_IMAGES`     |
| 5   | Provider failure: the batch becomes an `ai_unavailable` hand-over and is never retried            | `groupTurn` catch                                          |
| 6   | Loop guard, closed reply window, agent off: the batch is skipped, not kept                        | `holdForLoopGuard`, `replyWindowOpen`, `flushListen`       |
| 7   | Several senders in one batch: `GROUP_RULES` answers only the newest message, the rest are context | `prompt.ts` `GROUP_RULES`, `LISTEN_SITUATION`              |
| 8   | Continuous chatter (< 8 s apart) never flushes until the group is quiet                           | timer reset in `onGroupInbound`                            |

Agent instructions cannot fix 1–6 and 8 (they happen before the model is called); they can only soften 7, and conflict
with the fixed core rule while doing so.

## 3. Design

### 3.1 A saved cursor, not an in-memory batch

- Migration: `ai_group_chats` gets `listen_cursor_ts INTEGER` and `listen_cursor_id TEXT` (the last handled member
  message, ordered by `(timestamp, id)`), plus `listen_failures INTEGER NOT NULL DEFAULT 0` and
  `listen_retry_at INTEGER` for the retry state (3.5).
- Switching Listen **on** sets the cursor to "now" (the newest message of the chat): history and messages from before
  the switch are never a backlog. Switching it off, changing the group's agent or turning the AI off for the group
  clears the cursor (same moments `stopGroupTurns` runs today).
- The **backlog** of a group = its member messages after the cursor: `from_me = 0`, not from an AI user, live (not a
  history import), not deleted, not hidden. One SQL read in `ai/groups.ts` (the only SQL for this, like
  `loopGuard`), ordered `(timestamp, id)`.
- The in-memory maps keep only **timers** (when to look next); every decision reads the database. `listenBatches` and
  the per-group listen queue go away, so 1, 2 and 3 cannot happen.

### 3.2 When a turn starts

- **Quiet window** stays: a turn starts `AI_GROUP_LISTEN_WINDOW_MS` (8 s) after the newest backlog message.
- **Maximum wait** (new): a turn starts at the latest `AI_GROUP_LISTEN_MAX_WAIT_MS` (30 s, proposal) after the
  **oldest** backlog message, even if the group keeps talking (fixes 8). Messages that arrive while a turn runs stay in
  the backlog for the next turn.
- **Start-up catch-up**: after `initMessaging` and once the AI connection is ready, every listening group with a
  backlog is scheduled (fixes 1). Same after the access gate reopens, the AI reconnects or the agent is switched on.
- One worker per group (as today: `groupTurns`), at most 3 turns at once across groups (`running`); a group waiting for
  a slot keeps its backlog, nothing is discarded.

### 3.3 Chunks: big backlogs become several turns, never a cut

A turn takes the **oldest** part of the backlog that fits all limits, in order:

- at most `AI_GROUP_LISTEN_BATCH_MAX` (30) messages,
- at most the photo limit (3, or 10 with "Add rows") and the PDF limit of `collectPromptFiles`,
- never splitting one sender's consecutive messages across a photo boundary when it can be avoided (a claim = text +
  photos + PDF stays in one turn).

The batch is read **by id from the database**, not filtered from the last 20 messages (fixes 3). The conversation
context (`groupConversation`) still shows the 20 messages before the chunk's first message, so the model sees what was
said before. A message whose media is still downloading or whose Safety AI check is still running waits (bounded, as
`waitForMedia` today); a High-risk message is a hand-over item, never skipped (fixes 4).

### 3.4 Every sender is handled (fixes 7)

- Prompt contract: `currentSituation.group` for a listen turn carries `items: [{ member, messages: [...] }]` (one entry
  per sender of the chunk, oldest first) instead of one `messageToAnswer`. `GROUP_RULES` / `LISTEN_SITUATION` change to:
  every item is to be handled; reply only where the administrator instructions call for it; otherwise `no_reply` for
  that item.
- Decision schema for listen turns: `replies: [{ member, reply | no_reply | handoff }]`, one per item (zod in
  `packages/shared`). The server checks one decision per item; a missing item is handled as a hand-over, never ignored.
- Sending: **owner decision A (open)**, either
  - **A1 (recommended)** one reply per member that needs one, each quoting that member's newest message (claims are
    confirmed one by one; the group sees who each line is for), or
  - **A2** one combined reply naming each member.
- Sheets / Drive tools keep their own idempotency (`add_sheet_row` never twice for the same message + values, Drive once
  per message), so a retried chunk does not write twice.

### 3.5 The cursor moves only when the chunk is handled (fixes 5 and 6)

- **Success** (every item answered, `no_reply` or handed over): in one transaction, the replies are stored as queued
  outbound messages (the send queue is already persisted) **and** the cursor moves to the chunk's last message. A crash
  before the commit re-runs the chunk; a crash after it sends the stored replies from the queue: no lost and no double
  replies.
- **Provider failure / timeout**: the cursor stays; retry after 1, 5, 15 minutes (`listen_failures`,
  `listen_retry_at`, survives a restart). After the third failure the chunk becomes **one** hand-over ("A team member
  will reply soon." + the `ai:group_handoff` notification, as today) and the cursor moves. A hand-over is visible, so
  nothing is silent.
- **Paused** (loop guard, access gate closed, AI disconnected / expired, agent off, reply window closed on the Business
  API): the cursor stays; the backlog is picked up when the cause clears (3.2 catch-up). A closed Business-API window is
  the one case the AI can never answer: the chunk is handed over (as tag mode does), cursor moves.
- **Group turned off for the AI or Listen switched off**: the backlog is not answered; a team line says how many
  messages were waiting (`ai_tool_used` group line, kind `listen_stopped`, count only).

### 3.6 Backlog age

**Owner decision B (open).** Default (follows "no message dropped"): no age limit, every backlog message is handled. A
chunk whose oldest message is older than 1 hour adds `late: true` to `currentSituation.group` so the reply can say it
comes late. Alternative: after 24 h, hand the old part over in one line instead of answering it.

### 3.7 Loop guard

Today 10 AI messages without a person's message pause a listening group. With per-member replies (A1) one chunk can
produce more than 10. Rule: the guard counts **turns**, not reply messages, in listen mode, and is still broken by any
member's message. A paused group keeps its backlog (3.5).

### 3.8 Visibility (no silent waits)

- Logs (`mod: ai`, ids and counts only, never text): `listen_backlog` {jid, agentId, waiting, oldestAgeMs},
  `listen_chunk` {messages, members, images, pdfs, outcome, ms}, `listen_retry` {attempt}, `listen_handover` {reason,
  count}.
- Team-only chat line when the backlog has waited more than 10 minutes ("AI is catching up: N messages waiting", once
  per wait) and when it clears. Needs a mock (UI rule) before production code.
- `GET /api/ai/agents/:agentId/groups` adds `waiting` per group (zod default 0) for the agent page Groups card.

## 4. What does not change

Tag/quote mode (Listen off) keeps today's queue and limits. Direct chats are untouched. Group turns stay look-ups only
(plus Sheets add row and Drive save), never claim or assign a chat. Logs and audit never carry message text, names or
numbers.

## 5. Plan

| Step | Work                                                                                                                                        | Repo  |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| 0    | Owner decisions A (reply per member vs combined) and B (backlog age)                                                                        | owner |
| 1    | Mock of the two team lines and the `waiting` count on the Groups card, cloned from the latest confirmed mock                                | Lite  |
| 2    | Migration (cursor + retry columns), `ai/groups.ts` backlog read, `upgrade-from-oldest` seed, Lite import copies the switch only (no cursor) | Lite  |
| 3    | Scheduler: quiet window + max wait, start-up / gate / reconnect catch-up, remove in-memory batch and listen queue                           | Lite  |
| 4    | Chunking by count, photos, PDFs, sender runs; batch read by id                                                                              | Lite  |
| 5    | Prompt contract `items` + per-item decision schema (shared zod first), `GROUP_RULES` / `LISTEN_SITUATION` wording                           | Lite  |
| 6    | Cursor commit with the queued replies in one transaction; retry state; hand-over after 3 failures                                           | Lite  |
| 7    | Loop guard counts turns in listen mode; logs; team lines; `waiting` in the groups API and card                                              | Lite  |
| 8    | Release Lite, bump the core in Enterprise, Enterprise typecheck/tests on the new core                                                       | both  |

Tests (unit, fake WhatsApp, mock AI, never a real model): 100 messages in 20 s → every id handled once, in order, over
several chunks; restart mid-backlog → resumes from the cursor, no double reply; provider fails 2× then succeeds → one
answer; fails 3× → one hand-over; 25 photos with "Add rows" → 3 chunks, all photos seen; 3 senders in one chunk → 3
items, 3 decisions; continuous chatter → first turn by 30 s; gate closed for 1 h → backlog handled after reopening;
Listen off with a backlog → `listen_stopped` line; loop guard counts turns. Coverage ≥ 90 % of changed lines.

AI behaviour change, so per AGENTS.md: real-model eval before and after on the owner's test Dev Build (new
`e2e/devbuild-group-listen-eval.mjs`: fixed multi-member claim bursts in en/ms/zh, rule checks = every message handled,
right member named, sheet rows once), then a Dev Build check of a 50-message burst and a restart mid-backlog logged in
`docs/dev-build-checks.md`, the mock e2e round for the screen changes, and the release review.

## 6. Decision log

| Date       | Decision                                                                                                                                                                                                                                               | Why                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| 2026-12-03 | Listening groups drop no message: a saved cursor per group, moved only when a chunk is handled or handed over                                                                                                                                          | Owner: "should not have msg drop"; Kaki Deco claims in groups                                           |
| 2026-12-03 | Agent instructions are not the fix (most drops happen before the model call)                                                                                                                                                                           | Evidence in §2                                                                                          |
| 2026-12-11 | Built after a Kaki Deco burst (11 Dec, 6:13–6:20 PM: 3 screenshots never reached the Studio). Owner decisions: **A1** one reply per member quoting their message; **B** answer up to 24 h, `late` after 1 h, older = one hand-over line with the count | Owner (Jazz), independent review                                                                        |
| 2026-12-11 | **One turn per sender** instead of one turn with `items` per sender: a group write acts only for the batch's single sender (`asker`), so a mixed batch refused every photo                                                                             | `ai/agent/turn-tools.ts` `asker` rule                                                                   |
| 2026-12-11 | A saved **queue of messages** (`ai_group_listen_queue`, one row per waiting message) instead of one cursor per group: per-sender turns handle messages out of order                                                                                    | Per-sender turns                                                                                        |
| 2026-12-11 | Retry model **and tool** failures (`lookup_failed`) after 1 and 5 min; the third failure hands over. A tool that already changed data may run again: the partner dedupes (Kaki Deco Studio: SHA-256 of the image)                                      | Owner review                                                                                            |
| 2026-12-11 | Loop guard in listen mode: an AI answer quoting a member's message is that member's turn, not part of a run, so 11+ members never pause the group                                                                                                      | Owner review                                                                                            |
| 2026-12-11 | No team lines or `waiting` count yet (UI needs a mock first): logs only (`AI group messages` {attempt, late}, `AI group turn retried`, `AI group backlog handed over`, `AI group backlog dropped`)                                                     | AGENTS.md mock rule                                                                                     |
| 2026-12-11 | A pause never drops the backlog: `listeningAgent` asks only whether the group still listens with an agent, never whether the AI can answer now; messages that arrive during a pause are saved too                                                      | Review before the release: a restart in ChatGPT mode, a closed gate or a lost sign-in deleted the queue |

## 7. As built (2026-12-11)

- `onGroupInbound` (listen) saves the message (`enqueueListen`: id, chat, resolved sender, WhatsApp time, received
  time) and arms the group's timer; `drainListen` asks `pickListenWork` (pure) for the next piece of work.
- `pickListenWork`: messages older than 24 h → `expired` (one hand-over, no model call); else the senders in order of
  their oldest waiting message; a sender is due when quiet 8 s, 30 s after their oldest, or at once on a retry; the chunk
  is that sender's oldest messages up to 30 and up to the turn's photo limit (3, 10 with Sheets "Add rows"), at least one.
- The turn reads the chunk **by id** and the 20 messages before it as context; one reply quoting the sender's newest
  message. Outcome `done` removes the rows; `retry` (model failure, tool failure, send failure) sets `attempts` and
  `retry_at`; `paused` (loop guard, AI not ready, gate closed) waits a minute; `aborted` (shutdown, agent change) keeps them.
- Start-up and a sweep every 30 s (inside `drainPending`, only while the gate is open and the AI ready) look at every
  group with a backlog; a group that no longer listens with an agent drops its backlog (logged with the count).
- Tag/quote mode keeps its in-memory queue of 5.
