# Nightly updates: design

Status: **proposal, waiting for the owner to confirm the mock.** Requested by the owner 2026-12-03 ("go further option
B, i want user to able to turn on nightly update"). Lite core feature (`@ezychat/desktop` + server + web); Enterprise
gets it through the core bump, with its own update feed.

Mocks:

- Main app: [mock/index.html](mock/index.html) (run instructions in [mock/README.md](mock/README.md)); screenshots in
  [screenshots/](screenshots) (`mock/nightly-updates-shots.mjs`, 42 shots, 1280/360, light/dark, en/ms/zh-CN, 0 page
  errors, 0 overflow).
- Desktop Status & Service window: [status-mock/index.html](status-mock/index.html) (the real `status.html/css/js`
  plus a fake bridge; serve the folder over http, or run `status-mock/status-shots.mjs`); screenshots in
  [screenshots/status-window/](screenshots/status-window) (17 shots, 680 px, light/dark, en/ms/zh-CN, 0 problems).

## 1. What the owner gets

One setting, shown and changed in **two places** (owner 2026-12-03: "ok both"):

- **Main app**: Settings → General → **App updates** (admins, on any device, also remotely);
- **Desktop window**: tray → "Status & Service…" → the existing **App updates** card. A checkbox and the hour sit
  under Check / Download / Restart and update, next to the Background service card it depends on.

Each place says the other has the same switch. The card shows:

- **Install updates every night** (off by default, for new installs and updated ones).
- **Install at**: 00:00–05:00 on the hour, business time (`ai_timezone`), default 03:00.
- A status line: next install (version and time), "up to date", or "waiting: messages still sending".
- Last night's result: "Updated last night from 0.1.95 to 0.1.96", or "0.1.97 did not start, so EzyChat went back to
  0.1.96".
- The switch is greyed out, with the reason, when this computer cannot update itself at night: **no background
  service** (the steps name the real tray labels "Status & Service…" → "Run as background service"), or **not
  installed** (not in Program Files or Applications).

When the switch is off, nothing changes: the 12-hour check and the About → Updates panel with its one-click install
(admin prompt) stay as they are.

## 2. Why the background service is required

The current install asks Windows (`Start-Process -Verb RunAs`, UAC) or macOS (`@vscode/sudo-prompt`) for admin approval
every time, so it cannot run unattended. The background service already runs with full system rights (WinSW as
LocalSystem, launchd daemon as root) from a protected copy of the app. It runs `server-host.cjs`, our own desktop
package code, which loads the server in the same process. That process can run the same install helper that the
manual update uses **without a prompt**. Without the service, a night install would have to leave a UAC prompt waiting
on a locked screen, so nightly updates are offered only with the service.

## 3. How it works (proposed)

1. **Setting.** `app_updates` {enabled, time} is stored once, in the server's settings, with audit
   `settings.nightly_updates` before/after. Status at `GET /api/app-updates` (shared zod `AppUpdatesStatus`, new fields
   with defaults). It has two writers:
   - the main app: `PUT /api/app-updates` (admin session, Origin check);
   - the Status & Service window: the desktop main process calls a core host-only route `PUT /api/host/app-updates`
     (direct loopback peer, loopback Host, no `CF-Connecting-IP`, like the extension host routes). The window has no
     session, so this route trusts "a program on this computer" and is audited with `via: 'desktop'`.

   The window reads the same status through the main process, so both places always show the same value.

2. **Who runs it.** A `NightlyUpdater` in `server-host` (desktop package), started only when the host runs as the
   service (`--mode service`) from an eligible install (`updateInstallEligibility`). It gets the setting from the
   server, and the server gets its status back, through an **in-process** channel (the server and host share one
   process; no new port, socket or file). In standalone mode the server reports `blocked: needs_service`.
3. **Check.** Same feed and same trust as today: Lite's GitHub releases, Enterprise's `latest.json` on
   `dl.ezychat.ai` (`product.updateFeed`), only the newest stable release that is newer than the running one
   (`compareVersions(newest, current) > 0`; a rollback in the feed never downgrades).
4. **Download.** `updater/download.ts` as today (size and SHA-256 from the feed, `MAX_UPDATE_BYTES`) into the
   protected staging folder (`ProgramData\<app>-updates`, `/Library/Application Support/<app>-updates`), at any time
   during the day before the night window.
5. **Night window.** From the chosen hour for 2 hours. It installs only when:
   - the send queue is empty;
   - no Ask Ezy, scheduled task or Dream run is in progress;
   - the access gate allows it (Enterprise lock does not stop updates: a locked customer still gets fixes).

   Otherwise it tries again every 15 minutes. After the window it waits for the next night.

6. **Install.** It runs `buildWindowsInstallScript` / `buildMacInstallScript` directly as the service account, with no
   `RunAs`/sudo prompt:
   - The script checks the protected copy's SHA-256 again.
   - **New:** it checks the code signature before running anything. On Windows, `Get-AuthenticodeSignature` must be
     Valid with Anchor Sprint's signer (pinned subject and thumbprint list in `product.ts`). On macOS,
     `codesign --verify --deep --strict` and `spctl -a` must pass with team ID pinned.
   - It stops the service, installs silently (NSIS `/S`, DMG copy), starts the service again and checks
     `/api/health` for the new version.
   - It restores the backup when the new version does not answer within 2 minutes.
   - The helper's rollback, `Restore-OldApp` and never-uninstall rules stay as they are.
7. **Open windows.** EzyChat windows that are open in a signed-in user's session (tray app) get
   `app:update-starting` over the socket. They save and close, and the helper ends any copy still running from the
   install folder after 30 s. After a successful install the helper starts the app again for each signed-in console
   user: a one-time Task Scheduler task "run as interactive user" on Windows, `launchctl asuser` on macOS. It runs
   as that user, never elevated, like today's broker.
8. **Result.** The existing `install-result.json` record, plus `{from, version, at, status}` in the server's status.
   The admin sees it on the card. A version that rolled back is skipped by nightly installs (the record keeps it)
   until a newer one comes. The manual About install can still try it.
9. **Logs.** `mod: desktop-updates` events `nightly_check`, `nightly_download_ready`, `nightly_wait` (reason),
   `nightly_install_start`, `nightly_install_done` / `nightly_rolled_back` with versions and ms only.

## 4. Security review (draft; `/security-review` runs on the implementation PR)

- **No new listener.** No port, socket or file channel is added. The setting crosses an in-process call, and the
  status comes back the same way. `/api/app-updates` is admin-only behind the Host and Origin checks.
- **The window's host-only route** (`PUT /api/host/app-updates`): any program running on that computer can switch
  nightly updates on or off, or move the hour. That's the same reach the window's other actions already have, and
  all it can do is install, or stop installing, our own signed release. It takes only {enabled, time}, never a version,
  path or URL. The access-gate allowlist must match the decoded path and the matched route, as the other host-only
  routes do.
- **Remote admins can turn it on** (LAN, tunnel). That only lets the computer install the official release from the
  pinned feed. It cannot choose a file, URL or version (same rule as today's "Managed updates accept no renderer
  paths or URLs"). Worst case is installing our newest signed release early at night.
- **Unattended code with full system rights is the real change.** Today a person approves each install. With nightly
  updates the trust rests on:
  1. the feed (GitHub release asset digest for Lite, `latest.json` for Enterprise, both behind our release workflow);
  2. the SHA-256 and size;
  3. **new:** the pinned code-signing identity.

  Point 3 matters most: someone who can write to the R2 bucket or a release could otherwise get code run as
  LocalSystem on every customer PC overnight. The signature check is a hard requirement of this design, not a
  follow-up.

- **Protected paths only.** The staging folder and the runtime are SYSTEM/root-owned (`windowsRuntimeSecurityHelpers`,
  the macOS root-owned runtime copy). A non-admin user can neither swap the staged installer nor point the service at
  another file.
- **Relaunch for the user** runs as that user, never elevated (same as the current broker rule).
- **Security invariants touched:** "Managed updates accept no renderer paths or URLs …" (kept) and "OS services must
  execute protected runtimes" (kept). AGENTS.md says "Do not use service removal/data migration as an update
  operation": that is kept too, since the helper never removes the service. The implementation PR adds one invariant
  line: "Nightly updates run only from the protected service, only official signed releases from the product feed,
  never a path or URL from a request."
- `risk:human`: the desktop updater and service files are critical in the component map, so the owner merges, and a
  packaged `--dir` smoke plus a real Windows and macOS night install are needed before release.

## 5. Out of scope

- Standalone installs (no service): no silent night install. A later "download in the background, install on the next
  restart" (Option A) can cover them.
- Choosing days of the week, delaying a version by N days, or a staged rollout percentage (see open question 2).
- Cloud.

## 6. Open questions for the owner

1. **Default.** Off for everyone (proposed, as asked: "able to turn on"), or on for new installs that choose the
   service?
2. **Soak time.** Install a release on the first night after it is promoted (proposed), or wait one more night so a
   bad release can be pulled first?
3. ~~Where else.~~ Decided 2026-12-03 ("ok both"): Settings → General and the Status & Service window, one setting.

## 7. Reused from the app

- `apps/desktop/src/update-checker.ts`, `updater/{controller,download,install}.ts`: feed, version compare, download,
  helper scripts, rollback and result file.
- `apps/desktop/src/server-host.cts`: the service entry that hosts the nightly updater.
- Settings card pattern: `LiveTranslateSection` / `NewChatSection` (switch row, `Field`, `SaveBar`, info box, dashed
  **Mock only** strip). Labels and tray wording come from `apps/desktop/src/locales/*` ("Status & Service…", "Run as
  background service").

## 8. Mock

Main-app mock: a clone of the owner-confirmed **ask-ezy-image** reference. The recorded latestConfirmed revision
`61269cb4` is not in `main` after the squash merge, so the baseline is the folder's last `main` commit `3982f2ba`, copied
from `main` `9dbc3381`. It adds:

- **added**: `app-updates.ts` (stand-in `GET/PUT /api/mock/app-updates`, `PUT …/scenario`),
  `src/mock/appUpdates.ts`, `src/admin/AppUpdatesSection.tsx`, `nightly-updates-shots.mjs`;
- **changed**: `proposal.ts` (registers it), `src/admin/SettingsPage.tsx` (card under the General form), `src/i18n/
locales/{en,ms,zh-CN}/admin.json` (`mockUpdates.*`, including `alsoInWindow`), `reference.json`, `README.md`.

Every other file is the inherited reference, unchanged. The dashed **Mock only** strip picks "This computer":

- background service with an update waiting;
- no background service;
- not installed;
- opened from another computer;
- updated last night;
- last night failed and went back;
- messages still sending;
- up to date.

Nothing is downloaded or installed.

Desktop window mock (`status-mock/`): copies of `apps/desktop/src/renderer/status.{html,css,js}` at `9dbc3381` with
the nightly block added (`#nightly`, `renderNightly`, `saveNightly`, `.nightly*` styles). `mock-bridge.js` fakes
`window.wati` / `window.watiUpdates`, with the proposed `setNightlyUpdates`. `strings.js` is generated from
`apps/desktop/src/locales/*.json` plus the `nightly.*` keys. A dashed **Mock only** card picks the scenario and the
language.

Coverage gap: closing and reopening the tray window around the install (§3.7) cannot be shown in a mock. It is
checked in a Dev Build.

## 9. Confirmation record

2026-12-03: the owner (Jazz) asked to "just implement and release" after seeing the mock and the status-window mock.
Recorded as confirmation with the proposed defaults: off by default, install hours 00:00–05:00, the first night after a
release. Scope at implementation: the Windows background service only (macOS and Enterprise show their reason and are
follow-ups). Lasting rules and decision log: `docs/nightly-updates.md`.
