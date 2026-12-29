# Update signature: rules and decisions

An installed EzyChat (Lite and Enterprise) installs an update only when it is signed by us. This is the lasting record
of the rule and why; add a line to the decision log when you change it.

Code: `apps/desktop/src/updater/publisher.ts` (who we are, the two checks), used by both helpers in `install.ts`.
Enterprise gets it with the `@ezychat/desktop` version it pins; it has no code of its own for this.

## Rules

| Rule                                                                                                                                                   | Why                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Every way to install an update (**Restart and update** and the night update, Windows and macOS) checks the signature, always                           | The SHA-256 comes from the same place as the file: whoever can change the release or the download storage can change both |
| Windows: a valid Authenticode signature whose certificate common name is exactly `Anchor Sprint Pte. Ltd.`                                             | Compared as the certificate's own name, never as text in the whole subject                                                |
| macOS: the whole bundle verifies, and is signed with a Developer ID Application certificate of team `4N9HTT975Q` for this product's bundle ID          | An ad-hoc signature also "verifies": only the requirement proves who signed                                               |
| It must also be this product and the version the release names (Windows: the installer's ProductName and ProductVersion; macOS: bundle ID and version) | Older versions and the other edition carry our signature too                                                              |
| The check runs on the helper's own protected copy, after the checksum and before anything is backed up, stopped or replaced                            | Nobody can swap the file between the check and the install                                                                |
| Refused: nothing changes, and the app says to download the installer from ezychat.ai                                                                   | A person can still update by hand                                                                                         |
| **Never sign a release with a new company name or Apple team before a release that accepts it is out** and installs had time to take it                | Installs compare with the name they were built with: they would refuse every later update                                 |
| In our own repositories a release build without the signing keys **fails** (forks still build unsigned)                                                | Every install would refuse it                                                                                             |
| `release.yml` runs the same check on each signed build (`scripts/check-update-signer.ts`)                                                              | A build that installs would refuse must never be published                                                                |

The helper is built by the app that is **running**. So an install without the check updates to the first version with it
as before (checksum only), and every update after that is checked.

## How it is tested

- Unit tests: `publisher.test.ts` (real Windows and Mac signatures on the CI machines), `install.test.ts`.
- `.github/workflows/update-check.yml` (`e2e/update-install-real.ts`) on every updater change: a real older release
  refuses an update that is not ours although its checksum matches, then installs a real newer release. It also checks that
  released installers of both editions pass the signer check.

## Not covered

- The "Install EzyChat Enterprise" button in Lite opens the downloaded installer after the checksum check only; Windows
  and macOS then show the person who signed it.
- A signature by our own key is trusted: the signing keys themselves are protected elsewhere (`docs/release.md`).

## Decision log

- 2026-12-30: signature check on every update path. Before, only the Windows night update had it. The signer became a
  constant of the core instead of an option of the night plan, so no caller can leave it out.
