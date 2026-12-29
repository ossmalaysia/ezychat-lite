import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  macPublisherCheck,
  UNTRUSTED_UPDATE_MESSAGE,
  UPDATE_PUBLISHER,
  windowsPublisherCheck,
} from './publisher.js';
import { buildMacInstallScript, buildWindowsInstallScript, type InstallPlan } from './install.js';

const nonce = '72b88eaa-477b-4c2a-927a-2cd315c6a35c';
const dir = mkdtempSync(join(tmpdir(), 'ezychat-publisher-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const windowsPlan: InstallPlan = {
  nonce,
  context: {
    platform: 'win32',
    execPath: 'C:\\Program Files\\EzyChat Lite\\EzyChat Lite.exe',
    appBundle: null,
    userDataDir: 'C:\\Users\\Aisyah\\AppData\\Roaming\\WA Team Inbox',
    machineDataDir: 'C:\\ProgramData\\wa-team-inbox',
    serviceRunDir: 'C:\\ProgramData\\wa-team-inbox\\run',
    serviceInstalled: true,
    oldPid: 4242,
  },
  artifact: {
    filePath: 'C:\\Users\\Aisyah\\Downloads\\verified.exe',
    sha256: 'a'.repeat(64),
    version: '0.2.0',
    assetName: 'EzyChat-Lite-0.2.0-win-x64.exe',
  },
  stageDir: `C:\\ProgramData\\wa-team-inbox-updates\\${nonce}`,
  controlDir: 'C:\\Users\\Aisyah\\AppData\\Local\\Temp\\control',
};
const macPlan: InstallPlan = {
  nonce,
  context: {
    platform: 'darwin',
    execPath: '/Applications/EzyChat Lite.app/Contents/MacOS/EzyChat Lite',
    appBundle: '/Applications/EzyChat Lite.app',
    userDataDir: '/Users/aisyah/Library/Application Support/WA Team Inbox',
    machineDataDir: '/Library/Application Support/wa-team-inbox',
    serviceRunDir: '/Library/Application Support/wa-team-inbox-runtime',
    serviceInstalled: true,
    oldPid: 4242,
  },
  artifact: {
    ...windowsPlan.artifact,
    filePath: '/Users/aisyah/Downloads/verified.dmg',
    assetName: 'EzyChat-Lite-0.2.0-mac-arm64.dmg',
  },
  stageDir: `/Library/Application Support/wa-team-inbox-updates/${nonce}`,
  controlDir: '/var/folders/test/control',
};

describe('every update must be signed by the publisher', () => {
  it('names the signer the released installers carry', () => {
    // An upgrade contract: installed apps refuse an update signed by anybody else.
    expect(UPDATE_PUBLISHER).toEqual({
      windowsName: 'Anchor Sprint Pte. Ltd.',
      appleTeamId: '4N9HTT975Q',
    });
  });

  it('Windows: checks our protected copy after the checksum and before the rollback copy', () => {
    const script = buildWindowsInstallScript(windowsPlan);
    const check = script.indexOf('if (-not (Test-Publisher $installer))');
    expect(check).toBeGreaterThan(script.indexOf('-Destination $installer'));
    expect(check).toBeLessThan(script.indexOf('Copy-Item -Destination $backup'));
    expect(check).toBeLessThan(script.indexOf("Write-State 'ready'"));
    // Signed by us, but another edition or version: refused before anything is backed up or stopped.
    const identity = script.indexOf(
      "if (@('EzyChat Lite', 'WA Team Inbox') -cnotcontains ([string]$info.ProductName).Trim()",
    );
    expect(identity).toBeGreaterThan(check);
    expect(identity).toBeLessThan(script.indexOf('Copy-Item -Destination $backup'));
    expect(script).toContain(`if ($untrusted) { '${UNTRUSTED_UPDATE_MESSAGE}' }`);
  });

  it('macOS: checks our root-owned copy before it is offered for install', () => {
    const script = buildMacInstallScript(macPlan);
    const check = script.indexOf('if ! check_publisher "$new_main"');
    expect(check).toBeGreaterThan(script.indexOf('assert_protected "$new_main"'));
    expect(check).toBeLessThan(script.indexOf("write_state 'ready'"));
    expect(script).toContain('identifier "org.ossmalaysia.wateaminbox"');
    expect(script).toContain('certificate leaf[subject.OU] = "4N9HTT975Q"');
    expect(script).toContain(`write_state 'error' '${UNTRUSTED_UPDATE_MESSAGE}'`);
    // The message goes into the state file's JSON through printf: no quote, backslash or percent sign.
    expect(UNTRUSTED_UPDATE_MESSAGE).toMatch(/^[A-Za-z0-9 .,]+$/u);
  });
});

// Real signatures on the real tools of each OS. Node's own installers are signed by the OpenJS Foundation.
describe.skipIf(process.platform !== 'win32')('Test-Publisher on Windows', () => {
  const test = (file: string, name?: string): string => {
    const script = join(dir, `check-${Math.random().toString(36).slice(2)}.ps1`);
    writeFileSync(
      script,
      [
        "$ErrorActionPreference = 'Stop'",
        ...windowsPublisherCheck(name),
        `Test-Publisher '${file.replace(/'/g, "''")}'`,
      ].join('\r\n'),
    );
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', script], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 60_000,
    }).trim();
  };

  it('accepts the exact signer only, and never a changed or unsigned file', () => {
    expect(test(process.execPath, 'OpenJS Foundation')).toBe('True');
    expect(test(process.execPath, 'OpenJS')).toBe('False');
    expect(test(process.execPath)).toBe('False');
    // Started from PowerShell 7, whose module path stops Windows PowerShell from loading the signature command.
    const before = process.env.PSModulePath;
    process.env.PSModulePath = 'C:\\Program Files\\PowerShell\\7\\Modules';
    try {
      expect(test(process.execPath, 'OpenJS Foundation')).toBe('True');
    } finally {
      process.env.PSModulePath = before;
    }
    const changed = join(dir, 'changed.exe');
    cpSync(process.execPath, changed);
    writeFileSync(changed, Buffer.from('x'), { flag: 'r+' });
    expect(test(changed, 'OpenJS Foundation')).toBe('False');
    const unsigned = join(dir, 'unsigned.exe');
    writeFileSync(unsigned, 'not signed');
    expect(test(unsigned)).toBe('False');
  }, 180_000);
});

describe.skipIf(process.platform !== 'darwin')('check_publisher on macOS', () => {
  let output = '';
  const accepts = (app: string, bundleId: string, team?: string): boolean => {
    output = '';
    try {
      execFileSync(
        '/bin/bash',
        ['-c', [...macPublisherCheck(bundleId, team), 'check_publisher "$1"'].join('\n'), '-', app],
        { stdio: 'pipe', timeout: 120_000 },
      );
      return true;
    } catch (error) {
      output = String((error as { stderr?: unknown }).stderr ?? error);
      return false;
    }
  };

  it('refuses an app that anybody could have signed (ad hoc)', () => {
    const app = join(dir, 'Fake.app');
    execFileSync('/bin/mkdir', ['-p', join(app, 'Contents/MacOS')]);
    cpSync('/usr/bin/true', join(app, 'Contents/MacOS/Fake'));
    writeFileSync(
      join(app, 'Contents/Info.plist'),
      '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.ossmalaysia.wateaminbox</string><key>CFBundleExecutable</key><string>Fake</string></dict></plist>',
    );
    execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', app], { stdio: 'pipe' });
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'pipe' });
    expect(accepts(app, 'org.ossmalaysia.wateaminbox')).toBe(false);
  }, 120_000);

  // Firefox, not Chrome or Edge: on GitHub's machines those two carry Finder attributes that --strict refuses.
  const firefox = '/Applications/Firefox.app';
  it.skipIf(!existsSync(firefox))(
    'accepts a Developer ID app of the named team and app only',
    () => {
      const accepted = accepts(firefox, 'org.mozilla.firefox', '43AQ936H96');
      expect(accepted, output).toBe(true);
      expect(accepts(firefox, 'org.mozilla.firefox')).toBe(false);
      expect(accepts(firefox, 'org.ossmalaysia.wateaminbox', '43AQ936H96')).toBe(false);
    },
    300_000,
  );
});
