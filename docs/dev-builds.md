# Dev builds on our own installs

The owner's own computer runs EzyChat (Enterprise, and Lite when needed) on the real numbers, logins, agents and
settings. Owner rule 2026-12-04: that install runs **dev builds of the newest source**, and can go back to the
latest release at any time. Any developer on the team can use the same two scripts on their own PC. Neither ever
touches the data folder.

**A dev build is never a release** (owner rule 2026-12-04). It is unsigned, its installer is named
`…-win-x64-DEV-<commit>.exe` (release feeds and the in-app updater accept only names that end in exactly
`-win-x64.exe`), it stays on the PC that built it, and only `switch-build.ps1` installs it. User installers come
only from CI (the release workflows on `main` tags, signed and published by run). `scripts/dev-build.test.mjs`
pins this: no release workflow names the dev scripts or their folder, and neither is packed into the app.

| Script                     | Who runs it                      | What it does                                                                                                                   |
| -------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `scripts/dev-build.ps1`    | an agent or a developer          | Builds a Windows installer from source into its **own new folder** (`D:\ezychat-builds\`, or `%USERPROFILE%\ezychat-builds\`). |
| `scripts/switch-build.ps1` | the PC's owner, as Administrator | Installs a build (`-Build`), the latest release (`-Latest`), the program from before (`-Rollback`), or lists them (`-List`).   |

## Build

```powershell
pwsh scripts/dev-build.ps1 -Edition lite
pwsh scripts/dev-build.ps1 -Edition enterprise -EnterpriseDir D:\dev\ezychat-enterprise
```

- One folder per build, never over an older one: `<edition>-<version>-<commit>[-core-<lite commit>]-<stamp>\`
  with the DEV installer, `win-unpacked\` and `build.json` (edition, version, commits and branches, installer
  SHA-256 and size, SHA-256 of `resources\app.asar`).
- Enterprise is built on the core of the Lite checkout that runs the script (`use-local-core.mjs`, which installs
  `npm run pack:core` tarballs without changing package.json or the lockfile); afterwards `npm ci` puts the
  published core back in that Enterprise checkout, so its later tests never pass on an unreleased core.
- A checkout with uncommitted changes is refused (`-AllowDirty` builds anyway; the build then does not match its
  commit).
- The version stays the source's version (for example 0.1.43): a dev build is told apart by `build.json` and the
  `app.asar` hash, and the next real release is still offered as a normal update.

## Switch

```powershell
pwsh -File scripts\switch-build.ps1 -Edition enterprise -Build D:\ezychat-builds\enterprise-…
pwsh -File scripts\switch-build.ps1 -Edition enterprise -Latest
pwsh -File scripts\switch-build.ps1 -Edition enterprise -Rollback
pwsh -File scripts\switch-build.ps1 -Edition enterprise            # -List
```

Every switch follows the app's own update helper (`apps/desktop/src/updater/install.ts`), in the same order:

1. Administrator check. `-Build` takes only a DEV installer and checks `build.json` and its SHA-256. `-Latest`
   reads the release feed (Lite: GitHub latest release, asset `digest`; Enterprise:
   `dl.ezychat.ai/enterprise/latest.json`), downloads only from github.com / dl.ezychat.ai over https, and checks
   size, SHA-256 and the **Anchor Sprint Pte. Ltd.** Authenticode signature (the nightly updater's anchored CN
   match).
2. A stage `%ProgramData%\<app>-switch\<yyyyMMdd-HHmmss>\` locked to SYSTEM + Administrators: the installer, a
   copy of the current program folder (`old-app`, checked by its `app.asar` hash) and `stage.json`. The switch
   folder, each stage and `old-app` must be owned by SYSTEM or Administrators with no write right for anyone
   else (ProgramData lets any user create folders, so a planted "old program" is refused); `-Rollback` also
   checks `old-app` against the hash in `stage.json`.
3. Stops the service and every process that runs from the program folder (only one program at a time), then
   copies the database (`app.db`, `-wal`, `-shm`) into the stage `db\` while nothing writes it. A failed stop
   starts the old service again.
4. Puts the new program into the **same** program folder: the installer silently (`/S /D=`), or for `-Rollback`
   a mirror copy of `old-app` (`robocopy /MIR`, which refuses any target in the data folder). The service keeps
   running from Program Files, never from a build folder (security invariant: a service never runs files
   ordinary users can change).
5. Checks the installed program (`-Build`: the `app.asar` hash; `-Latest`: the version) and refuses a program
   whose highest core migration (`server\migrations\NNN_*.sql`) is older than the database's `user_version`: an
   older server never migrates back, so going back to a release after a dev build added a migration waits for
   a release that has it (or uses the stage's database copy). Enterprise's own extension migrations are not
   compared. Then it starts the service and waits for `/api/health` (app `wa-team-inbox`, the edition, mode
   `service`, the version).
6. Any failure puts `old-app` back (mirror copy, then the hash) and starts it; if that fails too, both errors and
   the paths of the program and database copies are printed. The data folder is never touched.

The newest 3 stages are kept (each holds a whole program folder, about 0.5 GB, and a database copy); older stages
are removed. A stage never holds the live data or a WhatsApp login.

## Before a build goes on an install that serves customers

A dev build on the owner's install serves real customers. It goes there only after its unit tests, the code
review and the mock e2e (`npm run e2e`; the port 7491 test environment for hand checks) passed; that install is
the final real-WhatsApp check. Watch the server log after the switch and record the check in
`docs/dev-build-checks.md`. Never two programs on one login: WhatsApp replaces one with the other and their keys
split.

## Reading the logs of a dev install

With the PC owner's yes, the developer's own account gets **read-only** access to the service's data `logs\`
folder, so the log of a dev build is read directly after a switch, without an Administrator prompt:

```powershell
# as Administrator; <sid> = the developer's own SID ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
icacls C:\ProgramData\<app>\logs /grant '*<sid>:(OI)(CI)RX'
icacls C:\ProgramData\<app>\logs /remove '*<sid>'      # to take it back
```

Only `logs\`: never anything under `service\` (the updater and the service controls refuse any extra access there,
even read, so updates would stop), never the database or the WhatsApp logins. A service reinstall resets the
data folder's access, which removes the grant. WinSW's own logs (`service\logs\`) still need an Administrator read.

## Decision log

- 2026-12-04 (owner): "the reason we need dev build so you can check directly": read-only log access for the
  developer's account on the data `logs\` folder only (not `service\`, which the updater keeps locked).

- 2026-12-04 (owner): "build in new program folder, stop the program, and start it, and it also allow us to
  download from latest". Chosen: an installer per build folder and the update helper's steps, not a hand copy of
  files into Program Files (the installer keeps the service runtime protected and the uninstall entry right).
- 2026-12-04 (owner): the dev scripts are for the team, and a dev build "should never release into user
  installer": DEV installer names, the guard test, no signing, never in a release workflow.
- 2026-12-04 (code review): stages are checked for ownership and write rights before use, every switch keeps a
  database copy and refuses an older schema, the undo also covers a failed stop, restores are mirror copies
  checked by hash, and the signer check is the nightly updater's anchored CN match.
