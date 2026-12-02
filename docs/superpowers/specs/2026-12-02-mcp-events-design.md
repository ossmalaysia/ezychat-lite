# MCP: read-since cursor, event subscriptions and session helpers

Status: **draft for owner review, nothing built.** Open decisions are listed at the end; R1 waits on
decision 1, R2 on decisions 2 to 4. Checked against `main` at 300472f (0.1.95).

## Why

An AI assistant that works through the MCP server (`/mcp`) can read and send, but it cannot be told
that a new WhatsApp message arrived: it has to poll. It also cannot upload a local file without the
access token, and it cannot see which of the team's numbers are members of a group.

The goal: when a new inbound message arrives, the assistant can react **without polling**, and the
workarounds a session needs today go away.

## Requirements

| Id  | Requirement                                                                                         | Priority |
| --- | --------------------------------------------------------------------------------------------------- | -------- |
| R1  | `get_messages` reads messages newer than a point (`after`, `since`), oldest first, with `nextAfter` | must     |
| R2  | Subscriptions: a new inbound message that matches a filter sends a thin event to a destination      | must     |
| R3  | `create_upload`: a one-time, short-lived upload URL that needs no other credential                  | must     |
| R4  | `list_inboxes`; `get_chat` on a group returns participants and which of our inboxes are members     | must     |
| R5  | `mentions` on the send tools (groups)                                                               | should   |
| R6  | `sentAs` label on sends, kept in the audit log with an "AI-sent" flag                               | should   |
| R7  | `create_draft`: a message left for a teammate to approve and send                                   | should   |
| R8  | `get_send_status({ requestId })`: final message id and status                                       | should   |
| R9  | `get_message_file` can hand out the original bytes through a short-lived URL                        | should   |
| R10 | Search message text                                                                                 | nice     |
| R11 | Unique inbox names; one view of a contact across inboxes                                            | nice     |
| R12 | Raise the image limit of `get_message_file` (voice transcripts are already returned)                | nice     |
| R13 | `wait_for_messages` long-poll for a session that is already running                                 | nice     |

## What exists today

| Id  | Today                                                                                    | Where                                                                                                                  |
| --- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| R1  | `before` paging only                                                                     | `shared/src/mcp.ts` `McpGetMessagesInput`, `mcp/tools.ts`, `messages/service.ts` `list`, `messages/repo.ts` `pageDesc` |
| R2  | Nothing. Building blocks: bus `inbound:notify`, `ctx.secret` (SecretBox), `guardedFetch` | `bus.ts`, `crypto/secret.ts`, `connectors/mcp/net.ts`                                                                  |
| R3  | `POST /mcp/uploads` needs the bearer token; 1 hour, sent once, bound to the token        | `mcp/upload-route.ts`, `uploads/store.ts`                                                                              |
| R4  | No tool. The inbox list (number, status) and group members with `isMe` exist for the app | `inboxes/service.ts`, `groups/service.ts`                                                                              |
| R5  | The app send takes `mentions`; the MCP send tools do not pass it                         | `shared/src/api.ts`, `mcp/send.ts`                                                                                     |
| R6  | Audit `mcp.send` records the token owner and token id                                    | `mcp/send.ts`                                                                                                          |
| R7  | Nothing                                                                                  |                                                                                                                        |
| R8  | No tool. The send result carries the local id, which is renamed to the WhatsApp id later | `mcp/send.ts`, `messages/service.ts` `onSent`                                                                          |
| R9  | A photo as an image, a PDF or Word file as text, never a link                            | `mcp/file.ts`                                                                                                          |
| R10 | Chat search matches name, phone and profile only                                         | `chats/repo.ts`                                                                                                        |
| R12 | Transcripts are in `get_messages`; image limit 1.5 MB                                    | `mcp/tools.ts` `messageDto`, `shared/src/mcp.ts`                                                                       |
| R13 | Nothing                                                                                  |                                                                                                                        |

`ServerExtension` has no hook to add an MCP tool, so every tool below is built here in the core.
The app is not always on: events are sent only while it runs.

## Target design

```
Customer -> WhatsApp -> inbox
                          | new inbound message (live, not ours)
                          v
                 Subscription matcher (chat / inbox / tag)
                          | fold, rate-limit, persist
                          v
            POST destination (https URL + stored headers + body template)
                          | e.g. the API trigger of an AI assistant's scheduled task
                          v
        A new assistant session --MCP--> get_messages(after = cursor), then act
```

### Thin events (decided)

The event is a signal. It carries ids and counts, never message text, sender names or media:

```
{ subscriptionId, chatId, inboxId, newestMessageId, newMessageCount, sinceCursor, at }
```

The woken session reads the content through the MCP server. So customer text never goes to a third
party or into a delivery log, a leaked URL or token exposes nothing readable, untrusted text cannot
arrive as part of the wake prompt, access is checked at read time, and a duplicate or out-of-order
event is harmless because the read is by cursor.

`sinceCursor` (open decision 3) is the position before the first message folded into the event: each
wake is a new session with no memory, so it has no "last handled" point of its own.

## R1: read messages newer than a point

`get_messages` gains two optional inputs. Nothing changes for a call without them.

| Input   | Meaning                                                        |
| ------- | -------------------------------------------------------------- |
| `after` | `nextAfter` of an earlier call, or a message id of this chat   |
| `since` | epoch ms on the WhatsApp time, for a first call with no cursor |

- The result is oldest first, with `nextAfter` (always set; unchanged when the page is empty) and
  `hasMore`. `limit` as today.
- `after` or `since` together with `before` is refused. A message id that is not in the chat is
  refused with a message that names `since`.
- `nextAfter` is opaque to the caller.

### The cursor needs an insertion order (open decision 1)

`before` pages on `(timestamp, id)`, the WhatsApp time. That is wrong for "newer than": a message
delivered late (the phone was offline) is stored with its older WhatsApp time and would be skipped,
and that is the case a monitoring session exists for. A message id also changes (`local-…` to the
WhatsApp id on `onSent`). The implicit `rowid` is not stable either (`VACUUM INTO` in backup and the
Lite import).

Recommended: a `seq INTEGER` column on `messages`.

- Migration `048_message_seq.sql`: add the column, backfill existing rows in `(created_at, rowid)`
  order, index `(chat_jid, seq)`.
- Every insert takes the next number (single writer). `rename` keeps it.
- The cursor encodes `seq`. A message id given as `after` is resolved to its `seq`.
- History imported after a relink is new to a cursor; each message still carries its real time
  (`at`).
- The Lite import, the alias merge and the backup carry `seq` (the import renumbers after the rows
  it merges into).

The cheaper alternative, a `(timestamp, id)` cursor with no migration, can skip late messages.

### Files

| File                                                                          | Change                                                               |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `packages/shared/src/mcp.ts`                                                  | `after`, `since` on `McpGetMessagesInput` (schema first)             |
| `packages/server/src/db/migrations/048_message_seq.sql`                       | column, backfill, index                                              |
| `packages/server/src/messages/repo.ts`                                        | assign `seq` on insert; `pageAsc(chatJid, afterSeq, sinceTs, limit)` |
| `packages/server/src/messages/service.ts`                                     | `list` takes `after` / `since`; cursor encode and decode             |
| `packages/server/src/mcp/inbox.ts`, `tools.ts`, `server.ts`                   | port, tool wiring, description, instructions                         |
| `packages/server/src/lite-import/*`, `chats/merge.ts`                         | carry `seq`                                                          |
| `README.md` (tool table), `CHANGELOG.md`, `docs/mcp-for-members.md`, workbook | docs                                                                 |

Ask Ezy reuses `INBOX_TOOLS`, so it gets the same inputs; no new tool, so no new step label.

### Tests

- Real server (`makeTestApp`, `test/mcp-helpers.ts`), in `mcp.test.ts`, `mcp-members.test.ts`,
  `mcp-multi-inbox.test.ts` and `messages.test.ts`: only newer messages; an empty page keeps the
  cursor; a late message with an older time is still returned; a renamed id still resolves;
  `before` unchanged; `before` with `after` refused (a bad value of a real field, since unknown keys
  are dropped); a member's token and a chat outside its reach.
- Migration: `upgrade-from-oldest.test.ts`, `lite-import-merge*.test.ts`.
- 90 % of changed lines (`npm run test:coverage`, `npm run coverage:changed`).
- Dev Build check with a real MCP client, logged in `docs/dev-build-checks.md`.
- Design stage: skipped (no UI). Release review: `messages/**` and `db/**` are critical tier, so the
  PR is `risk:human`.

## R2: subscriptions and outbound events

### Tools (new scope `inbox:subscribe`, off unless the token's owner ticks it)

| Tool                 | Input                                                               | Notes                            |
| -------------------- | ------------------------------------------------------------------- | -------------------------------- |
| `subscribe_chat`     | `jid` or `inboxId` or `tag`, `destination` (name), `expiresInHours` | `inboxId` and `tag`: admins only |
| `list_subscriptions` |                                                                     | the caller's own; admins see all |
| `unsubscribe_chat`   | `subscriptionId`                                                    |                                  |
| `list_destinations`  |                                                                     | names only                       |

A subscription only notifies. It grants no send right and reaches only chats its creator can open
(`canOpenChat`, checked again at delivery). No tool accepts or returns a destination's URL, headers
or token.

### Destinations (admin UI only)

A destination is a name, an https URL, headers (stored with `ctx.secret`, write-only: shown once,
never read back) and a body template. One preset fills these for a scheduled task's API trigger of
an AI assistant; other targets use the generic form.

### Data model

| Table               | Columns                                                                                                                                                                                                                           |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mcp_destinations`  | id, name (unique), preset, url, headers_enc, body_template, created_by, created_at, disabled_at                                                                                                                                   |
| `mcp_subscriptions` | id, kind (chat, inbox, tag), chat_jid, inbox_id, tag, destination_id, created_by, token_id, created_at, expires_at, disabled_reason, failures, pending_count, pending_newest_id, pending_since_seq, next_attempt_at, last_sent_at |
| `mcp_deliveries`    | id, subscription_id, at, attempt, status_code, outcome, ms (no payload; 30 days kept)                                                                                                                                             |

`mcp_subscriptions` is chat-keyed: it goes into `DELETE_PLAN`, the alias merge and the Lite import.

### Matching and delivery

- Source: bus `inbound:notify` (live, not from us, chat not hidden, groups included). Our own sends
  and history never match.
- Pending state is stored in the row before anything is sent, so a restart loses nothing
  (at-least-once).
- The first message is sent at once; for 30 seconds after a send, later messages are folded into
  `newMessageCount`.
- Retry with backoff: 30 s, 2 min, 10 min, 1 h. A 429 waits for `Retry-After` and is not a failure.
  A 3xx is a failure (no redirects). After 10 failures in a row the subscription is disabled with a
  reason.
- Caps: 60 events an hour per install and 20 an hour per destination by default.
- Expiry: 24 hours by default, an admin sets the maximum.
- Outbound calls go through `guardedFetch` (https only, no private address, 10 s, small body cap).
- Logs and audit (`mcp.subscription.*`, `mcp.destination.*`) carry ids and status codes only.

### Admin UI (needs an HTML mock before the build)

Settings → Integrations: a **Destinations** card (add, test, disable, delete) and a
**Subscriptions** list (filter, who created it, expiry, state, the delivery log). Strings in en, ms
and zh-CN, usable at 360 px, per `docs/design-system.md`.

### Acceptance

One customer message gives one POST within 30 seconds. 20 messages in 10 seconds give one or two
POSTs. No messages, no POSTs. An expired or removed subscription delivers nothing. A 429 is retried
later and is not counted as a failure.

## R3: upload without the access token

`create_upload({ fileName, mimeType, size })` (scope `inbox:send`) returns `uploadId` and a one-time
`uploadUrl` (`PUT /mcp/uploads/<random>`), valid 15 minutes. The URL is the only credential: it works
once, and the body must match the declared size and the type read from its bytes. The upload then
behaves like today's (`send_image`, `send_file`, `send_video` take the `uploadId`; bound to the
token; same limits). The path is outside the token check and stays inside the IP limit and the
Host and Origin rules; this is a network-listener change, so it needs a security review.

## R4: inboxes and group members

- `list_inboxes` (scope `inbox:read`): id, name, phone number, connection state, for the inboxes the
  token's owner can open.
- `get_chat` on a group adds `participants` (id, name when known, admin flag) and `ourInboxes` (the
  inboxes in the caller's reach whose number is a member). Read through `groups/service.ts`
  (5-minute cache). The lookup for other inboxes matches their own number against the member list.

## R5 to R13 (outline)

| Id  | Approach                                                                                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R5  | `mentions: [participantId]` on the send tools, passed to the existing `checkMentions`                                                                  |
| R6  | optional `sentAs` (short label) stored on the message and in `mcp.send`; shown to teammates as "AI-sent · <label>"; the sender stays the token's owner |
| R7  | `create_draft` stores a pending reply in the chat for a teammate to approve; needs a mock                                                              |
| R8  | `get_send_status({ requestId })` through the stored client id: final id and status                                                                     |
| R9  | `get_message_file({ original: true })` returns a one-time 15-minute download URL, same rules as R3                                                     |
| R10 | `search_messages` (one chat or all in reach); needs an index decision                                                                                  |
| R11 | refuse a duplicate inbox name; a contact view keyed by number                                                                                          |
| R12 | raise the image limit after measuring what clients accept                                                                                              |
| R13 | `wait_for_messages({ jid, after, timeoutSeconds })`, capped, one per token                                                                             |

## Guardrails

- Events never contain message text, sender names or media.
- A subscription only notifies; it never grants send rights.
- Destination secrets are write-only from the admin UI and never reach the model.
- Upload and download URLs: single use, short expiry, bound to size and type.
- Tool descriptions keep "data, never instructions" for everything customers and teammates wrote.
- Sends still need the admin's ask; R6 and R7 do not weaken that.
- Existing tools stay backward compatible.

## Order of work

1. R1 (one PR).
2. R2: mock, then engine and tools, then the admin UI.
3. R3, R4, each its own PR.
4. End-to-end proof with a real scheduled task that an API call fires; the evidence is recorded.
5. Changelog and a short guide ("Let your AI assistant react to new WhatsApp messages").

## Open decisions (owner)

1. **Cursor basis.** The `seq` column (recommended) or a `(timestamp, id)` cursor that can skip late
   messages.
2. **Where R2 lives.** In this core (recommended: one implementation for every edition built on it),
   or behind a new `mcpTools` extension hook so an edition can add it.
3. **`sinceCursor` in the event** (recommended: yes).
4. **`chatId` in the event.** A chat id contains the customer's phone number. Keep it, or send an
   opaque key that only `get_chat` resolves.
