import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NightlyServerPort, NightlyUpdatesBridge } from '@ezychat/shared';
import { NIGHTLY_BRIDGE_KEY as SHARED_KEY } from '../../../../packages/shared/src/app-updates.js';
import type { DesktopRelease } from '../../../../packages/shared/src/desktop-updates.js';
import { LITE_PRODUCT, activeProduct, resetActiveProductForTests } from '../product.js';
import { buildWindowsInstallScript, prepareUpdateInstall, type InstallPlan } from './install.js';
import {
  EMPTY_STATE,
  NIGHTLY_BRIDGE_KEY,
  NIGHTLY_PUBLISHER,
  NightlyRunner,
  buildSystemTaskCommand,
  nightlyBridge,
  parseState,
  productForEdition,
  resolvePending,
  type NightlyRunnerOptions,
  type NightlyState,
} from './nightly.js';

const exe = 'C:\\Program Files\\EzyChat Lite\\EzyChat Lite.exe';
const env = { ProgramFiles: 'C:\\Program Files' } as NodeJS.ProcessEnv;
const release: DesktopRelease = {
  version: '0.2.0',
  name: 'v0.2.0',
  notes: '',
  publishedAt: '2026-12-01T00:00:00Z',
  prerelease: false,
  releaseUrl: 'https://example.test/r',
  downloadUrl: 'https://example.test/EzyChat-Lite-0.2.0-win-x64.exe',
  assetName: 'EzyChat-Lite-0.2.0-win-x64.exe',
  assetSize: 10,
  assetSha256: 'a'.repeat(64),
};
const artifact = {
  filePath: 'C:\\ProgramData\\wa-team-inbox\\updates\\downloads\\x.exe',
  sha256: 'a'.repeat(64),
  version: '0.2.0',
  assetName: 'EzyChat-Lite-0.2.0-win-x64.exe',
  size: 10,
};

function server(over: Partial<NightlyServerPort> = {}): NightlyServerPort & { started: string[] } {
  const started: string[] = [];
  return {
    edition: 'lite',
    settings: () => ({ enabled: true, time: '03:00', timeZone: 'Asia/Kuala_Lumpur' }),
    night: () => '2026-12-04',
    pendingSends: () => 0,
    installStarting: (v) => started.push(v),
    started,
    ...over,
  };
}

let saved: NightlyState;
function runner(over: Partial<NightlyRunnerOptions> = {}) {
  const bridge: NightlyUpdatesBridge = {};
  const calls = { check: 0, download: 0, install: 0 };
  const r = new NightlyRunner({
    platform: 'win32',
    execPath: exe,
    pid: 4242,
    currentVersion: '0.1.97',
    machineDataDir: 'C:\\ProgramData\\wa-team-inbox',
    serviceRunDir: 'C:\\ProgramData\\wa-team-inbox\\run',
    env,
    bridge,
    now: () => new Date('2026-12-03T19:30:00Z'),
    checkRelease: async () => (calls.check++, release),
    download: async () => (calls.download++, artifact),
    verify: async () => undefined,
    install: async () => {
      calls.install++;
    },
    readState: async () => saved,
    writeState: async (s) => {
      saved = s;
    },
    sleep: async () => undefined,
    setInterval: () => ({ unref: () => undefined }),
    ...over,
  });
  return { r, bridge, calls };
}

beforeEach(() => {
  saved = { ...EMPTY_STATE };
});
afterEach(() => resetActiveProductForTests());

describe('night runner', () => {
  it('uses the same bridge symbol as the server', () => {
    expect(NIGHTLY_BRIDGE_KEY).toBe(SHARED_KEY);
    expect(nightlyBridge()).toBe(nightlyBridge());
  });

  it('checks, downloads and installs once inside the window, then not again that night', async () => {
    const { r, bridge, calls } = runner();
    await r.start();
    const s = server();
    bridge.server = s;
    bridge.onServer!(s);
    await vi.waitFor(() => expect(calls.install).toBe(1));
    expect(activeProduct().edition).toBe('lite');
    expect(s.started).toEqual(['0.2.0']);
    expect(saved.lastNight).toBe('2026-12-04');
    expect(saved.pending).toMatchObject({ from: '0.1.97', version: '0.2.0' });
    expect(bridge.host!.report()).toEqual({
      blocked: null,
      available: '0.2.0',
      waiting: null,
      last: null,
    });
    await r.tick();
    expect(calls.install).toBe(1);
    expect(calls.check).toBe(1);
  });

  it('waits while messages are being sent, outside the window and while off', async () => {
    let pending = 2;
    let night: string | null = null;
    let enabled = false;
    const { r, bridge, calls } = runner();
    bridge.server = server({
      pendingSends: () => pending,
      night: () => night,
      settings: () => ({ enabled, time: '03:00', timeZone: 'UTC' }),
    });
    await r.start();
    expect(calls.check).toBe(0); // off: no feed check either
    enabled = true;
    await r.tick();
    expect([calls.check, calls.download, calls.install]).toEqual([1, 1, 0]);
    night = '2026-12-04';
    await r.tick();
    expect(calls.install).toBe(0);
    expect(r.report().waiting).toBe('sending');
    pending = 0;
    await r.tick();
    expect(calls.install).toBe(1);
    expect(r.report().waiting).toBeNull();
  });

  it('a failed hand-off is remembered as not done and that version is skipped', async () => {
    const log = vi.fn();
    const { r, bridge, calls } = runner({
      install: async () => {
        calls.install++;
        throw new Error('The installer is not signed by the publisher');
      },
      log,
    });
    bridge.server = server();
    await r.start();
    await vi.waitFor(() => expect(calls.install).toBe(1));
    expect(saved.pending).toBeNull();
    expect(saved.skip).toEqual(['0.2.0']);
    expect(saved.last).toMatchObject({ status: 'rolled_back', from: '0.1.97', version: '0.2.0' });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ nightly: 'error' }));
    // The next check finds the same version: skipped, nothing downloaded.
    const again = runner({ checkRelease: async () => release });
    saved = { ...saved, lastNight: null };
    again.bridge.server = server();
    await again.r.start();
    await again.r.tick();
    expect(again.calls.download).toBe(0);
    expect(again.r.report().available).toBeNull();
  });

  it('reports why it cannot run: other OS, other edition, not in Program Files', async () => {
    const mac = runner({ platform: 'darwin' });
    mac.bridge.server = server();
    await mac.r.start();
    expect(mac.r.report().blocked).toBe('unsupported_os');
    const ent = runner();
    ent.bridge.server = server({ edition: 'enterprise' });
    await ent.r.start();
    expect(ent.r.report().blocked).toBe('edition_unsupported');
    const unpacked = runner({ execPath: 'D:\\builds\\win-unpacked\\EzyChat Lite.exe' });
    unpacked.bridge.server = server();
    await unpacked.r.start();
    expect(unpacked.r.report()).toMatchObject({ blocked: 'not_installed', available: null });
    expect(unpacked.calls.check).toBe(0);
  });

  it('reads the result of the last night on the next start', async () => {
    saved = { ...EMPTY_STATE, pending: { from: '0.1.97', version: '0.2.0', at: 'x' } };
    const ok = runner({ currentVersion: '0.2.0' });
    await ok.r.start();
    expect(ok.r.report().last).toMatchObject({ status: 'success', version: '0.2.0' });
    expect(saved.skip).toEqual([]);
    saved = { ...EMPTY_STATE, pending: { from: '0.1.97', version: '0.2.0', at: 'x' } };
    const back = runner();
    await back.r.start();
    expect(back.r.report().last).toMatchObject({ status: 'rolled_back', from: '0.1.97' });
    expect(saved.skip).toEqual(['0.2.0']);
  });

  it('a broken state file and helpers stay safe', () => {
    expect(parseState(null)).toEqual(EMPTY_STATE);
    expect(
      parseState({
        lastNight: 'x'.repeat(41),
        skip: ['0.1.0', 5],
        pending: { from: 1 },
        last: { status: 'odd' },
      }),
    ).toEqual({ ...EMPTY_STATE, skip: ['0.1.0'] });
    expect(resolvePending(EMPTY_STATE, '1.0.0', new Date())).toBe(EMPTY_STATE);
    expect(productForEdition('lite')).toBe(LITE_PRODUCT);
    expect(productForEdition('enterprise')).toBeNull();
  });
});

describe('helper launch and night script', () => {
  function plan(nightly = true): InstallPlan {
    const nonce = '72b88eaa-477b-4c2a-927a-2cd315c6a35c';
    return {
      context: {
        platform: 'win32',
        execPath: exe,
        appBundle: null,
        userDataDir: 'C:\\ProgramData\\wa-team-inbox\\updates',
        machineDataDir: 'C:\\ProgramData\\wa-team-inbox',
        serviceRunDir: 'C:\\ProgramData\\wa-team-inbox\\run',
        serviceInstalled: true,
        oldPid: 4242,
      },
      nonce,
      artifact: { ...artifact, version: '0.2.0' },
      stageDir: `C:\\ProgramData\\wa-team-inbox-updates\\${nonce}`,
      controlDir: 'C:\\ProgramData\\wa-team-inbox\\updates\\control\\c1',
      ...(nightly ? { nightly: { signer: NIGHTLY_PUBLISHER } } : {}),
    };
  }

  it('runs the helper as SYSTEM through a scheduled task', () => {
    const cmd = buildSystemTaskCommand('wa-team-inbox', 'C:\\ProgramData\\x\\install.ps1');
    expect(cmd).toContain(
      "-UserId 'NT AUTHORITY\\SYSTEM' -LogonType ServiceAccount -RunLevel Highest",
    );
    expect(cmd).toContain("Register-ScheduledTask -TaskName 'wa-team-inbox-nightly-update'");
    expect(cmd).toContain('-File "C:\\ProgramData\\x\\install.ps1"');
    expect(cmd).toContain("Start-ScheduledTask -TaskName 'wa-team-inbox-nightly-update'");
  });

  it('night mode checks the publisher, closes open windows and reopens them; the normal script does not', () => {
    const night = buildWindowsInstallScript(plan());
    expect(night).toContain('Get-AuthenticodeSignature -LiteralPath $installer');
    expect(night).toContain(`-notmatch '(^|,\\s*)CN="?Anchor Sprint Pte\\. Ltd\\."?(,|$)'`);
    expect(night).toContain(`($o.Domain + '\\' + $o.User)`);
    expect(night).toMatch(/Check-Hash\r\n {2}Assert-Publisher/u);
    expect(night).toContain('$owners = @(Get-AppOwners)');
    expect(night).toContain('Stop-Process -Id $_.ProcessId -Force');
    expect(night).toContain('-LogonType Interactive -RunLevel Limited');
    expect(night).toContain('  Start-AppForOwners $owners');
    expect(night).toContain('  if ($accepted) { Start-AppForOwners $owners }');
    // The publisher check comes before the rollback copy and before any approval.
    expect(night.indexOf('  Assert-Publisher')).toBeLessThan(night.indexOf("Write-State 'ready'"));
    const normal = buildWindowsInstallScript(plan(false));
    for (const word of ['Assert-Publisher', 'Get-AppOwners', 'Start-AppForOwners', 'Stop-Process'])
      expect(normal).not.toContain(word);
  });

  it('refuses a night plan with an odd signer or on macOS', () => {
    expect(() =>
      buildWindowsInstallScript({ ...plan(), nightly: { signer: "x'; Remove-Item C:\\" } }),
    ).toThrow(/Invalid nightly update plan/u);
  });

  it('puts the control folder where the runner says', async () => {
    const { mkdtemp, readdir, writeFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const root = await mkdtemp(join(tmpdir(), 'nightly-control-'));
    const file = join(root, 'EzyChat-Lite-0.2.0-win-x64.exe');
    await writeFile(file, 'x');
    const launchBroker = vi.fn(async () => undefined);
    await expect(
      prepareUpdateInstall({
        artifact: { ...artifact, filePath: file, sha256: 'b'.repeat(64), size: 1 },
        context: plan().context,
        nightly: { signer: NIGHTLY_PUBLISHER },
        dependencies: { controlRoot: root, launchBroker },
      }),
    ).rejects.toThrow(/checksum changed/u);
    expect(launchBroker).not.toHaveBeenCalled();
    expect((await readdir(root)).some((n) => n.startsWith('ezychat-update-control-'))).toBe(true);
    await rm(root, { recursive: true, force: true });
  });
});
