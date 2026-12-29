// The real update helper on a real Windows or macOS machine, for a throwaway CI machine only: it installs an older
// EzyChat Lite release, then lets the helper of THIS checkout (1) refuse an update that is not signed by us although
// its checksum matches, and (2) install the newer signed release. The app itself never starts: its own executable
// runs as plain Node to stand in for the open app, and no broker reopens it, so nothing contacts WhatsApp or the
// usage stats. Run by .github/workflows/update-check.yml.
//
//   npx tsx e2e/update-install-real.ts <from version> <to version>

import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildMacHelperBootstrap,
  prepareUpdateInstall,
  type InstallContext,
  type InstallPlan,
} from '../apps/desktop/src/updater/install.js';
import { buildSystemTaskCommand } from '../apps/desktop/src/updater/nightly.js';
import { UNTRUSTED_UPDATE_MESSAGE } from '../apps/desktop/src/updater/publisher.js';

const [from, to] = process.argv.slice(2);
if (!process.env.CI || !from || !to) {
  console.error('CI machines only: update-install-real.ts <from version> <to version>');
  process.exit(2);
}
const windows = process.platform === 'win32';
const work = mkdtempSync(join(tmpdir(), 'ezychat-real-update-'));
const run = (file: string, args: string[]) => execFileSync(file, args, { encoding: 'utf8' });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const assetName = (version: string) =>
  windows
    ? `EzyChat-Lite-${version}-win-x64.exe`
    : `EzyChat-Lite-${version}-mac-${process.arch}.dmg`;

async function download(version: string): Promise<string> {
  const name = assetName(version);
  const url = `https://github.com/ossmalaysia/ezychat-lite/releases/download/v${version}/${name}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const file = join(work, name);
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  return file;
}

const mount = (dmg: string): string => {
  const dir = mkdtempSync(join(work, 'mount-'));
  run('/usr/bin/hdiutil', ['attach', dmg, '-readonly', '-nobrowse', '-mountpoint', dir, '-quiet']);
  return dir;
};

const context = (oldPid: number): InstallContext =>
  windows
    ? {
        platform: 'win32',
        execPath: String.raw`C:\Program Files\EzyChat Lite\EzyChat Lite.exe`,
        appBundle: null,
        userDataDir: join(process.env.APPDATA!, 'WA Team Inbox'),
        machineDataDir: String.raw`C:\ProgramData\wa-team-inbox`,
        serviceRunDir: String.raw`C:\ProgramData\wa-team-inbox\run`,
        serviceInstalled: false,
        oldPid,
      }
    : {
        platform: 'darwin',
        execPath: '/Applications/EzyChat Lite.app/Contents/MacOS/EzyChat Lite',
        appBundle: '/Applications/EzyChat Lite.app',
        userDataDir: join(homedir(), 'Library/Application Support/WA Team Inbox'),
        machineDataDir: '/Library/Application Support/wa-team-inbox',
        serviceRunDir: '/Library/Application Support/wa-team-inbox-runtime',
        serviceInstalled: false,
        oldPid,
      };

function installedVersion(): string {
  const resources = windows
    ? String.raw`C:\Program Files\EzyChat Lite\resources`
    : '/Applications/EzyChat Lite.app/Contents/Resources';
  const file = join(resources, 'app.asar.unpacked', 'dist', 'package.json');
  return (JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version;
}

let plan: InstallPlan | undefined;
const stageLog = (name: string) => join(plan?.stageDir ?? work, name);

/** One update attempt with the checksum of the given file; resolves with the helper's last state. */
async function update(filePath: string): Promise<{ phase: string; message: string }> {
  const app = spawn(context(1).execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'ignore',
  });
  await sleep(3000);
  const state = () =>
    JSON.parse(readFileSync(join(plan!.stageDir, 'state.json'), 'utf8')) as {
      phase: string;
      message: string;
    };
  try {
    const bytes = readFileSync(filePath);
    const handoff = await prepareUpdateInstall({
      artifact: {
        filePath,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        version: to!,
        assetName: assetName(to!),
        size: bytes.length,
      },
      context: context(app.pid!),
      dependencies: {
        launchBroker: async (value) => {
          plan = value;
        },
        // Stand-ins for the administrator prompt, which a CI machine cannot answer: a SYSTEM task (as the night
        // update does) and sudo. The helper script itself is the app's own, unchanged.
        launchElevated: async (value: InstallPlan, script: string) => {
          if (windows) {
            const helper = join(value.controlDir, 'install.ps1');
            const wrapper = join(value.controlDir, 'run.ps1');
            writeFileSync(helper, '\uFEFF' + script);
            writeFileSync(wrapper, `& '${helper}' *> '${join(work, 'helper.log')}'`);
            run('powershell.exe', [
              '-NoProfile',
              '-NonInteractive',
              '-Command',
              buildSystemTaskCommand('ezychat-update-check', wrapper),
            ]);
            return;
          }
          const encoded = Buffer.from(script, 'utf8').toString('base64');
          run('/usr/bin/sudo', ['/bin/bash', '-c', buildMacHelperBootstrap(value, encoded)]);
        },
      },
    });
    await handoff.commit();
    app.kill();
    for (let i = 0; i < 300 && !['success', 'error'].includes(state().phase); i++)
      await sleep(1000);
    return state();
  } catch (error) {
    return { phase: 'error', message: (error as Error).message };
  } finally {
    app.kill();
    await sleep(1000);
  }
}

function expectThat(what: string, ok: boolean, detail: unknown): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}: ${JSON.stringify(detail)}`);
  if (ok) return;
  for (const log of [
    join(work, 'helper.log'),
    stageLog('helper-error.log'),
    stageLog('helper.log'),
  ])
    if (existsSync(log)) console.log(`${log}:\n${readFileSync(log, 'utf8')}`);
  process.exit(1);
}

const oldInstaller = await download(from);
const newInstaller = await download(to);
if (windows) {
  run(oldInstaller, ['/S']);
} else {
  const image = mount(oldInstaller);
  run('/usr/bin/ditto', [join(image, 'EzyChat Lite.app'), '/Applications/EzyChat Lite.app']);
}
expectThat('the older release is installed', installedVersion() === from, installedVersion());

// Signed validly, but not by us (Node's installer key), or sealed by nobody (ad hoc): the checksum matches both times.
const fake = join(work, windows ? 'fake.exe' : 'fake.dmg');
if (windows) copyFileSync(process.execPath, fake);
else {
  const folder = join(work, 'fake');
  run('/usr/bin/ditto', [
    join(mount(newInstaller), 'EzyChat Lite.app'),
    join(folder, 'EzyChat Lite.app'),
  ]);
  run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', join(folder, 'EzyChat Lite.app')]);
  run('/usr/bin/hdiutil', ['create', '-srcfolder', folder, '-format', 'UDZO', '-quiet', fake]);
}
const refused = await update(fake);
expectThat(
  'an update that is not ours is refused',
  refused.phase === 'error' && refused.message === UNTRUSTED_UPDATE_MESSAGE,
  refused,
);
expectThat('the installed app was not changed', installedVersion() === from, installedVersion());

const older = await update(oldInstaller);
expectThat(
  'our own older release under the new name is refused before anything is touched',
  older.phase === 'error' && older.message.startsWith('The update could not be prepared'),
  older,
);

const installed = await update(newInstaller);
expectThat('our signed release installs', installed.phase === 'success', installed);
expectThat('the newer release is in place', installedVersion() === to, installedVersion());
// The update belongs to root (macOS) now: this ordinary user must still be able to run it.
const opened = execFileSync(context(1).execPath, ['-p', '"opens"'], {
  encoding: 'utf8',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
}).trim();
expectThat('the ordinary user can still open the app', opened === 'opens', opened);
