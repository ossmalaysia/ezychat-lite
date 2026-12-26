# WhatsApp polls: screens (design)

Lasting rules: [docs/polls.md](../../polls.md). This folder holds the HTML mock of the screens, confirmed by
the owner on 2026-12-26 and built in the web app.

## Baseline

A clone of the latest owner-confirmed mock, **google-contacts** (`docs/features/google-contacts/mock/`, confirmed
2026-12-11, git revision `b2ad873807012a2dd221e9080a741cafee30ff81`: the index names `26c863dc`, a branch commit that
the squash merge of PR #466 left out of `main`). Retention: six counted folders, so mcp-for-members (oldest, order 52)
is removed (its lasting design is `docs/mcp-for-members.md`; mock: `git show 68cdfe8:docs/features/mcp-for-members/`).

Production screens reused: `inbox/MessageBubble.tsx`, `inbox/Composer.tsx` (the row with Quick replies), `ResponsiveDialog`,
`Progress`, the agent page cards, and the Ask Ezy setup cards. The same feature is live in EzyChat Cloud.

## Changed or added files (mock)

- Added: `polls.ts` (demo polls, demo votes 1.5 s apart after a poll is sent, stand-in Ask Ezy actions),
  `src/inbox/{PollCard,PollDialog}.tsx`, `src/mock/polls.ts`, `src/admin/{AgentPollsCard.tsx,scheduled-format.ts}`,
  `src/askezy/{AskEzyPollBlock,AskEzySetupBlocks}.tsx` (the second copied from the app, plus the Polls row), `polls-shots.mjs`.
- Changed: `run.ts`, `proposal.ts`, `seed.ts`, `ask-ezy.ts`, `groups.ts` (seeding no longer waits for cancelled replies),
  `src/api/{queries,socket}.ts`, `src/inbox/{MessageBubble,Composer,Conversation}.tsx`, `src/admin/AgentPage.tsx`,
  `src/askezy/{AskEzyBlocks.tsx,AskEzyPanel.tsx,api.ts}`, `src/mock/scheduledTasks.ts`,
  `src/i18n/locales/{en,ms,zh-CN}/{inbox,admin}.json` (`poll.*`, `askEzy.poll`, `askEzy.setup`, `ai.polls`, and the
  message type names of contact cards and hidden codes that the baseline lacked).

## Screens and states

1. **Poll in a chat**: question, "Select one" or "Select one or more", each answer with its votes and a bar (the longest
   bar is the answer with the most votes), View votes; "No votes yet"; long texts wrap; sent by a teammate, an AI
   agent, a scheduled task or a group member. The chat list shows "[Poll] question".
2. **View votes**: every answer with the people who chose it (dialog; a sheet on phones).
3. **Create poll**: the Poll button beside Quick replies. Question, two answers and a new empty row as you type (up to 12),
   Allow several answers (on, as in WhatsApp), the repeated-answer error, Send poll greyed out until it is complete.
4. **Agent page, Polls card**: off, on with an example instruction, greyed out on a WhatsApp Business API number.
5. **Business API number**: no Poll button.
6. **Ask Ezy**: the poll card (nothing is sent until Send poll), sent with Open the chat, and a scheduled task card with
   the Polls row and the poll as text.

Run: `npx tsx --conditions=ezychat-source docs/features/whatsapp-polls/mock/run.ts --fake-wa`, open
`http://localhost:7489/`, sign in as `aisyah` / `demo-pass-123`, open **Kopi Apong Staff**.
Screenshots: `node docs/features/whatsapp-polls/mock/polls-shots.mjs` → `../screenshots/` (60: 15 states, 1280 and 360 px,
light and dark; no page error, no sideways scroll).

## Screen review (before showing the owner)

Checked against `docs/design-system.md`. Fixed: the bars stopped at two thirds of a wide bubble; "No votes yet" was a
greyed-out button with too little contrast and is now muted text. Malay and Chinese checked at 360 px.

Mock gaps: votes come from the demo, Ask Ezy's answers are scripted, and the agent's switch is kept in the browser.

## Confirmation

Owner (Jazz), 2026-12-26: "Yes, build these screens", after the screenshots of every screen on computer and phone.

Built in `apps/web/src`: `inbox/{PollCard,PollDialog}.tsx`, `admin/AgentPollsCard.tsx`, `askezy/AskEzyPollBlock.tsx`. Where the
app goes further than the mock: "Assigned to X, reply anyway?" comes before the form, a poll that never reached the server
can be sent again, and the new agent and group agent cards of Ask Ezy also show the Polls row.
