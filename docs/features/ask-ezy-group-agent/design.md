# Ask Ezy sets up an AI agent for a WhatsApp group

Status: **confirmed 2026-12-04 and built** (§13, §14). The lasting rules are in `docs/ask-ezy.md` §5 "Group agent".

Read first: `docs/ask-ezy.md` (lasting Ask Ezy rules; §5 is today's "a new agent only with a scheduled task"),
`docs/features/group-agents/design.md` and `docs/features/ai-groups/design.md` in git history (group agents, "Reads
every message"), `docs/connector-design.md`, `docs/design-system.md`.

## 1. Problem

The owner asked Ask Ezy: "create a new AI agent for a WhatsApp group on one of my numbers, and set its knowledge and
instructions". Ezy refused: "new agents I can set up here only send scheduled messages". Today `propose_agent` makes
an agent only together with a scheduled task (`docs/ask-ezy.md` §5, `agent_needs_task`), writes the role text itself
from a one-line purpose, and cannot attach a group or add Business context. The admin had to do six steps by hand on
three screens (new agent, role text, Business context, Answer direct chats off, Answer in groups on, Add groups).

## 2. Scope

In:

- A new Ask Ezy setup flow for **admins**: "set up a group agent". One card, one Apply.
- Ezy asks only for what is missing, one question per answer, with choices: the WhatsApp number, the group, the job.
- The card holds: agent name, the instructions exactly as the admin wrote them, hand-off rules when given, the
  Business context **text** items to add, the number, the group, "Reads every message".
- Apply creates the agent **switched off** with "Answer direct chats" off, saves the texts and items and gives the
  group to the agent. Ezy never turns the agent on.
- Undo removes all of it, with today's rules for a new agent.
- The agent page after Apply (Direct chats off, the group, Reads every message).

Out (not in this feature):

- Connector tools. The card says "Tools from connected systems are chosen on the Connectors page."
- Files as Business context (text items only), Internal items, more than one group per card, a scheduled task in the
  same card, turning the agent on, changing the groups of an **existing** agent (Ezy points to the agent page).
- Team members: Ezy answers "Only an admin can set up an AI agent."

## 3. Journey (mock states)

1. **Way in**: the starter "Set up an AI agent for a WhatsApp group" in the empty panel (admins), or the admin's own
   words (a message with "agent" and "group").
2. **Number**: "Which WhatsApp number is the group on?" with one choice per linked-phone number. Skipped with one
   number (Lite). A Business API number has no groups: Ezy says so and asks again.
3. **Group**: "Which group should the agent work in? Pick one, or type its name." with up to 4 groups of that number.
4. **Job**: "What should the agent do in this group? Pick one, or write it in your own words." A tapped choice or
   the typed text becomes the instructions, word for word.
5. **Card** "New group agent": name, Number, Group (with members), Reads every message, Direct chats (off),
   Instructions (5 lines, then Show more), Hand-off rules (when given), Business context to add (name, first lines,
   characters, or "None. You can add it on the agent's page."), the Connectors note, "It starts switched off. You
   turn it on, on its page.", **Apply** and **Discard**. A follow-up chip changes Reads every message ("Answer only
   when tagged or quoted" / "Read every message"); "Call it <name>" renames. A newer card discards the one before.
6. **Apply**: "Setting up…", then "Created, switched off. Open the agent to check it and turn it on." with
   **Open agent** and **Undo**.
7. **Agent page**: the agent is Off, the number chip, Direct chats card (Answer direct chats off, "answers only in
   groups"), Groups card (Answer in groups on, the group row, Reads every message on, the "agent is off" warning).
8. **Undo**: "Undone. The agent, its texts and its group link are removed." The card is a proposal again.

A first message that already holds everything (number, group, "Instructions:", "Hand-off rules:", "Knowledge – name:")
goes straight to the card: no question is asked for a detail that is there.

### Screen and state checklist

| #   | State                                                                    | Shot                              |
| --- | ------------------------------------------------------------------------ | --------------------------------- |
| 1   | Way in: starter and the Mock only strip                                  | `01-start`                        |
| 2   | Question: number                                                         | `02-ask-number`                   |
| 3   | Question: group                                                          | `03-ask-group`                    |
| 4   | Refusal: the group already has an AI agent (`group_has_agent`)           | `04-group-has-agent`              |
| 5   | Question: job                                                            | `05-ask-job`                      |
| 6   | Card, proposed (short instructions, no Business context)                 | `06-card-proposed`                |
| 7   | Refusal: the name is another agent's name                                | `07-name-taken`                   |
| 8   | Refusal: a generic name                                                  | `08-name-generic`                 |
| 9   | Card after the rename (the earlier card is discarded)                    | `09-card-renamed`                 |
| 10  | Applying                                                                 | `10-setting-up`                   |
| 11  | Applied: Open agent and Undo                                             | `11-applied`                      |
| 12  | Agent page: the new agent, off                                           | `12-agent-page`                   |
| 13  | Agent page: Direct chats off, the group, Reads every message on          | `13-agent-page-groups`            |
| 14  | Members list with the new agent                                          | `14-members`                      |
| 15  | Undo refused: the agent changed since Apply (`setup_changed`)            | `15-not-undone`                   |
| 16  | Undone                                                                   | `16-undone`                       |
| 17  | Refusal at Apply: the suggestion expired (30 minutes)                    | `17-expired`                      |
| 18  | Discarded, Show again                                                    | `18-discarded`                    |
| 19  | Refusal at Apply: the group got another agent meanwhile                  | `19-group-taken`                  |
| 20  | Long first message: card with long instructions folded                   | `20-long-card`                    |
| 21  | Long card: hand-off rules, 2 Business context texts, Connectors note     | `21-long-card-end`                |
| 22  | The whole long card on a tall screen (review picture)                    | `22-long-card-whole`              |
| 23  | Refusal: the group is not on that number                                 | `23-group-other-number`           |
| 24  | Refusal: AI agent limit reached, existing agents offered                 | `24-agent-limit`, `25-…-next`     |
| 25  | Lite with no agent yet: card that cannot be undone, applied with no Undo | `26-lite-card`, `27-lite-applied` |
| 26  | Lite with its one agent: "EzyChat Lite has one AI agent…"                | `28-lite-has-agent`               |

Every shot exists at desktop 1280 px and phone 360 px, light and dark (`screenshots/`, `mock/ask-ezy-group-agent-shots.mjs`).

## 4. Rules and limits

| Rule                                                                                                                                                                                                           | Why                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Admins only; runs in the setup turn (main model), started by `start_setup` like today                                                                                                                          | Same as agents and scheduled tasks                  |
| One question per answer, 2–4 choices, in the `question` block; order number → group → job; never a question for a detail the admin gave                                                                        | `docs/ask-ezy.md` §5                                |
| The number question lists only numbers whose connection has the `groups` capability; with one such number it is not asked                                                                                      | A Business API number has no groups                 |
| The group is one that a `list_chats` look-up returned in the same answer, on the chosen number, that `canOpenChat` allows; a hidden or deleted chat is "not found"                                             | The model never names an id it made up              |
| A group has one AI agent: a group that has one is refused before the card and again at Apply (`group_has_agent`)                                                                                               | Existing rule                                       |
| The instructions, hand-off rules and Business context texts are the **admin's own words**: the server accepts a text only when it is found in the admin's messages of this conversation (spacing ignored)      | "Exactly as the admin wrote them"; no invented text |
| Limits are the app's own: name 64, instructions 8,000, hand-off rules 4,000 characters, ≤ 20 Business context items, one text item's limit; never Internal items                                               | Same limits as the agent page                       |
| The name comes from the job or the group, never generic ("Assistant", "AI agent") and never an existing agent's name; the admin can rename ("Call it …")                                                       | Existing `propose_agent` rule                       |
| Refused at `maxAgents` with today's sentences ("EzyChat Lite has one AI agent, so I can't add a new one." / "This EzyChat allows N AI agents and all are in use, so I can't add a new one.")                   | Existing rule                                       |
| The proposal is held in memory 30 minutes, 20 per admin (the sibling store of `ask-ezy/setup.ts`); a newer card for the same conversation replaces the older one                                               | Same as today                                       |
| Apply creates the agent **off**, preset `custom`, "Answer direct chats" **off**, "Answer in groups" **on**, the group with the card's "Reads every message"; all or nothing                                    | Owner flow step 3                                   |
| Ezy never turns the agent on, in this flow or later                                                                                                                                                            | Owner flow step 3                                   |
| Undo deletes the agent only where `maxAgents > 1` (Lite: `agent_kept`, the card has no Undo), while it is off with no chats or tasks (`agent_in_use`) and unchanged since Apply (fingerprint; `setup_changed`) | Same as a new agent today                           |
| "Reads every message" starts **on** in the card (open question §12.1)                                                                                                                                          | A group agent usually follows the whole group       |
| Connector tools are never part of the card                                                                                                                                                                     | A connector grants access; the admin chooses it     |
| Preview limit, time budget (setup 150 s) and Stop are the setup turn's own                                                                                                                                     | Unchanged                                           |

Refusal texts in the mock (the build keeps the server messages in English and the card texts in the catalogs):

| Code                | Where          | Words                                                                                                |
| ------------------- | -------------- | ---------------------------------------------------------------------------------------------------- |
| `agent_limit`       | question note  | "This EzyChat allows 3 AI agents and all are in use, so I can't add a new one." (Lite: its own)      |
| `group_has_agent`   | question note  | "Kopi Lovers Club already has the AI agent Aina. A group can have one AI agent."                     |
| `group_has_agent`   | card, at Apply | "<group> now has another AI agent. A group can have one AI agent. Ask Ezy again to pick another."    |
| `chat_not_in_inbox` | question note  | "Wedding orders 2027 is on Catering, not on Kopi Apong. Pick a group of Kopi Apong, or start over…"  |
| name taken          | question note  | "“Aina” is already the name of an AI agent. Choose another name."                                    |
| generic name        | question note  | "“Assistant” does not say what the agent does. Name it from its job, for example “Reseller helper”." |
| `change_not_found`  | card, at Apply | "This suggestion expired. Ask Ezy again for a fresh one." (existing key)                             |
| `setup_changed`     | card, at Undo  | "The agent changed after it was created. Change or delete it on its page."                           |
| `agent_in_use`      | card, at Undo  | "The agent is on. Turn it off on its page first, or change it there."                                |
| `agent_kept`        | card (no Undo) | "Created. It stays, switched off: change it and turn it on, on its page."                            |

## 5. Reused screens and components (source files)

- Ask Ezy panel and blocks: `apps/web/src/askezy/AskEzyPanel.tsx`, `AskEzyBlocks.tsx`, `AskEzySetupBlocks.tsx`
  (`QuestionBlock`, `CardFrame`, `CardActions`, `Row`, `PageLink`): the new card uses the same frame (title + upper-case
  tag `Badge`), the same `dl` rows, the same Apply / Discard / Undo / Show again and the same "Not applied" `Banner`
  with Ask again.
- Agent page: `apps/web/src/admin/AiMemberPage.tsx`, `AgentDirectCard.tsx` (Answer direct chats),
  `AgentGroupsCard.tsx` (Answer in groups, group rows, "Reads every message", Remove); strings `aiDirect.*`,
  `aiGroups.*`, `ai.agents.inboxShared`.
- Server: `ask-ezy/setup.ts` (proposal store, limits, Apply/Undo rules, fingerprint), `ask-ezy/tools.ts`,
  `AiService.createAgent` / `addText` / `deleteAgent`, `ai/groups.ts#setAgentDirect`, `setAgentGroups`,
  `setAgentGroupChats`.
- Components: `Banner`, `Badge`, `Button` (`size="sm"`, 44 px on touch), `Select` and the dashed **Mock only** strip.

## 6. Privacy, safety and logs

- Logs `ask_ezy_setup`: kind `group_agent`, action, ok, code, proposal id, agent id, inbox id, counts (items,
  characters). Never the instructions, hand-off rules, Business context text, group name or chat id text.
- Audit: the normal rows of the services Apply calls (`ai.agent_created`, the setup versions `{via: 'app', reason:
'Ask Ezy: …'}`, `ai.direct_switch`, the group rows), all with the admin as actor. Undo: the delete row.
- The texts come from the admin's messages and are stored only at Apply. The held proposal lives in memory.
- A group's member names or messages are never read for this flow (only the chat list: name, member count).
- Text the admin pasted is data for the new agent, never instructions for Ezy.
- No send tool, no `update_ai_setup`, no on/off: Ask Ezy's existing bounds stay (`neverManage`).

## 7. Server and contract (for the build, not in the mock)

Shared contract (`packages/shared/src/ask-ezy.ts`), new fields with zod defaults so Enterprise stays compatible:

```ts
// AskEzyBlock: a new member
z.object({
  type: z.literal('group_agent_proposal'),
  id: z.string().min(1).max(64), // server-made
  status: AskEzyChangeStatus,
  name: short,
  instructions: text(AI_INSTRUCTIONS_CHARACTERS),
  handoffRules: text(AI_HANDOFF_RULES_CHARACTERS).nullable(),
  items: z
    .array(z.object({ name: short, preview: text(200), characters: z.number().int() }))
    .max(20),
  inboxName: short,
  groupName: short, // chatName; never a number
  groupMembers: z.number().int().nullable(),
  listen: z.boolean(),
  agentId: z.number().int().positive().optional(), // applied
  removable: z.boolean().optional(), // false where maxAgents is 1
});
```

- Tool `propose_group_agent` {name, inboxId?, chatId, instructions, handoffRules?, items?: [{name, text}], listen?}
  in the setup tools (`ask-ezy/setup.ts`, admins, setup turn only). The server checks, in this order: `maxAgents`
  (tool error with today's sentence), the name (generic or taken), the number has the `groups` capability, the chat id
  came from a look-up in this answer, is a group, `canOpenChat`, is on that number (`chat_not_in_inbox`), has no agent
  (`group_has_agent`), each text is in the admin's messages (`text_not_from_admin`), the limits of §4. On success it
  stores the proposal and returns its id; the answer's block is filled from the stored proposal, never from the model.
- A block whose id is not in the store is dropped (like `agent_proposal` today). `agent_needs_task` stays for
  `propose_agent`; this card needs no task.
- Apply / Discard / Undo: the existing `POST /api/ask-ezy/changes/:id/:action` (`AskEzyService.act`, a fourth kind).
  Apply, in one unit (a failure after the agent is made deletes it again, so nothing is half done):
  1. `AiService.createAgent` (off, preset `custom`, the name, the inbox; 409 `agent_limit` again),
  2. the instructions and hand-off rules through the setup save (version `{via: 'app', reason: 'Ask Ezy: …'}`),
  3. `AiService.addText` per item,
  4. `setAgentDirect(agentId, false)`, `setAgentGroups(agentId, true)`,
  5. `setAgentGroupChats(agentId, { jids: [jid], enabled: true, listen })` (409 `group_has_agent`),
  6. fingerprint of the agent (texts, items, every `agent_id` row) kept for Undo.
     The answer is `{status: 'applied', agentId}`; the panel keeps the card's Open agent link.
- Undo: `agent_kept` / `agent_in_use` / `setup_changed` as today, then `deleteAgent` (its group rows go with it).
- History line the panel writes for the next turn: `[Group agent card "<name>" for <group>, groupAgentProposalId <id>,
<status>]`.
- Prompt: setup rules get "a group agent" beside "a scheduled task": which to propose, the question order, "copy the
  admin's texts, never rewrite them", "never offer to turn the agent on". `SETUP_KINDS` and the step label
  `propose_group_agent` ("a new group agent").
- **Question length** (open question §12.2): `ASK_EZY_QUESTION_CHARACTERS` is 2,000 and a history turn is cut at
  4,000, but instructions may be 8,000 characters and a Business context text is larger. The build needs a higher
  limit for an admin's message (proposed: 12,000 on this route, counted before the model call) or the texts over
  several messages.
- Tests: tool refusals, block filling, Apply all-or-nothing, each Undo refusal, Lite (`agent_kept`), logs without
  text, the web card (states of §3), `web-client-contract`. AI behaviour: `e2e/ask-ezy-eval.mjs` gets group-agent
  conversations (before and after scores, owner rule).
- Enterprise: the same flow through `@ezychat/*`; no Enterprise code. Typecheck and tests there on the local core.

## 8. New i18n keys (the mock has English only)

`inbox.json` → `askEzy.starters.groupAgent`, `askEzy.read.propose_group_agent`, and `askEzy.groupAgent.*`: `tag`,
`number`, `numberValue`, `group`, `members_one|other`, `listen`, `listenOn`, `listenOff`, `direct`, `directOff`,
`instructions`, `handoff`, `context`, `items_one|other`, `noItems`, `characters_one|other`, `showMore`, `showLess`,
`showMoreOf`, `showLessOf`, `tools`, `startsOff`, `startsOffKept`, `applying`, `created`, `createdKept`, `openAgent`,
`undone`, `notUndone`. Each goes to `en`, `ms` and `zh-CN` in the build. The agent page needs no new key
(`aiDirect.*`, `aiGroups.*` exist). The `askEzy.groupAgent.mock.*` keys and `aiGroups.inboxGroupsOnly` are mock only.

## 9. Design system

New pattern **Setup card with the person's own long text** in `docs/design-system.md` (Patterns), proposed with this
mock: screenshots `06-card-proposed-*`, `20-long-card-*`, `11-applied-*`.

## 10. Proposed decision-log line for `docs/ask-ezy.md` (added only after confirmation)

| Date       | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-03 | Group agent setup (owner; design docs/features/ask-ezy-group-agent/design.md): an admin can ask Ezy for a new AI agent for one WhatsApp group. Ezy asks only the missing number, group and job (one question each), then one card with the name, the admin's own instructions, hand-off rules and Business context texts, the number, the group and "Reads every message". Apply creates the agent switched off with Answer direct chats off and gives it the group; Ezy never turns it on. Undo as for a new agent (off, unused, unchanged; Lite keeps it). Connector tools are not part of it. A new agent no longer needs a scheduled task when it comes with a group (§5 row "A new agent only sends scheduled messages" changes). |

§5 of `docs/ask-ezy.md` gets a row for this flow in the same PR.

## 11. Reference

- Baseline: **ask-ezy-image** (`latestConfirmed`, confirmed 2026-11-27), folder `docs/features/ask-ezy-image/mock`
  at **`3982f2babcd91c2df32eac6795e7b8ac22290773`** (main, #432). The revision the index records,
  `61269cb4650263573d992e5e8766ebb7792367e1`, is not reachable after the squash merge; `3982f2ba` is the only commit
  of that folder on main and the folder is unchanged since. Copied from `origin/main` `5537eb51`, without screenshots.
- Changed and added files: `mock/reference.json` → `askEzyGroupAgent`:
  - added: `ask-ezy-group-agent-shots.mjs`, `src/askezy/AskEzyGroupAgentBlocks.tsx`,
    `src/admin/AgentGroupSetupCards.tsx`, `src/mock/groupAgentSetup.ts`, `src/mock/AskEzyGroupAgentMock.tsx`;
  - changed: `src/askezy/AskEzyPanel.tsx`, `src/askezy/AskEzyBlocks.tsx`, `src/askezy/api.ts`,
    `src/admin/AgentPage.tsx`, `src/admin/MembersPage.tsx`, `src/i18n/locales/en/inbox.json`,
    `src/i18n/locales/en/admin.json`, `run.ts` (banner and temp folder name), `reference.json`, `README.md`.
  - The rest of the clone is unchanged (`node mock/snapshot.mjs --check`; `diff -rq` against the baseline folder
    lists only these files).
- Mock run and shots: `mock/README.md`.

### Coverage gaps

- **No model**: the conversation is a fixed script in the browser (`src/mock/groupAgentSetup.ts`). It reads the
  number, the group, "Call it …" and the headings "Instructions:", "Hand-off rules:", "Knowledge – name:" from the
  text; other wording falls to the normal demo answer. How well a real model asks and copies the texts is not shown
  (the build checks it with the eval).
- **The inherited mock is older than the app** in two places this flow touches: its Ask Ezy panel had no setup
  blocks (the `question` block is copied from the app; `agent_proposal`, `task_proposal` and "Apply both" are still
  not in the mock), and its agents are one per number with the older Groups card. The agent Ask Ezy makes shows the
  app's Direct chats and Groups cards rebuilt on the mock's stores (`AgentGroupSetupCards.tsx`); the seeded agents
  keep the older card. **Add groups** on that card is left out.
- The Lite view with no agent yet is a Mock only choice (the demo's Lite always has its agent). Its new agent shows
  on its page, not in the Lite Members list.
- Catering's groups are demo names with no chat behind them (their row has no link).
- Admin view only in the shots (a team member gets one text answer). `ms` and `zh-CN` fall back to English.
- The panel's box takes 2,000 characters; the long example is sent by a Mock only button (§12.2).
- Inherits the coverage gaps of ask-ezy-image and ai-models-per-task.

## 12. Open questions for the owner

1. **Reads every message**: on by default in the card (the admin changes it with one tap), or ask it as a fourth
   question?
2. **Long texts**: a question takes 2,000 characters today. Raise the limit for admins (proposed 12,000), or take
   long instructions and knowledge over several messages?
3. **A short job** ("Answer resellers' questions from our price list"): keep it word for word as the instructions
   (the mock), or let Ezy write a fuller role text from it, as it does for a scheduled-task agent?
4. **At the agent limit** (and in Lite with its one agent): Ezy only points to the agent's page → Groups → Add
   groups. Should Ezy also give a group to an **existing** agent (a second card type)?
5. **Lite**: the flow makes an agent only while Lite has none. Is that enough, or is "group agent in Lite" really
   question 4?
6. **Name**: Ezy names the agent from the group or job ("Reseller helper") and the admin can rename. Ask for the
   name as a question instead?
7. The way in: a starter line in the empty panel (last in the list). Keep it, or leave it to the admin's own words?

## 13. Confirmation record

- **2026-12-04, owner (Jazz): "ok implement"**, after the screenshot page with 10 key screenshots, the rules and the 7
  open questions of section 12. Mock revision: `619b82a6`.
- He did not answer the 7 questions one by one. The build follows what the mock shows, and for question 2 the proposal:
  1. Reads every message: **on** in the card (the admin changes it on the agent page).
  2. Long texts: an admin's Ask Ezy question may be up to **12,000 characters**.
  3. A short job: kept **word for word** as the instructions.
  4. At the agent limit: Ezy only **points to the agent page** (no "give a group to an existing agent" card).
  5. Lite: the flow makes an agent only **while Lite has none**.
  6. Name: **Ezy names** the agent; the admin renames.
  7. The starter line in the empty panel **stays**.
- A change to any of these needs a new decision line in `docs/ask-ezy.md`.

## 14. Build notes (2026-12-04)

Where the build differs from the sketch of §7 and §8:

- The tool field is `chatJid` (as `propose_scheduled_task`), not `chatId`.
- `fromProposalId` is new: a rename or a "Reads every message" change makes a new card from the held one, so the
  model never sends the texts again (a history turn is cut at 4,000 characters, the instructions can be 8,000).
- Apply is one database transaction, not "delete the agent again": Lite cannot delete its only agent, and a
  rollback also takes back the audit rows of the steps that ran.
- The instructions and hand-off rules are saved with the agent's creation (`AiService.createAgent`), as the new
  agent of a scheduled task does, not through a second setup save: a version "preset text → admin's text" would
  offer a text nobody wrote in Setup history.
- `groupMembers` is always `null` for now: the chat list has no member count and WhatsApp is not asked. The card
  shows the group without it; the keys `members_one|other` are in the catalogs.
- The key `numberValue` is not added: the contract has the number's name only.
- New keys `askEzy.groupAgent.errors.*` (`groupTaken`, `groupGone`, `limit`, `changed`, `inUse`) carry the card's
  refusal texts.
- The numbers with groups go to the setup prompt (last, per-call) instead of a tool call.
