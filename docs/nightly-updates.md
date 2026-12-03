# Nightly app updates: design and decisions

Admins can let EzyChat install the newest official release by itself at night: the background service downloads it,
checks it, installs it in the chosen hour without a Windows prompt, restarts, and goes back to the old version when
the new one does not start. This file is the **lasting record** of how it works and **why**: read it before you change
nightly updates, and add a line to the decision log when you change a rule. The feature folder
`docs/features/nightly-updates/` (design, mock, screenshots) is pruned later; this file is not.

Code: contract `packages/shared/src/app-updates.ts`; server `packages/server/src/app-updates/service.ts`,
`routes/app-updates.ts`; night runner `apps/desktop/src/updater/nightly.ts` (started by `server-host.cts`), night mode of
the Windows helper in `apps/desktop/src/updater/install.ts` (`InstallPlan.nightly`, `windowsNightHelpers`); web card
`apps/web/src/admin/AppUpdatesSection.tsx`; Status & Service block `apps/desktop/src/renderer/status.*`,
`apps/desktop/src/nightly-client.ts`, IPC `wati:set-nightly`.

## 1. Rules

| Rule                                                                                                                                                                                                                                                                                   | Why                                                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **Off by default.** One setting `app_updates` `{enabled, time}`; hours 00:00–05:00 in the business time zone (`ai_timezone`); a two-hour window from that hour                                                                                                                         | A restart pauses chats for about two minutes; the owner decides                               |
| Two places, one setting: Settings → General → App updates (admins, `GET/PUT /api/app-updates`) and the desktop Status & Service window (`GET/PUT /api/host/app-updates`, this computer only, no session). Both audited `settings.nightly_updates` {before, after, via `app`/`desktop`} | Owner chose both 2026-12-03; the tray window is where the service is set up                   |
| Only the **Windows background service** installs (no person is there to approve a prompt). Standalone app: `needs_service`; not in Program Files: `not_installed`; macOS: `unsupported_os`; an edition other than Lite: `edition_unsupported`                                          | A SYSTEM service can replace Program Files without UAC; macOS runtime copy needs its own work |
| The runner meets the server **in the same process** on a registered global symbol (`ezychat.nightlyUpdates.v1`): no port, file or socket                                                                                                                                               | Nothing new listens; the server tells the runner the setting and whether "now" is in window   |
| The release must match the feed's SHA-256 and size (as "Install update"), **and** carry a valid Authenticode signature of `Anchor Sprint Pte. Ltd.` (`Assert-Publisher`, before the rollback copy)                                                                                     | Unattended: no person looks at the installer                                                  |
| The helper runs as SYSTEM from a **scheduled task** (`<serviceId>-nightly-update`), with its script and control folder in `<ProgramData>/<app>/updates/control`, locked to SYSTEM and Administrators                                                                                   | Outside the service's process tree, so stopping the service does not stop the install         |
| Waits while any message is in a send queue (checked every 15 minutes inside the window); open web pages get `app:update-starting` and 10 s                                                                                                                                             | Never cut a send                                                                              |
| Open app windows of signed-in people get about 30 s, then are closed and **reopened for each person** (interactive one-off task, no password)                                                                                                                                          | The helper needs every copy of the program closed to replace it                               |
| **One try a night.** A version that does not come up (the helper rolls back) or that the helper refuses is never tried again by night; the next version is                                                                                                                             | No restart loop at night                                                                      |
| The result is read on the next start (running version = target → success, else rolled back) and shown in both places                                                                                                                                                                   | The process that started the install is gone after it                                         |
| Logs: version numbers, status and reasons only                                                                                                                                                                                                                                         | Same as the other updater logs                                                                |

## 2. Not yet

- macOS (launchd runtime copy) and Enterprise (its product must reach server-host): follow-ups; both show the reason.
- No web banner for `app:update-starting` yet: open pages simply reconnect after the restart.

## 3. Decision log

- 2026-12-03 — Owner asked for nightly updates (option B) in both places, then "just implement and release": taken as
  confirmation of the mock with off by default and the first night after a release. Windows service only for now.
