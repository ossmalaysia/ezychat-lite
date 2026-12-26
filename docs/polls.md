# WhatsApp polls

Lasting rules and decisions for polls (core: Lite and Enterprise; EzyChat Cloud follows the same rules in its own
code). Read this before changing polls, and add a decision line when you change a rule.

## What it does

- A poll is a normal WhatsApp poll: a question (255 characters) and 2 to 12 different answers (100 characters each);
  a person chooses one or any number of them (`PollInput`, `POLL_LIMITS` in `packages/shared/src/polls.ts`). It is a
  message of type `poll` whose `body` is the question.
- **Who can send one**: a teammate in a chat they may open (`POST /api/chats/:jid/polls`), an AI agent whose **Polls**
  switch is on, that agent's scheduled task, an AI app over MCP (`create_poll`) and Ask Ezy (it shows a card; the person
  presses Send poll). All go through `messages.sendPoll` and the normal send queue.
- **Votes** are shown in the bubble and under View votes (who chose what). People vote in WhatsApp. A changed or taken
  back vote replaces the earlier one; an older vote never undoes a newer one. Votes that come before their poll wait.
  A person counts once, also when WhatsApp reports them once by phone number and once by LID: the newest vote wins.
- **Sent again**: a poll that WhatsApp refused is sent again under the same id and with the same secret
  (`message_polls.ref`), so votes on either copy open.
- **WhatsApp Safety** checks the question and the answers of a received poll.
- **Votes are quiet**: no unread count, no notification, no AI turn. The AI reads the result the next time it answers.
- **Numbers**: only an adapter with `WaCapabilities.polls` (linked phones). The WhatsApp Business API has no polls: 409
  `polls_unsupported`, no Poll button, and the agent's switch is greyed out.

## AI agents

- `ai_agents.send_polls` (migration 053) is off for every agent. On, the agent gets the tool `create_poll`; its own
  instructions decide when (no fixed behaviour in the prompt).
- `create_poll` only collects (`ai/polls.ts`, at most 3 a turn, the same question once). The polls go out after the
  reply, or alone with `no_reply`. A hand-over, a leak or an answer that is no longer allowed sends none. Try it and
  previews show the poll as text.
- Scheduled tasks can send a poll the same way; nothing else about their rules changes.
- Ask Ezy: `propose_poll` shows the poll and the chat. Send poll sends it as the person; there is no Undo after that
  (409 `poll_sent`). An agent or task proposal can carry `polls: true`: Apply turns the agent's switch on, and Undo
  turns it off again only when that Apply turned it on and no other applied task of the agent needs it. A task edit
  may change only this switch.
- MCP: `create_poll` needs "Can send" and is idempotent per `requestId`; `get_poll_results` needs read access only.

## How votes are opened

WhatsApp encrypts votes with a secret of the poll. Lite's Baileys version does not open them, so the adapter does
(`packages/wa/src/baileys/`), with the secret kept as opaque `WaPoll.ref` in `message_polls.ref`: votes still open after a
restart. Votes are matched by the answer's SHA-256, never by its place in the list. A poll whose answers never reached
EzyChat shows only its question.

## Privacy

Logs and audit hold ids and counts, never the question, the answers or who voted. Results given to an AI name people
as the chat does, never by phone number. Deleting a chat deletes its polls and votes.

## Not built

Voting from inside EzyChat as the linked number, closing a poll, and polls in WhatsApp channels.

## Decision log

- 2026-12-26 (owner): polls "like normal WhatsApp", and agents can create them themselves. Cloud first, then Lite,
  then Enterprise. Also over MCP (create and read results), and in Ask Ezy, which can set up an agent that sends them.
- 2026-12-26: the switch is off by default and votes never start an AI reply, so no install changes its behaviour.
- 2026-12-26: votes do not notify. A poll in a group can get many votes in a minute.
- 2026-12-26: a group turn whose first poll went out counts as answered, so a later failure never sends it twice.
