// Would installed apps accept this build as an update? Runs the updater's own publisher check
// (apps/desktop/src/updater/publisher.ts) on a signed installer (Windows) or app bundle (macOS). release.yml runs it
// before anything is published: a build that fails here could never reach the installs that are already out there.
//
//   npx tsx scripts/check-update-signer.ts [--bundle-id <id>] <installer.exe | App.app> …

import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { LITE_PRODUCT } from '../apps/desktop/src/product.js';
import { macPublisherCheck, windowsPublisherCheck } from '../apps/desktop/src/updater/publisher.js';

const args = process.argv.slice(2);
const at = args.indexOf('--bundle-id');
const bundleId = at < 0 ? LITE_PRODUCT.appUserModelId : args.splice(at, 2)[1];
if (args.length === 0 || !bundleId) {
  console.error('usage: check-update-signer.ts [--bundle-id <id>] <installer.exe | App.app> …');
  process.exit(2);
}

for (const file of args.map((f) => resolve(f))) {
  const run =
    process.platform === 'win32'
      ? spawnSync(
          String.raw`C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`,
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            [
              ...windowsPublisherCheck(),
              `if (-not (Test-Publisher '${file.replaceAll("'", "''")}')) { exit 1 }`,
            ].join('\n'),
          ],
          { stdio: 'inherit' },
        )
      : spawnSync(
          '/bin/bash',
          ['-c', [...macPublisherCheck(bundleId), 'check_publisher "$1"'].join('\n'), '-', file],
          { stdio: 'inherit' },
        );
  if (run.status !== 0) {
    console.error(`REFUSED: installed apps would not accept ${file}`);
    process.exit(1);
  }
  console.log(`accepted: ${file}`);
}
