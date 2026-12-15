# Can manage AI agents (team-member permission)

Lasting rules, review notes and decision log. No HTML mock and no feature folder (owner waiver, decision log).

## Need

An Enterprise customer is the only admin and has inboxes such as Personal, HR and Key accounts. Anchor Sprint
sets up and improves the customer's AI agents (also through MCP) and must never see Personal or HR: no chats,
customers, reports or anything else. Before this, only an admin set up AI agents, and an admin sees every inbox.

## The rule

A team member (`role = 'agent'`, human, `chat_scope = 'all'`) with `users.can_manage_ai = 1` (migration 051)
manages an AI agent **only while the agent's inbox is one they may open** (`ai/agent-access.ts`:
`canOpen(scopeFor(ctx, user), agent.inboxId)`, read on every request). Every other agent, and an agent with no
inbox, answers **404 `agent_not_found`**, the same as an unknown agent. Admins are unchanged. Only admins set
the tick (`PATCH /api/users/:id {canManageAi}`, audit `user.update` with `canManageAi` as it really changed); it
is refused for admins, AI members and members limited to chosen chats, cleared on promotion to admin (a
promotion that also sends the tick succeeds) and when the chat choice becomes "chosen" (audit `user.chat_scope`
with `canManageAi: false`).

## What the tick opens

- App routes (`requireAgentManager` with a fixed `MEMBER_ROUTES` list per route file): the agent list (only
  their agents), one agent's read and save, Closing chats, Business context items, Try it, Edit with AI
  (`routes/ai.ts`); Groups, group chats, Answer direct chats and one group's switch with an agent they manage
  (`routes/ai-groups.ts`); scheduled tasks (`routes/scheduled-tasks.ts`); Dream (`routes/ai-dream.ts`).
- MCP: the token gets `ai:setup` **live** while the tick is on (`api-tokens/service.ts#principalOf`, never
  stored); `mcp/ai-setup.ts#scopeAiSetup` lets every AI setup tool reach only their agents, requires
  `agentId` (no fall back to the agent of inbox 1), hides saved versions of other agents and refuses the
  install-wide AI counts. The admin switch "Members can connect AI assistants" stays the gate for any token.
- Web: an "AI agents" place in the rail and tabs (`auth/manage-ai.ts#useManagesAiAgents`), `/ai-agents` lists
  their agents and `/ai-agents/:agentId` opens the admin's agent page in member mode (`AiMemberPage manager`,
  `agents/ManagedAgents.tsx`), outside the admin-only shell. Member mode reads `GET /ai/agents/:agentId/ai-status`
  (the `AiMemberStatus` shape with this agent's settings and items, only their agents and the connection as a
  state: no sign-in link, error or account) instead of `/ai`, the app's own templates only, and leaves out
  Delete, the inbox choice, the connect card and Settings links, the connector card and edition sections.

## Admin-only (unchanged)

Create, delete or move an agent (`PUT` with another `inboxId` → 403 `agent_inbox_locked`), the agent-less old
routes (`/api/ai`, `/api/ai/documents*`, `/api/ai/try`, `/api/ai/edit`: they mean inbox 1's agent), the AI
connection, keys, models and voice, templates, the phrase list (its routes have no agent in the path), every
connector page, Ask Ezy setup (Ask Ezy decides by `role === 'admin'`), users, roles, inbox access, Reports,
audit and the rest of Settings.

## Review notes (holes that the code closes, each with a test in `test/manage-ai-agents.test.ts`)

- Moving an agent: `AiAgentBody.inboxId` reaches `saveAgent`; a member's save with another `inboxId` is 403.
- The default agent: the agent-less routes and MCP calls without `agentId` fall back to inbox 1's agent, which
  may be an inbox the member cannot open: admin-only routes, and `agentId_required` over MCP.
- Saved versions: `get_ai_setup_version` takes only a version id, so `scopeAiSetup#version` checks the
  version's agent (found during the build; a read-only review before it did not list it).
- Dream sources: a change keeps message ids from the night it was made; after the agent moved inbox they
  belong to the old one. `dreamAdmin#detail` shows only sources of chats the viewer may open now
  (`canOpenChat`, so a chat hidden on Log out shows to nobody, admins too). Found by the code review.
- Existing apps: the tick adds the AI setup tools to the member's apps that are already connected, with no new
  consent page. Intended: the admin grants it with the tick (audited `user.update` `canManageAi`), and the
  member's own approval page never offered AI setup to a member before.
- Not a leak: Dream collects only the agent's inbox (`ai/dream/collect.ts`), scheduled tasks refuse chats of
  other inboxes (`scheduled/service.ts`), Try it sends no customer data, the audit log stays admin-only.
- The agent page's admin reads: `GET /api/ai` holds inbox 1's agent and the connection's sign-in details, so a
  member page never calls it (its own `…/ai-status` instead); the template list, the connector card and the
  Enterprise `agentSections` stay admin-only and are not rendered in member mode.

## Known shared data

`customers/linked.ts` shares a person's name, company, email and address across inboxes. A contact who writes
to an inbox the member cannot open and to theirs shows those fields in the member's chat. This exists for every
team member and is not changed by the tick.

## Decision log

- 2026-12-14: no new role and no rename of Admin ("Owner", "Support" confused the owner); one tick on a team
  member, scoped by the inboxes the admin gives them.
- 2026-12-15: connectors stay admin-only ("allow option to manage agent only").
- 2026-12-15: MCP AI setup is included: Anchor Sprint improves customers' agents through MCP without seeing
  their other inboxes.
- 2026-12-15: owner waived the HTML mock ("implement it, this is less on design"); the screen change is one tick
  in Edit member and a badge in the Members list.
- 2026-12-15: "manage AI agent means configure the AI settings like context and other things": the agent pages
  in the app are part of the feature (same PR), at `/ai-agents` outside the admin shell.
