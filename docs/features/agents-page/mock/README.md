# Agents page (AI agents out of Members): interactive app proposal

A clone of the owner-confirmed **nightly-updates** reference (the whole app, mock index `latestConfirmed` `d2180e56`,
copied from `main` `c5c7bb3a`) with the **agents-page** proposal on top: AI agents leave the Members page and get
their own **AI agents** page. On desktop **Agents** is the 5th icon of the rail (Chats, Reports, Ask Ezy, Members,
Agents; Settings at the bottom). On a phone the place is an open question, and the mock has both variants: a 5th
bottom tab **Agents**, or a row of the Settings list with the 4 tabs of today. The Members page lists people only. An agent's own page is unchanged, at a new address. Scope, routes, the links that move
and the open questions: [../design.md](../design.md). **Not confirmed by the owner yet.**

```bash
# Ports 7489/7488 by default; MOCK_UI_PORT / MOCK_API_PORT choose others.
npx tsx --conditions=ezychat-source docs/features/agents-page/mock/run.ts --fake-wa
node docs/features/agents-page/mock/agents-page-shots.mjs   # [baseUrl]; PW_CHROMIUM=<chromium> if needed
node docs/features/agents-page/mock/snapshot.mjs --check    # the files that must not differ from the baseline
```

Open `http://localhost:7489/`, sign in as `aisyah` (`demo-pass-123`, admin).

- **Desktop:** press **Agents** in the rail. The list shows each agent's name, type, WhatsApp number (with two or
  more numbers), what it answers (Direct chats, groups, **Groups only**), its status and when it was added. Open an
  agent: the Agents item stays lit, the breadcrumb says **AI agents › name**.
- **Phone (360 px):** the dashed Mock only strip **Phone** (on the AI agents page and at the end of the Settings
  list; `?phone=tab|settings`) picks the variant. **Under Settings** (the start state): **Settings** tab → **AI
  agents** under Team; back goes agent page → AI agents → Settings. **Agents tab:** the bar is Chats · Reports · Ask
  Ezy · Agents · Settings, the Settings list has no AI agents row, the list has no back arrow.
- **Mock only** (dashed strips on the page): **Mock view** Enterprise / Lite; **Demo list** Two (the seeded Aina and
  Sofia) · Five (adds a groups-only agent, a long name and an agent with no number and no business context) · At the
  limit (no Add AI agent, the limit line) · None (the first-agent empty state). Lite + Two shows one agent with the
  upgrade note; Lite + None shows the empty state. `?agents=saved|many|limit|none` in the address sets it too.
- **Old links:** **Open an old link** (or type `/admin/members/ai/a1`, `/admin/members/ai/new?preset=faq`): the page
  opens at `/admin/agents/…` and a dashed note names both addresses (the note is mock only).
- **Members:** people only, the line "AI agents have their own page now." and the Mock only switch **Only you**
  (`?people=you`).
- Sign in as `daniel` (team member): no Members and no Agents in the rail; `/admin/agents` goes back to the inbox.

In the "None" demo list the seeded agents are only hidden; adding an agent shows them again. The extra agents of
"Five" exist only while that list is chosen. Everything below is the inherited nightly-updates README; every inherited
flow still works (agent links now open `/admin/agents/…`; the App updates shots of `nightly-updates-shots.mjs` go to
`../screenshots/nightly-updates/` and share `shots-lib.mjs` with the new script).

---

# Nightly updates: interactive app proposal

A clone of the owner-confirmed **ask-ezy-image** reference (the whole app, as merged to `main` in `3982f2ba`, copied from
`main` `9dbc3381`) with the **nightly-updates** proposal on top: Settings → General → **App updates** lets an admin
turn on "Install updates every night" and pick the hour; the background service then installs the newest official
release with no Windows/macOS prompt and goes back to the old version when the new one does not start. Scope, how it
works and the security review: [../design.md](../design.md).

```bash
npx tsx --conditions=ezychat-source docs/features/nightly-updates/mock/run.ts --fake-wa
node docs/features/nightly-updates/mock/nightly-updates-shots.mjs   # PW_CHROMIUM=<chromium> if needed
```

Open `http://localhost:7489/admin/settings/general`, sign in as `aisyah` (`demo-pass-123`, admin). The **App updates**
card is under the General form. Turn the switch on, pick **Install at**, **Save settings**. The dashed **Mock only**
strip picks "This computer": background service with an update waiting, no background service (switch greyed, how to
turn the service on), not installed, opened from another computer, updated last night, last night failed and went
back, messages still sending, up to date. Nothing is downloaded or installed. The same switch in the desktop
Status & Service window is mocked in [../status-mock/](../status-mock/) (`node docs/features/nightly-updates/status-mock/status-shots.mjs`). Everything below is the inherited
ask-ezy-image README; every inherited flow still works.

---

# Pictures in Ask Ezy: interactive app proposal

A clone of the owner-confirmed **ai-models-per-task** reference (the whole app, as merged to `main` in `02f8a831`,
copied from `main` `f6a9cb11`) with the **ask-ezy-image** proposal on top: a person adds up to 2 pictures (a
screenshot of a chat, a photo) to an Ask Ezy question and asks about them, e.g. "What made this trigger?". Scope,
rules and open questions: [../design.md](../design.md).

```bash
npx tsx --conditions=ezychat-source docs/features/ask-ezy-image/mock/run.ts --fake-wa
node docs/features/ask-ezy-image/mock/ask-ezy-image-shots.mjs   # PW_CHROMIUM=<chromium> if needed; fresh mock
```

Open `http://localhost:7489/`, sign in as `aisyah` (`demo-pass-123`, admin) and open **Ask Ezy** (rail or phone tab).
Add a picture with the picture button beside the box, **Ctrl+V** a screenshot into the box, or drop one on the box.
Thumbnails show above the box with ✕ to remove; a 3rd picture, a GIF/HEIC/PDF or a file over 20 MB (5 MB after
scaling) is refused under the thumbnails. Send: the pictures show in the question bubble (tap for a large view), the
answer explains the hand-over in the screenshot. The dashed **Mock only** strip in the empty panel turns off "Ask Ezy
model reads pictures" (close and reopen the panel: the picture button then shows the note) and makes the answer slow
(to see the sending state; Stop ends it). Nothing is stored and no model is called. Everything below is the inherited
ai-models-per-task README; every inherited flow still works.

---

# AI models per task: interactive app proposal

A clone of the owner-confirmed **live-translate** reference (the whole app, as merged to `main` in `4b112b6`, copied
from `main` `6ff85ef`) with the **ai-models-per-task** proposal on top: Settings → AI → **AI models** picks which AI
model does each job (AI agent replies, Ask Ezy, Translate, Writing help, Background checks), per AI connection. Scope,
inventory and rules: [../design.md](../design.md).

```bash
npx tsx --conditions=ezychat-source docs/features/ai-models-per-task/mock/run.ts --fake-wa
node docs/features/ai-models-per-task/mock/ai-models-shots.mjs   # PW_CHROMIUM=<chromium> if needed; fresh mock
```

Open `http://localhost:7489/admin/settings/ai`, sign in as `aisyah` (`demo-pass-123`, admin). The **AI models** card is
under the AI connection card. Change a row (model, and Thinking for ChatGPT models), **Save settings**, **Use default**.
The dashed **Mock only** strip switches the connection (ChatGPT sign-in, OpenAI API key, Claude API key; each keeps its
own choices) and removes a saved model from the ChatGPT list (Translate on `gpt-5.6-terra` → warning and Fast). The
Reply suggestions card no longer has its model choice. No model is ever called. Everything below is the inherited
live-translate README; every inherited flow still works.

---

# Live translate: interactive app proposal

A clone of the owner-confirmed **app-navigation** reference (the whole app, revision `dc0d5ce6`, copied from `main`
`a09e3a9b`) with the **live-translate** proposal on top: a person reads a chat in **their own language** and replies
in it; EzyChat translates the customer's messages for them and sends their replies in the customer's language after a
**Check before sending**. Scope, rules and open questions: [../design.md](../design.md).

```bash
npx tsx --conditions=ezychat-source docs/features/live-translate/mock/run.ts --fake-wa
node docs/features/live-translate/mock/translate-shots.mjs   # PW_CHROMIUM=<chromium> if needed; fresh mock
```

Open `http://localhost:7489/`, sign in as `aisyah` (`demo-pass-123`, admin, My language = Bahasa Melayu) and open
**Tan Wei Jie** (writes Chinese, mixed with English; Live translate already on): bubbles show Malay with **Translated
from 中文 · Show original**; a mostly-Malay message stays as is (70 % rule); **Show originals** opens all; ⚙ Languages
sets the customer's language (shared with the team), your language, and Turn off. Type a Malay reply, e.g.
`Boleh. Jumlahnya RM1,260.00 termasuk penghantaran. Saya hantar sebut harga hari ini.` and press Enter: **Customer will
get · 中文** shows the translation and the items kept unchanged; **Send**, **Edit translation** or **Send original
instead**. The dashed **Mock only** strip picks the behaviour (Slow, Fails, Daily limit used, No connection, No AI,
Changes a price) and **Customer writes** sends a new Chinese message. **Emily Carter** (English) shows the hint while
off; **Reseller Group Penang** shows a group (each member's language, one outgoing language). Settings → App settings
→ AI → **Live translate** (for everyone, daily limit 200); **Account** (`/account`) → My language and **Send without
preview**. Sign in as `daniel` (off) to see **Written in Bahasa Melayu · Show what was typed**. Translations come from a
fixed phrase table (`live-translate.ts`); other text gets a marked demo translation. Everything below is the inherited app-navigation README; every inherited flow still works.

---

# App navigation (icon rail and bottom tabs): interactive app proposal

A clone of the owner-confirmed **forward-message** reference (the whole app, revision `2549b7af`, which carries
new-chat, partner-role, scheduled-tasks, google-drive and the sql-accounting screens) with the **app-navigation**
proposal on top: people reach Chats, Reports, Ask Ezy, Members and Settings directly, outside Admin. Desktop (768 px and
up) gets a 64 px **icon rail** on every signed-in screen; phones (below 768 px) get **bottom tabs**, hidden inside an
open chat. Ask Ezy (copied from the app) opens from both. Scope, rules and open questions: [../design.md](../design.md).

```bash
npx tsx --conditions=ezychat-source docs/features/app-navigation/mock/run.ts --fake-wa
node docs/features/app-navigation/mock/shots.mjs   # PW_CHROMIUM=<chromium> if needed; fresh mock
```

Open `http://localhost:7489/`, sign in as `aisyah` (`demo-pass-123`, admin). Desktop: the rail shows **Chats** (count of
chats with unread messages), **Reports**, **Ask Ezy** (opens the panel; docked beside the page from 1280 px),
**Members**, and at the bottom **Settings** (the Settings side menu: Quick replies, Connectors, Inboxes, Phone access,
App settings, Audit) and the account photo (account menu). Phone (360 px): tabs **Chats · Reports · Ask Ezy ·
Settings**; Settings opens a list of every admin page plus **Your account**; open a chat and the tabs go away. The red
dot on Settings: the dashed **Mock only** switch at the bottom of the phone Settings list, or add `?attention=1` to any
address (`?attention=0` clears it); on desktop the dotted Settings button opens the numbers page. Sign in as `daniel`
(team member): rail Chats · Ask Ezy and the photo; phone tabs **Chats · Ask Ezy · Account**. `ravi` (limited to chosen
chats) has no Ask Ezy. Ask Ezy answers from a fixed script (`ask-ezy.ts`, no model). `?edition=lite` shows Lite (one
WhatsApp page instead of Inboxes). Everything below is the inherited forward-message README; every inherited flow
still works (the old "Admin" button in the list header, the account photo there and the admin "Back to inbox" moved
into the rail and the tabs).

---

# Forward a message: interactive app proposal

A clone of the owner-confirmed **new-chat** reference (the whole app, revision `e7dc8cfa`, which carries scheduled-tasks,
google-drive and the sql-accounting screens) with the confirmed **partner-role** (limited chat access, `846a09cc`)
files merged in, and the **forward-message** proposal on top: **⋮ → Forward** on a message sends a copy to up to 5
existing chats or groups the user may open, as WhatsApp's "Forwarded", through the normal send queue. Our chat view
shows **Forwarded** / **Forwarded many times** on copies and on customers' forwarded messages. Scope, rules and
decisions: [../design.md](../design.md).

```bash
npx tsx --conditions=ezychat-source docs/features/forward-message/mock/run.ts --fake-wa
node docs/features/forward-message/mock/forward-shots.mjs   # PW_CHROMIUM=<chromium> if needed; fresh mock
```

Open `http://localhost:7489/`, sign in as `aisyah` (`demo-pass-123`), open **Priya Nair**, hover her photo and press
**⋮ → Forward** (on a phone: press and hold the message). Try: search, pick chats in two inboxes, pick 5 (the rest
grey out), **Jason Lim** (Business API, 24-hour window closed: greyed out), the dashed **Mock only** buttons (WhatsApp
offline, Safety locked), Forward → toast → open the other chat to see **Forwarded**. **Jason Lim** and **Nurul Huda**
show customers' forwarded messages; forwarding Nurul's ("Forwarded many times") allows one chat. **The owner's case:** open **Farah Aziz** (Catering) → the event hall video (shown as 70 MB) → Forward to **Priya Nair**
(Online orders, Business API) and **Kopi Apong Staff**: it goes as a file; Mock only adds Slow upload, Upload fails
and Video 120 MB. Sign in as `ravi`
(limited to 3 chosen chats) to see only those. `?edition=lite` shows Lite (one inbox, no inbox chips). Everything
below is the inherited new-chat README; every inherited flow still works.

---

# New chat (message a number that is not in the inbox yet): interactive app proposal

A clone of the owner-confirmed **scheduled-tasks** reference (the whole app, revision `426c2eb7`, which already
carries google-drive and the sql-accounting screens) with the **new-chat** proposal on top: a **New chat** button in the chat list header starts a WhatsApp chat with a phone
number that is not in the inbox yet. A linked phone checks the number is on WhatsApp (with a ban warning) and opens
the chat with the normal composer; a Business API number starts with an approved template, and the chat exists only
once it is sent. Admins can always do it; **Admin → Settings → General → New chats** lets team members do it too
(off by default) and sets **New chats per day, per WhatsApp number** (default 20, 0 = no limit; confirmed
2026-11-06). Scope, rules and decisions: [../design.md](../design.md).

```bash
npx tsx --conditions=ezychat-source docs/features/new-chat/mock/run.ts --fake-wa
node docs/features/new-chat/mock/new-chat-shots.mjs   # PW_CHROMIUM=<chromium> if needed; fresh mock
```

Open `http://localhost:7489/`, sign in as `aisyah` (`demo-pass-123`), click **New** next to the Inbox title. Try:
`012-345 6789` style numbers, `12345` (invalid), a number ending in **0** (not on WhatsApp), `012-555 0142` (already a
chat → Open chat), **Send from → Online orders** (Business API: choose a template, fill the variables, Send
template), and the dashed **Mock only** buttons (WhatsApp offline, Daily limit, Template fails). Sign in as `daniel`
for a team member: no button until an admin switches **Team members can start new chats** on and saves.
`?edition=lite` shows Lite (one inbox, no Send from). Everything below is the inherited scheduled-tasks README; every inherited flow still works.

---

# Scheduled tasks for AI agents: interactive app proposal

A clone of the owner-confirmed **google-drive** reference (the whole app, revision `442b6317`, with the confirmed
**sql-accounting** screens merged in) with the **scheduled-tasks** proposal on top: each AI agent page gets a
**Scheduled tasks** card. A task sends one message from the agent at a set time (Every day / Weekdays / Chosen days,
business time zone) to one existing chat or group of its inbox, following a plain-words instruction; it may send
nothing when there is nothing to tell. Scope, guards, tables and routes: [../design.md](../design.md).

```bash
npx tsx --conditions=ezychat-source docs/features/scheduled-tasks/mock/run.ts --fake-wa
node docs/features/scheduled-tasks/mock/scheduled-shots.mjs   # PW_CHROMIUM=<chromium> if needed; fresh mock
```

Open `http://localhost:7489/`, sign in as `aisyah` (`demo-pass-123`), **Admin → Members → Aina** and press **Turn on**
(the seeded agent is off, which shows the paused banner). The **Scheduled tasks** card lists three tasks. Try: Add task
(validation, Send to search, Chosen days, Preview), a task's ⋮ → History / Run now (sends into the real chat; open
**Kopi Apong Staff** to see the **Scheduled · Morning bookings** mark), and the dashed **Mock only** box (AI connected,
WhatsApp connected, Nothing to tell today, 24-hour window closed, Fill to 10 tasks, Reset demo). `?edition=enterprise`
and agent **Sofia** show the empty card. Tasks and history are kept in this browser (localStorage); nothing calls a
model. Everything below is the inherited google-drive README; every inherited flow still works.

---

# Google Drive connector: interactive app proposal

A clone of the owner-confirmed **group-management** reference (the whole app, revision `26116d59`) with the
**google-drive** proposal on top: a built-in connector beside Google Calendar. An AI agent **saves files customers
send** (photos, PDFs, documents) into a Google Drive folder the admin picks, and **answers from Drive files** the admin
picks for it. Scope, scope choice (`drive.file`) and rules: [../design.md](../design.md).

```bash
npx tsx --conditions=ezychat-source docs/features/google-drive/mock/run.ts --fake-wa
node docs/features/google-drive/mock/drive-shots.mjs   # PW_CHROMIUM=<chromium> if needed
```

Open `http://localhost:7489/`, sign in as `aisyah` (`demo-pass-123`), **Admin → Connectors → Google Drive**:
Connect (stand-in Google consent) → Settings → Choose a folder → switch on Save files → Add files → Save; then use
the dashed **Mock only** box to send a photo, a PDF, a question, a Safety-locked file or a 40 MB video and see what
the agent does; Activity lists it; the agent page shows a Google Drive row under Connectors. The Overview's Mock only
buttons switch Google to sign-in expired or unreachable. Nothing calls Google; the state is kept in this browser
(localStorage). Everything below is the inherited group-management README; every inherited flow still works.

---

# Manage WhatsApp groups from Group info: interactive app proposal

A clone of the owner-confirmed **in-app-feedback** reference (the whole app, revision `f3eaf7bc`) with the
**group-management** proposal on top: an EzyChat admin renames a group, edits its description, adds or removes members,
makes or removes group admins, copies or resets the invite link, changes WhatsApp's group settings and approves join
requests from **Group info**, without switching to the phone or Meta's tools. Only what the connection supports is
shown (linked phone vs WhatsApp Business API, a dashed **Mock only** switch in Group info). Scope, capability matrix
and open questions: [../design.md](../design.md).

```bash
npx tsx --conditions=ezychat-source docs/features/group-management/mock/run.ts --fake-wa
node docs/features/group-management/mock/group-admin-shots.mjs   # PW_CHROMIUM=<chromium> if needed; fresh mock
```

Open `http://localhost:7489/`, sign in as `aisyah` (`demo-pass-123`), open **Kopi Lovers Club** → group info. Try:
Edit info, Add member (a number ending in **7** needs an invite, ending in **0** is not on WhatsApp), Invite link →
Reset, Settings (with Recent changes), a member → Make group admin / Remove from group, **Family Day 2026** (your
number is not a group admin), the Mock only box (Business API, WhatsApp offline). Sign in as `daniel` for the agent
(read-only) view. Everything below is the inherited in-app-feedback README; every inherited flow still works, except
that Send feedback now uses the real core route (see `reference.json` → `baselineDriftFixes`).

---

# Send feedback from the app: interactive app proposal

A clone of the owner-confirmed **group-mentions** reference (the whole app, revision `f6f0d2b0`) with the
**in-app-feedback** proposal on top: **Send feedback** in the account menu, Admin → Help & feedback, About and the error
panel opens a form (type, title, details, part of the app, how often / how bad for problems, up to 3 files or a window
screenshot, name, **required** email, company, app details and an opt-in redacted log). The local server forwards it to
the licence portal; here the portal is simulated and the dashed **Mock only** box shows what it recorded (reference,
IP, country, email to general@ezychat.ai) and switches it to unreachable or too many reports. Scope and rules:
[../design.md](../design.md).

```bash
npx tsx --conditions=ezychat-source docs/features/in-app-feedback/mock/run.ts --fake-wa
node docs/features/in-app-feedback/mock/feedback-shots.mjs   # PW_CHROMIUM=<chromium> if needed
```

Open `http://localhost:7489/`, sign in as `aisyah` (`demo-pass-123`); `?edition=enterprise` shows the Enterprise form.
Everything below is the inherited group-mentions README; every inherited flow still works.

---

# Tag group members (@mention): interactive app proposal

A clone of the owner-confirmed **ai-handoff-rules** reference (the whole app, revision `16a126ec`, unchanged on `main`
8bfeef9) with the **group-mentions** proposal on top: in a group chat, typing `@` in the composer opens **Tag a
member**; picking one puts `@Name` in the box, and Send turns each tag into WhatsApp's `@<number>` with the member's
address, so WhatsApp shows a real tag and notifies them. Scope and rules: [../design.md](../design.md). Run it exactly as
below (paths under `group-mentions`), sign in as `aisyah` and open **Kopi Lovers Club**; screenshots:
`node docs/features/group-mentions/mock/mention-shots.mjs` (set `PW_CHROMIUM` to a Chromium binary if Playwright's own
is not installed). The composer sends through the real server route, so the fake WhatsApp receives the mentions.

---

# AI hand-off rules fixes (Closing chats per agent): interactive app proposal

A clone of the owner-confirmed **concept-tips** reference (the whole app, `latestConfirmed` revision `360d3be5`) with
the **ai-handoff-rules** proposal on top: each AI agent page gets a **Closing chats** card with one switch, **Ask if the
question is answered**. Off (the sales default) the agent adds no "Does that answer your question?" line and never
closes a chat; on, it asks and closes only on a clear "yes". Scope and checklist: [../design.md](../design.md).

From the repository root, after the normal `npm install` (Node 22 or later):

```powershell
# Seeded demo: admin aisyah, agents daniel and meiling (password demo-pass-123).
npx tsx --conditions=ezychat-source docs/features/group-mentions/mock/run.ts --fake-wa
```

Open `http://localhost:7489/`, sign in as `aisyah`.

## Walkthrough (this proposal)

1. **Admin → Members → AI agent** (Aina, sales): below Connectors, the **Closing chats** card with **Proposed**. The
   switch is off: "Aina adds no check-in line and never closes a chat. Your team closes chats."
2. The dashed **Mock only** box shows the same two customer messages: "Do you sell H100 GPUs? Where are you based?" →
   an answer with a discovery question and no check-in line; "yes we are in Malaysia" → the conversation goes on
   ("The chat stays open.").
3. Switch it on: the hint explains the resolution question, the first answer ends with "Does that answer your
   question?", and "yes we are in Malaysia" still continues ("A "yes" with new facts keeps the chat open").
4. Reload: the switch stays as you left it (kept per agent in this browser).

```powershell
node docs/features/ai-handoff-rules/mock/snapshot.mjs --check
node docs/features/ai-handoff-rules/mock/resolution-shots.mjs   # PW_CHROMIUM=<chrome> when Chrome is not installed
```

Everything below is the inherited concept-tips README; every inherited flow still works.

---
