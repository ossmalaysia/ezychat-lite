# Agents page: design

Status: **proposal, not confirmed by the owner**; the phone placement is open (question 1). Created 2026-12-04 (creation order 57). Mock:
[mock/index.html](mock/index.html), run notes in [mock/README.md](mock/README.md), screenshots in
[screenshots/](screenshots/). A navigation and page change in `apps/web` only: no server, database or API change.

## 1. Problem

The Members page lists people and AI agents in one table. They are different things: a person signs in, has a role,
a password and inbox access; an AI agent has a type, a WhatsApp number, Business context and its own long page. With
several agents (Enterprise, group agents, scheduled-task agents) the table is hard to read, "Add AI agent" sits beside
"Add member", and the rail item "Members" lights up while the admin edits an AI agent.

## 2. Owner decisions (2026-12-04)

1. A new **Agents** page lists every AI agent (name, type, on/off, inbox/number, groups: what the Members rows show
   today) with the **Add AI agent** action. The Members page then lists people only.
2. **Agents is the 5th icon of the desktop rail**: Chats, Reports, Ask Ezy, Members, **Agents**; Settings stays at
   the bottom. Admins only, like Members.
3. **On a phone: not settled, open question 1.** The owner answered "a row under Settings (the Settings list at
   `/admin`), like Members", but the brief told him that the phone bar already had 5 tabs. That was wrong: an admin
   has 4 tabs today. His first words were "it will appear as num 5 icon on home". The mock shows both variants.
4. One Agents item for all agents: no rail item per agent and no animal icons (the older idea is replaced).

Everything else about an agent's own page stays as it is.

## 3. Scope

In scope:

- Rail item **Agents** (icon `Headset` from lucide; see question 2), active on `/admin/agents` and on every agent
  page. On phones one of two variants (open question 1): **A, Agents tab**: a 5th bottom tab; **B, under
  Settings**: the row **AI agents** in the Team group of the Settings list, after Members.
- The **AI agents** list page `/admin/agents`.
- The agent page and the new-agent page at `/admin/agents/:agentId` and `/admin/agents/new?preset=`; redirects from
  the old addresses.
- Members page: people only.
- Every in-app link to an agent page moves to the new address (section 7).
- The "App navigation" pattern of `docs/design-system.md` (proposed in the same change).

Out of scope: the content of an agent's page, the AI agent API (`/api/ai/agents*` keeps its paths), limits
(`maxAgents`), Ask Ezy behaviour, the desktop shell, a rail item or icon per agent, a bulk action on agents.

## 4. The screens

### 4.1 Rail and phone

| Where                        | Today                                               | Proposed                                                                                                                                                                                         |
| ---------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Desktop rail (admin)         | Chats · Reports · Ask Ezy · Members; Settings below | Chats · Reports · Ask Ezy · Members · **Agents**; Settings below                                                                                                                                 |
| Desktop rail (team member)   | Chats · Ask Ezy                                     | no change (no Agents)                                                                                                                                                                            |
| Phone tabs (admin)           | Chats · Reports · Ask Ezy · Settings (4 tabs)       | **A:** Chats · Reports · Ask Ezy · **Agents** · Settings (5 tabs); Agents is current on the list and on every agent page, Settings is not. **B:** no change; Settings is current on Agents pages |
| Phone Settings list          | Team: Members, Quick replies                        | **A:** no change (no AI agents row: one way in). **B:** Team: Members, **AI agents**, Quick replies                                                                                              |
| Phone bar on the list        | (no page)                                           | **A:** title "AI agents", no back arrow (a tab's own page). **B:** title "AI agents", back → Settings list (`/admin`)                                                                            |
| Phone bar on an agent page   | title "Members", back → Members                     | both: title "AI agents", back → AI agents (`/admin/agents`)                                                                                                                                      |
| Agent page breadcrumb        | Members › name                                      | AI agents › name                                                                                                                                                                                 |
| Settings side menu (desktop) | not shown on Members and agent pages                | not shown on Agents pages either (a rail place, full width)                                                                                                                                      |

A team member's phone bar (Chats · Ask Ezy · Account) is the same in both variants.

**Five tabs at 360 px (variant A), measured in the mock** (`screenshots/results.json` → `tabs`): each tab is
**70.4 px wide and 61 px high** (bar 360 px less 2 × 4 px side padding, in 5 equal parts; with 4 tabs: 88 px). The
design system asks for a hit area of at least 56 px. No label is cut and none wraps, at the same 12 px font, in the
three app languages: the widest label is "Tanya Ezy" (ms) at 58.5 px, then "Sembang" 54.5 px, "Settings" 47.1 px,
"Ask Ezy" 45.7 px, "Agents" 41.2 px; a tab leaves 66.4 px for its label. No horizontal scroll, light and dark. Five is
the most the design system allows ("Don't add a sixth tab"), so variant A uses the last place in the bar.

The rail label is the short word **Agents**; the page, the phone row and the breadcrumb say **AI agents**, the words
the app already uses ("Add AI agent"). See question 3.

### 4.2 AI agents list (`/admin/agents`)

One row per agent, the columns of today's AI rows in Members plus what the agent answers:

| Column  | Content                                                                                                                                                                              |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Agent   | robot avatar, name (link to the agent page), type under it ("Sales agent", "FAQ agent", "Custom agent")                                                                              |
| Answers | the number's inbox chip (only with 2+ numbers), then "Direct chats", "Direct chats · 2 groups", **Groups only** + "2 groups", "No chats yet", or "No WhatsApp number" (warning tone) |
| Status  | the agent page's pill: On, Off, Needs business context, Needs connection                                                                                                             |
| Added   | date                                                                                                                                                                                 |
| Actions | Edit (opens the agent page); phones: a pencil button on the card                                                                                                                     |

Rules:

- **Add AI agent** (primary button) shows while the edition allows another agent (`agents.length < maxAgents`).
- At the limit with `maxAgents > 1`: no button, one line "This EzyChat allows N AI agents. Delete one to add
  another."
- Lite (`maxAgents` 1) with its agent: no button, the existing upgrade note (`UpgradeNote reason="agents"`), as on
  Members today.
- No agent: the empty state "No AI agent yet" with the primary **Add AI agent** (Lite too).
- The count line "N AI agents". A search box (name, type, number) shows only from 6 agents; Members has search for
  its agent rows today, a list of one or two agents does not need it.
- A long name is cut with "…" on desktop (full name in the tooltip) and wraps on phones.
- New agent: `/admin/agents/new` opens today's new-agent page (starting point, name, save); after Create the address
  is `/admin/agents/<id>`. Delete on an agent page goes back to `/admin/agents`.

### 4.3 Members (`/admin/members`)

People only. The header keeps **Add member**; "Add AI agent", the agent limit line and the Lite agents upgrade note
leave the page. The description becomes "People who can sign in to the team inbox." (the existing
`members.description`). The count line and the search count people only. One muted line under the header says where
the agents went: "AI agents have their own page now. Open AI agents" (see question 5). With one person (the first
admin) the table has one row and the count says "1 of 1 member"; the page is never empty, because the signed-in admin
is always in it.

## 5. Screen and state checklist

Screenshot names are `<desktop|mobile>-<light|dark>-<name>.png`; phones also have `…-rows.png` (the page scrolled to
its title, under the Mock only strips).

| State                                                                         | Mock                               | Screenshot name              |
| ----------------------------------------------------------------------------- | ---------------------------------- | ---------------------------- |
| Rail with Agents, list with two agents (one off, one on, two numbers)         | Enterprise · Two                   | `agents-two`                 |
| Several agents: groups-only agent, long name, no number + no business context | Enterprise · Five                  | `agents-five`                |
| Agent limit reached (no Add, limit line)                                      | Enterprise · At the limit          | `agents-limit`               |
| No agent (empty state, Add AI agent)                                          | Enterprise · None                  | `agents-none`                |
| Lite: one agent, upgrade note, no Add                                         | Lite · Two                         | `agents-lite-one`            |
| Lite: no agent                                                                | Lite · None                        | `agents-lite-none`           |
| Agent page under the Agents item (breadcrumb, phone back)                     | open an agent                      | `agent-page`                 |
| New agent page at the new address (from an old link)                          | `/admin/members/ai/new?preset=faq` | `new-agent`                  |
| Old link lands on the new page                                                | `/admin/members/ai/a1`             | `old-link-agent`             |
| Phone variant B: Settings list with the AI agents row                         | back from the list                 | `settings-list` (mobile)     |
| Phone variant A: Agents list with the 5-tab bar (no back arrow)               | Mock only **Phone: Agents tab**    | `tab-agents-list` (mobile)   |
| Phone variant A: agent page, Agents tab current                               | open an agent                      | `tab-agent-page` (mobile)    |
| Phone variant A: Settings list without the AI agents row                      | Settings tab                       | `tab-settings-list` (mobile) |
| Team member's phone bar (same in both variants)                               | sign in as `daniel`                | `tab-team-member` (mobile)   |
| Members, people only (team)                                                   | `/admin/members`                   | `members-team`               |
| Members with one person                                                       | Mock only "Only you"               | `members-you`                |
| Team member: no Agents item, `/admin/agents` → inbox                          | sign in as `daniel`                | `team-member-rail`           |

Dark keeps `agents-five`, `agents-none`, `agents-lite-one`, `agent-page`, `old-link-agent`, `settings-list` and
`members-team`, and all four variant A shots. The script also checks, by address, the redirects of section 6 and the phone back chain (agent page →
`/admin/agents` → `/admin`), in variant A the tab order, the current tab, the missing back arrow and the missing
Settings row, the size and label fit of every tab (en, ms, zh-CN), page errors and horizontal overflow on every shot (`screenshots/results.json`: 0
problems).

Not drawn (unchanged components, see coverage gaps): loading skeleton, load error, the "Needs connection" pill, the
list in ms and zh-CN.

## 6. Routes and redirects

| Address                                        | Today                                                        | Proposed                                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `/admin/agents`                                | unknown admin path → `/admin`                                | the AI agents list (every edition)                                                                |
| `/admin/agents/new?preset=`                    | (none)                                                       | new-agent page                                                                                    |
| `/admin/agents/:agentId`                       | (none)                                                       | agent page; an id that is not a positive number → `/admin/agents`                                 |
| `/admin/members`                               | people and agents                                            | people only                                                                                       |
| `/admin/members/ai`                            | one agent → its page; none → new; several → `/admin/members` | redirect: one agent → `/admin/agents/<id>`; none → `/admin/agents/new`; several → `/admin/agents` |
| `/admin/members/ai/new?preset=`                | new-agent page                                               | redirect → `/admin/agents/new` with the same query                                                |
| `/admin/members/ai/:agentId`                   | agent page                                                   | redirect → `/admin/agents/:agentId` with the same query and hash                                  |
| `/admin/ext/<name>/…` with `section: 'agents'` | (invalid section)                                            | extension agent sub-page: Agents stays active, phone back → AI agents                             |

All redirects use absolute `/admin/...` paths and `replace` (Back does not loop). `/admin/members/ai` keeps its
meaning "set up the AI agent" (old bookmarks, older editions' links); in-app links with that meaning use
`aiAgentsPath()` (`admin/agent-path.ts`), which returns the same three targets under `/admin/agents`.

## 7. Links that move

Found with `rg "/admin/members/ai" apps/web/src` on `c5c7bb3a`.

| Place (file)                                                                                   | Today                                                                                  | New target                                            |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Chat bubble: the AI agent's name, admins (`inbox/MessageList.tsx`)                             | `/admin/members/ai/<id>` or `/admin/members/ai`                                        | `/admin/agents/<id>` or `aiAgentsPath()`              |
| Group info: the group's agent (`inbox/GroupAiRow.tsx`)                                         | `/admin/members/ai/<id>`                                                               | `/admin/agents/<id>`                                  |
| Reply suggestions "add Business context" (`inbox/ReplySuggestions.tsx`)                        | `/admin/members/ai`                                                                    | `aiAgentsPath()`                                      |
| Getting started card (`inbox/GettingStartedCard.tsx`, via `agent-path.ts`)                     | `aiAgentsPath()` → Members with several                                                | `aiAgentsPath()` → `/admin/agents` with several       |
| Settings → AI "set up the agent" (`admin/AiConnectionSection.tsx`)                             | `aiAgentsPath()`                                                                       | same helper, new targets                              |
| Ask Ezy change card "history / open agent" (`askezy/AskEzyBlocks.tsx`)                         | `/admin/members/ai`                                                                    | `aiAgentsPath()`                                      |
| Ask Ezy setup cards "Open agent" (`askezy/AskEzySetupBlocks.tsx`)                              | `/admin/members/ai/<id>`                                                               | `/admin/agents/<id>`                                  |
| Ask Ezy group agent card "Open agent" (`askezy/AskEzyGroupAgentBlock.tsx`)                     | `/admin/members/ai/<id>`                                                               | `/admin/agents/<id>`                                  |
| Connector pages: the agent link (`admin/connectors/connector-ui.tsx`)                          | `/admin/members/ai/<id>`                                                               | `/admin/agents/<id>`                                  |
| Connector way back `from=agent` / `from=agent:<id>` (`connector-ui.tsx`, `AgentPicker.tsx`)    | back link to `/admin/members/ai/<id>`                                                  | `/admin/agents/<id>`; the `from` values do not change |
| Connector "Add an AI agent" with no agent (`admin/connectors/AgentPicker.tsx`)                 | `/admin/members/ai/new`                                                                | `/admin/agents/new`                                   |
| Drive and GitHub settings "open the agent" (`DriveSettingsCard.tsx`, `GitHubSettingsCard.tsx`) | `/admin/members/ai/<id>`                                                               | `/admin/agents/<id>`                                  |
| Inboxes: the number's agents (`admin/InboxesPage.tsx`)                                         | `/admin/members/ai/<id>`                                                               | `/admin/agents/<id>`                                  |
| Reports "add Business context" (`admin/ReportsPage.tsx`)                                       | `/admin/members/ai`                                                                    | `aiAgentsPath()`                                      |
| Agent page: after Create, after Delete, breadcrumb (`admin/AiMemberPage.tsx`)                  | `/admin/members/ai/<id>`, Members                                                      | `/admin/agents/<id>`, `/admin/agents`                 |
| Members rows of AI agents (`admin/MembersPage.tsx`)                                            | `/admin/members/ai/<id>`                                                               | removed (no AI rows)                                  |
| Send feedback "part of the app" (`components/app/FeedbackDialog.tsx`)                          | `/admin/members/ai` → AI agent                                                         | `/admin/agents` and the old prefix → AI agent         |
| Setup wizard (`setup/SetupWizard.tsx`)                                                         | no link to an agent page (it edits the agent in its own step); its test names the path | check the test only                                   |
| Extension docs (`extensions/types.ts`, `docs/editions-engineer-guide.md`)                      | `/admin/members/ai/<id>`                                                               | `/admin/agents/<id>`                                  |

## 8. What the build changes

`apps/web`:

- `nav/AppNav.tsx`: `Place` gets `'agents'`; `placeOf` returns it for `/admin/agents…`, the old agent addresses and
  an extension route with `section: 'agents'`; the rail gets the item after Members (admins). Phones, by open question
  1: A adds the tab before Settings (admins) and Settings is not current on Agents pages; B keeps the Settings tab
  current for it.
- `admin/AdminLayout.tsx`: `ADMIN_NAV` gets `{ to: 'agents', … }` after `members`; `RAIL_PLACES` gets `'agents'`;
  the phone Settings list puts it in the Team group (variant B only; variant A leaves the row out, and a rail or
  tab place in no group must not fall into "More"); `useAdminPhoneBar` (agent page → AI agents; the list → Settings
  in B, no back arrow in A);
  the three new routes; the old routes become redirects that keep query and hash; `AiAgentRoute` sends a bad id to
  `/admin/agents`.
- New `admin/AgentsPage.tsx` (list). It reads `useAiAgents()` (`AiAgentSummary`: name, preset, enabled, `inboxId`,
  `documentCount`, `answerDirect`, `groupCount`, and `maxAgents`), `useInboxes()` and the AI connection state; the
  Added date comes from the agent's team member (`userId` → `useUsers()`), as the Members row does today. Move
  `aiRowStatus`, the status badge and the inbox cell out of `MembersPage.tsx` into it.
- `admin/MembersPage.tsx`: drop the AI rows and their helpers, "Add AI agent", the limit line and the agents upgrade
  note; filter `kind === 'ai'` users out of the list, the count and the search.
- `admin/agent-path.ts`: new targets; every link of section 7.
- `extensions/types.ts`: `'agents'` joins `WEB_EXTENSION_ADMIN_SECTIONS`; the comments name the new address.
- i18n, in `en`, `ms` and `zh-CN` in the same change. New: `common:appNav.agents`; `admin:agentsPage.title`,
  `.description`, `.back`, `.count_one`, `.count_other`, `.countShown`, `.searchLabel`, `.searchPlaceholder`,
  `.added`, `.columns.agent|answers|status|created|actions`, `.reach.direct|groupsOnly|groups_one|groups_other|none|noNumber`,
  `.limit`, `.empty.title|body|noMatchTitle|noMatchBody`, `.movedHint`, `.movedLink`. Reused: `ai.agents.add`,
  `ai.agents.aiBadge`, `ai.presets.*`, `ai.page.pill.*`, `upgrade.agents`. Removed or changed: `ai.membersDescription`
  (Members uses `members.description`), `ai.agents.limitHint` (replaced by `agentsPage.limit`).

Tests and e2e:

- Unit: `AppNav.test.tsx` (item, order, admins only, active on agent pages), `AdminLayout.test.tsx` (routes, each
  redirect with query, navigation from every admin section, malformed addresses), new `AgentsPage.test.tsx` (each
  state of section 5), `MembersPage.test.tsx` (no AI rows, count), `agent-path.test.ts`, `extensions.test.tsx`
  (`section: 'agents'`), and the tests of every file in section 7.
- `packages/server/test/web-client-contract.test.ts`: no new API call; it must still pass.
- `packages/server/test/feedback-parts.test.ts`: the screen path of an agent page.
- e2e: `e2e/screen-routes.mjs` gets `['admin-agents', '/admin/agents']` and keeps `admin-members-ai` as the redirect
  case; `e2e/responsive.spec.ts` and `e2e/app-navigation.spec.ts` cover the rail item, the phone tab or row (open question 1), the back chain
  and 360 px without horizontal scroll; `e2e/admin.spec.ts`, `ai-member.spec.ts`, `ai-groups.spec.ts`,
  `connectors.spec.ts`, `dream-mode.spec.ts`, `agent-resolution.spec.ts`, `upgrade-enterprise.spec.ts` and the
  `*-screens.mjs` / `template-store-*.mjs` / `marketing-screenshots.mjs` scripts move to the new addresses (one old
  address stays in a test on purpose). `npm run e2e:electron-links` covers the new screen through `screen-routes`.
- Docs: `AGENTS.md` (App navigation and AI agents paragraphs), `docs/design-system.md`, `docs/editions-engineer-guide.md`,
  `CHANGELOG.md`, `docs/screenshots/` (members and ai-member modules).

## 9. EzyChat Enterprise and other editions

Editions consume the published `@ezychat/web`; they get the new rail item, page and redirects with the core version
that carries this change. Nothing breaks without an edition change:

- **Old paths keep working.** Any link an edition builds to `/admin/members/ai…` (own pages, `connectorLinks`,
  emails, docs, bookmarks) lands on the new page through the redirects, with its query.
- **`section: 'members'` stays valid.** An edition's agent sub-page that declares it still renders, but it lights
  **Members** and its phone back goes to Members. The edition should change it to `section: 'agents'` (new value in
  `WEB_EXTENSION_ADMIN_SECTIONS`) when it moves to this core version. An older core rejects `'agents'`, so the change
  goes in the same Enterprise PR as the core pin.
- **`adminNav`** items are Settings side-menu links and are not affected. An extension still cannot add a rail item.
- **`agentSections`** (rows on each agent page) and `useAgentSection()` do not change; only the page's address does.
- **`connectorLinks`** point at connector pages and do not change; a connector page of an edition that links back to
  an agent should use `/admin/agents/<id>`.
- **`ADMIN_NAV`** gets one entry. An edition that reads the exported list (not a public API) sees it.
- Enterprise checks before the release: its typecheck, lint and tests on the local core (`npm run pack:core`), and a
  search of its repo for `/admin/members/ai` and `section: 'members'`.
- `maxAgents` decides the list's Add button and limit line in every edition; the Lite upgrade note shows only where
  the edition gives an upgrade link (`useAppLinks()`), as today.

## 10. Reused from the app

| Reused                                                                      | Source                                                        |
| --------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Rail, tabs, `NavItem`, `placeOf`                                            | `apps/web/src/nav/AppNav.tsx`                                 |
| Settings side menu, phone Settings list, `PhoneBar`, routes                 | `apps/web/src/admin/AdminLayout.tsx`                          |
| AI rows: status pill, type subtitle, inbox chip, Edit                       | `apps/web/src/admin/MembersPage.tsx`                          |
| `PageHeader`, `ResponsiveTable`, `EmptyState`, `SearchField`, `UpgradeNote` | `apps/web/src/components/app`                                 |
| Agent page, new-agent page                                                  | `apps/web/src/admin/AiMemberPage.tsx` (mock: `AgentPage.tsx`) |
| "Set up the AI agent" target                                                | `apps/web/src/admin/agent-path.ts`                            |
| Extension sections                                                          | `apps/web/src/extensions/types.ts`                            |

No new component, token or variant. New pattern text: the "App navigation" proposal in `docs/design-system.md`.

## 11. Baseline and changed files

Baseline: feature **nightly-updates**, `docs/features/nightly-updates/mock/`, mock index `latestConfirmed` revision
`d2180e567ea66c55457163072b5682f221d1b88e`. That commit is not an ancestor of `main` (squash merge); the folder on
`main` `c5c7bb3a` (last changed in `38a02735`) has the same mock content, and the clone was copied from there.
`node mock/snapshot.mjs --check` passes (120 frozen files, 41 inherited files unchanged); the lists are in
`mock/reference.json` → `agentsPage`.

Added (4): `agents-page-shots.mjs`, `shots-lib.mjs`, `src/admin/AgentsPage.tsx`, `src/mock/agentsPage.ts`.

Changed on purpose (25):

- Navigation: `src/nav/AppNav.tsx`, `src/admin/AdminLayout.tsx`.
- Pages: `src/admin/MembersPage.tsx`, `src/admin/AgentPage.tsx` (addresses, redirects, breadcrumb, mock note).
- Links: `src/admin/AiConnectionSection.tsx`, `ConnectorDetailPage.tsx`, `GoogleDrivePage.tsx`, `InboxesPage.tsx`,
  `ReportsPage.tsx`, `src/askezy/AskEzyBlocks.tsx`, `src/components/app/FeedbackDialog.tsx`,
  `src/inbox/GettingStartedCard.tsx`, `GroupAiRow.tsx`, `ReplySuggestions.tsx`.
- Mock data: `src/mock/agents.ts` (demo agents in and out), `src/mock/useAgents.ts` (the "None" list; the server's
  agent is one agent when several share a number).
- Catalogs: `src/i18n/locales/{en,ms,zh-CN}/{admin,common}.json`.
- Tooling and notes: `nightly-updates-shots.mjs` (uses `shots-lib.mjs`, writes to `screenshots/nightly-updates/`),
  `README.md`, `reference.json`.

Everything else is identical to the baseline.

## 12. Coverage gaps

- The mock's agent model is older than the app: its agent page has no Direct chats switch, so "Groups only" and the
  group counts of the three extra demo agents are display data (`src/mock/agentsPage.ts`); Aina's group count is read
  from the mock's groups stand-in. The app has `answerDirect` and `groupCount`.
- In the mock, Ask Ezy's "history" link and the Reports and Reply suggestions links go to the list or a fixed id,
  not through `aiAgentsPath()`; only the Getting started card uses the helper.
- The mock's Mock only strings (strips, old-link note) are English only. The new catalog keys exist in en, ms and
  zh-CN in the mock, but only English was captured.
- Not drawn: loading, load error, "Needs connection", search with no match, more than 5 agents with the search box.
- Extension pages (`section: 'agents'`, `agentSections`) are not in the mock: it has no extension.
- The desktop Electron window is not captured (the web app is the same there).
- Inherited from nightly-updates: its gaps (see the mock index).

## 13. Open questions for the owner

1. **Where is Agents on a phone?** Today an admin's phone bar has **4 tabs** (Chats, Reports, Ask Ezy, Settings);
   the Account tab shows only for a team member, in place of Settings. The owner's earlier answer "under Settings"
   was given on a wrong statement in the brief ("the bar already has 5 tabs") and must be confirmed again.
   - **A, Agents tab:** a 5th tab, Chats · Reports · Ask Ezy · **Agents** · Settings; no row in the Settings list.
     Cost: one more tab on a narrow bar (70.4 px each at 360 px in place of 88 px; measured, nothing is cut), and
     the bar is then full: the design system allows no sixth tab. Gain: one tap, and Agents is a top-level place on
     phones as on desktop.
   - **B, under Settings:** the bar stays at 4 tabs; AI agents is a row of the Settings list. Cost: one more tap
     (Settings, then AI agents), and phone and desktop differ: a top-level place on desktop, a Settings page on
     phones.
   - Recommendation: **A, the Agents tab.** It is what the owner first asked for ("num 5 icon on home"), five tabs fit
     at 360 px in en, ms and zh-CN with the hit area above 56 px, and phone and desktop then have the same places.
     Choose B only to keep the last tab place free for a later feature.
2. **Icon.** Ask Ezy has the robot-in-a-bubble icon and the AI rows use the small robot, so the rail needs another
   shape. The mock uses the **headset** (an agent who answers customers). The other candidate is the sparkles icon,
   but the app uses it for "Edit with AI" and "Upgrade". Recommendation: keep the headset.
3. **Label.** The rail (and the tab of variant A) says **Agents** (the owner's word; short in three languages); the
   page, the Settings row of variant B and the breadcrumb say **AI agents**. The role of a team member is also
   called "Agent" in the role badge. Recommendation: keep "Agents" in the rail and tab and "AI agents" everywhere
   else.
4. **Lite with one agent.** The rail item opens the list (one row and the upgrade note); the agent is one more click.
   The alternative opens the only agent directly. Recommendation: always the list: one rule for every edition, and
   the list shows On/Off at a glance. Links such as Getting started still open the only agent directly.
5. **The line on Members** ("AI agents have their own page now. Open AI agents"). Recommendation: ship it and remove
   it two releases later.
6. **Search.** The list shows a search box only from 6 agents. Recommendation: accept.

## 14. Confirmation record

None. The owner has **not** confirmed this mock. Do not start the production UI before the confirmation is recorded
here and in `docs/features/mock-index.json`.
