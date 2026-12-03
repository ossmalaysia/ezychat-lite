// The night runner's real wiring (feed check, download, SYSTEM task launch, state file, service entry) with the
// outside world replaced at the module edge: GitHub, the download, the helper and child processes.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NightlyServerPort, NightlyUpdatesBridge } from '@ezychat/shared';
import type { DesktopRelease } from '../../../../packages/shared/src/desktop-updates.js';
import { resetActiveProductForTests } from '../product.js';
import type * as InstallModule from './install.js';

const h = vi.hoisted(() => ({
  checkState: { status: 'available', release: null as unknown },
  checkerOptions: [] as unknown[],
  downloads: [] as unknown[],
  execs: [] as { file: string; args: string[] }[],
  execError: null as Error | null,
  prepared: [] as Record<string, unknown>[],
  committed: 0,
}));

vi.mock('../update-checker.js', () => ({
  GitHubUpdateChecker: class {
    constructor(o: unknown) {
      h.checkerOptions.push(o);
    }
    check = async () => h.checkState;
  },
}));
vi.mock('./download.js', () => ({
  downloadRelease: async (release: DesktopRelease, o: unknown) => {
    h.downloads.push(o);
    return {
      filePath: '/x/setup.exe',
      sha256: 'a'.repeat(64),
      version: release.version,
      assetName: release.assetName,
      size: 10,
    };
  },
  verifyDownloadedRelease: async () => undefined,
}));
vi.mock('node:child_process', () => ({
  execFile: (file: string, args: string[], _o: unknown, cb: (e: Error | null) => void) => {
    h.execs.push({ file, args });
    cb(h.execError);
  },
}));
vi.mock('./install.js', async (orig) => ({
  ...(await orig<typeof InstallModule>()),
  prepareUpdateInstall: async (o: Record<string, unknown>) => {
    h.prepared.push(o);
    const deps = o.dependencies as {
      launchBroker: () => Promise<unknown>;
      launchElevated: (plan: { controlDir: string }, script: string) => Promise<void>;
      controlRoot: string;
    };
    await deps.launchBroker();
    await deps.launchElevated({ controlDir: deps.controlRoot }, 'Write-Host 1');
    return { commit: async () => void h.committed++ };
  },
}));

const { NightlyRunner, NIGHTLY_PUBLISHER, startNightlyUpdates } = await import('./nightly.js');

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

const server = (): NightlyServerPort => ({
  edition: 'lite',
  settings: () => ({ enabled: true, time: '03:00', timeZone: 'Asia/Kuala_Lumpur' }),
  night: () => '2026-12-04',
  pendingSends: () => 0,
  installStarting: () => undefined,
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nightly-'));
  h.checkState = { status: 'available', release };
  h.checkerOptions.length = 0;
  h.downloads.length = 0;
  h.execs.length = 0;
  h.execError = null;
  h.prepared.length = 0;
  h.committed = 0;
});
afterEach(async () => {
  resetActiveProductForTests();
  await rm(dir, { recursive: true, force: true });
});

function runner() {
  const bridge: NightlyUpdatesBridge = {};
  const r = new NightlyRunner({
    platform: 'win32',
    execPath: 'C:\\Program Files\\EzyChat Lite\\EzyChat Lite.exe',
    pid: 1,
    currentVersion: '0.1.97',
    machineDataDir: dir,
    serviceRunDir: join(dir, 'run'),
    env: { ProgramFiles: 'C:\\Program Files', SystemRoot: 'C:\\Windows' } as NodeJS.ProcessEnv,
    bridge,
    now: () => new Date('2026-12-03T19:30:00Z'),
    sleep: async () => undefined,
    setInterval: () => ({ unref: () => undefined }),
  });
  return { r, bridge };
}

describe('night runner real wiring', () => {
  it('checks the Windows feed, downloads, locks the control folder and starts the SYSTEM task', async () => {
    const { r, bridge } = runner();
    await r.start();
    bridge.server = server();
    bridge.onServer!(bridge.server);
    await vi.waitFor(() => expect(h.committed).toBe(1));

    expect(h.checkerOptions[0]).toMatchObject({ currentVersion: '0.1.97', platform: 'win32' });
    expect(h.downloads[0]).toEqual({ directory: expect.stringContaining('updates') });
    expect(h.prepared[0]).toMatchObject({ nightly: { signer: NIGHTLY_PUBLISHER } });
    // icacls first: SYSTEM and Administrators only, inheritance removed.
    expect(h.execs[0]!.file).toBe('icacls');
    expect(h.execs[0]!.args).toEqual(
      expect.arrayContaining(['/inheritance:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F']),
    );
    // Then Windows PowerShell registers and starts the task with the written script.
    expect(h.execs[1]!.file).toMatch(/WindowsPowerShell.v1\.0.powershell\.exe$/);
    expect(h.execs[1]!.args.at(-1)).toContain('Start-ScheduledTask');
    // The state file is written atomically and remembers the pending version.
    const state = JSON.parse(await readFile(join(dir, 'updates', 'nightly.json'), 'utf8'));
    expect(state).toMatchObject({ lastNight: '2026-12-04', pending: { version: '0.2.0' } });
  });

  it('no release in the feed means nothing is downloaded', async () => {
    h.checkState = { status: 'up-to-date', release: null };
    const { r, bridge } = runner();
    await r.start();
    bridge.server = server();
    bridge.onServer!(bridge.server);
    await vi.waitFor(() => expect(h.checkerOptions).toHaveLength(1));
    await r.tick();
    expect(h.downloads).toHaveLength(0);
    expect(bridge.host!.report().available).toBeNull();
  });

  it('a refused folder lock means no install: the version is skipped', async () => {
    h.execError = new Error('icacls failed');
    const { r, bridge } = runner();
    await r.start();
    bridge.server = server();
    bridge.onServer!(bridge.server);
    await vi.waitFor(async () => {
      const s = JSON.parse(await readFile(join(dir, 'updates', 'nightly.json'), 'utf8'));
      expect(s.skip).toEqual(['0.2.0']);
    });
    expect(h.prepared).toHaveLength(0);
  });
});

describe('service entry', () => {
  it('starts only in the Windows service with a data folder and port file', async () => {
    expect(await startNightlyUpdates(['--data', dir], { WATI_PORT_FILE: '/r/port' })).toBeNull();
    expect(await startNightlyUpdates(['--mode', 'service'], { WATI_PORT_FILE: '/r/port' })).toBeNull();
    expect(await startNightlyUpdates(['--mode', 'service', '--data', dir], {})).toBeNull();
  });

  it('on Windows it starts the runner and logs as nightly-updates', async () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      const r = await startNightlyUpdates(['--mode', 'service', '--data', dir], {
        WATI_PORT_FILE: join(dir, 'run', 'port'),
        WATI_VERSION: '0.1.97',
      });
      expect(r).toBeInstanceOf(NightlyRunner);
      const lines = out.mock.calls.map((c) => String(c[0]));
      expect(lines.every((l) => JSON.parse(l).mod === 'nightly-updates')).toBe(true);
    } finally {
      out.mockRestore();
      Object.defineProperty(process, 'platform', platform);
    }
  });
});
