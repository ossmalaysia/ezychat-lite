// Nightly app updates: the night runner inside the Windows background service (design
// docs/features/nightly-updates/design.md, rules docs/nightly-updates.md). server-host starts it in `--mode service` on
// Windows. It checks the release feed, downloads the newest release, and inside the admin's install window (when no
// message is waiting to be sent) hands the install to the same verified helper as "Install update", started as SYSTEM
// through Task Scheduler (outside the service's process tree, so stopping the service does not stop it), with no
// broker and in night mode (publisher signature, open windows closed and reopened). One try a night; a version that
// did not come up is skipped. It meets the server in the same process on a registered global symbol (no port or file).
import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, win32 } from 'node:path';
import type { DesktopRelease } from '../../../../packages/shared/src/desktop-updates.js';
import type {
  AppUpdatesBlocked,
  AppUpdatesLast,
  AppUpdatesWaiting,
  NightlyHostReport,
  NightlyServerPort,
  NightlyUpdatesBridge,
} from '@ezychat/shared';
import { LITE_PRODUCT, activeProduct, type Product } from '../product.js';
import { psQuote } from '../service/windows.js';
import { GitHubUpdateChecker } from '../update-checker.js';
import { downloadRelease, verifyDownloadedRelease, type DownloadedRelease } from './download.js';
import {
  prepareUpdateInstall,
  updateInstallEligibility,
  type InstallContext,
  type InstallPlan,
} from './install.js';

/** Must equal NIGHTLY_BRIDGE_KEY in packages/shared/src/app-updates.ts (pinned by nightly.test.ts). */
export const NIGHTLY_BRIDGE_KEY = 'ezychat.nightlyUpdates.v1';
/** The publisher whose Authenticode signature a night install requires (both editions). */
export const NIGHTLY_PUBLISHER = 'Anchor Sprint Pte. Ltd.';
export const NIGHTLY_TICK_MS = 15 * 60_000;
export const NIGHTLY_CHECK_MS = 6 * 60 * 60_000;
/** Open web pages are told to close before the service stops. */
export const NIGHTLY_NOTICE_MS = 10_000;

export function nightlyBridge(): NightlyUpdatesBridge {
  const g = globalThis as unknown as Record<symbol, NightlyUpdatesBridge | undefined>;
  return (g[Symbol.for(NIGHTLY_BRIDGE_KEY)] ??= {});
}

/** Saved in <machine data>/updates/nightly.json. */
export interface NightlyState {
  /** The last night an install was tried (business-time date). */
  lastNight: string | null;
  /** Versions that were tried and did not come up: never tried again by night (a newer one is). */
  skip: string[];
  /** An install handed to the helper; resolved on the next start by the running version. */
  pending: { from: string; version: string; at: string } | null;
  last: AppUpdatesLast | null;
}

export const EMPTY_STATE: NightlyState = { lastNight: null, skip: [], pending: null, last: null };

export function parseState(raw: unknown): NightlyState {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_STATE };
  const v = raw as Partial<NightlyState>;
  const str = (x: unknown, max = 40) => (typeof x === 'string' && x.length <= max ? x : null);
  const pending =
    v.pending && str(v.pending.from) && str(v.pending.version) && str(v.pending.at)
      ? { from: v.pending.from, version: v.pending.version, at: v.pending.at }
      : null;
  const last =
    v.last &&
    (v.last.status === 'success' || v.last.status === 'rolled_back') &&
    str(v.last.from) &&
    str(v.last.version) &&
    str(v.last.at)
      ? { status: v.last.status, from: v.last.from, version: v.last.version, at: v.last.at }
      : null;
  return {
    lastNight: str(v.lastNight),
    skip: Array.isArray(v.skip) ? v.skip.filter((x): x is string => !!str(x)).slice(-20) : [],
    pending,
    last,
  };
}

/** After a restart: the pending install came up (running version = target) or did not (skipped from now on). */
export function resolvePending(
  state: NightlyState,
  currentVersion: string,
  now: Date,
): NightlyState {
  const p = state.pending;
  if (!p) return state;
  const ok = currentVersion === p.version;
  return {
    ...state,
    pending: null,
    skip: ok ? state.skip : [...state.skip.filter((x) => x !== p.version), p.version],
    last: {
      status: ok ? 'success' : 'rolled_back',
      from: p.from,
      version: p.version,
      at: now.toISOString(),
    },
  };
}

/** Which product this service runs, from the server's edition: Lite only for now (Enterprise: follow-up). */
export function productForEdition(edition: string): Product | null {
  return edition === LITE_PRODUCT.edition ? LITE_PRODUCT : null;
}

export interface NightlyRunnerOptions {
  platform: NodeJS.Platform;
  execPath: string;
  pid: number;
  currentVersion: string;
  machineDataDir: string;
  serviceRunDir: string;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  log?: (fields: Record<string, unknown>) => void;
  bridge?: NightlyUpdatesBridge;
  /** Seams for tests; the defaults run the real feed check, download, verification and helper. */
  checkRelease?: (product: Product) => Promise<DesktopRelease | null>;
  download?: (release: DesktopRelease, directory: string) => Promise<DownloadedRelease>;
  verify?: (artifact: DownloadedRelease, release: DesktopRelease) => Promise<void>;
  install?: (
    artifact: DownloadedRelease,
    context: InstallContext,
    controlRoot: string,
  ) => Promise<void>;
  readState?: () => Promise<NightlyState>;
  writeState?: (state: NightlyState) => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
  setInterval?: (fn: () => void, ms: number) => { unref?: () => void };
}

export class NightlyRunner {
  private blocked: AppUpdatesBlocked | null = null;
  private waiting: AppUpdatesWaiting | null = null;
  private release: DesktopRelease | null = null;
  private artifact: DownloadedRelease | null = null;
  private state: NightlyState = { ...EMPTY_STATE };
  private server: NightlyServerPort | null = null;
  private lastCheck = 0;
  private busy = false;
  private readonly now: () => Date;
  private readonly log: (fields: Record<string, unknown>) => void;
  private readonly bridge: NightlyUpdatesBridge;
  private readonly updatesDir: string;

  constructor(private readonly o: NightlyRunnerOptions) {
    this.now = o.now ?? (() => new Date());
    this.log = o.log ?? (() => undefined);
    this.bridge = o.bridge ?? nightlyBridge();
    this.updatesDir = join(o.machineDataDir, 'updates');
  }

  report(): NightlyHostReport {
    return {
      blocked: this.blocked,
      available: this.blocked ? null : (this.release?.version ?? null),
      waiting: this.waiting,
      last: this.state.last,
    };
  }

  /** Registers with the bridge; the server may register before or after. */
  async start(): Promise<void> {
    this.bridge.host = { report: () => this.report() };
    this.state = await (this.o.readState ?? (() => readStateFile(this.updatesDir)))().catch(() => ({
      ...EMPTY_STATE,
    }));
    if (this.state.pending) {
      this.state = resolvePending(this.state, this.o.currentVersion, this.now());
      this.log({
        nightly: 'result',
        status: this.state.last?.status,
        version: this.state.last?.version,
      });
      await this.save();
    }
    const attach = (server: NightlyServerPort) => {
      if (this.server) return;
      this.server = server;
      this.blocked = this.blockedFor(server);
      if (this.blocked) {
        this.log({ nightly: 'blocked', reason: this.blocked });
        return;
      }
      const timer = (this.o.setInterval ?? setInterval)(() => void this.tick(), NIGHTLY_TICK_MS);
      timer.unref?.();
      void this.tick();
    };
    this.bridge.onServer = attach;
    if (this.bridge.server) attach(this.bridge.server);
  }

  private blockedFor(server: NightlyServerPort): AppUpdatesBlocked | null {
    if (this.o.platform !== 'win32') return 'unsupported_os';
    const product = productForEdition(server.edition);
    // This process runs as Lite (the default product); another edition registers its product in a follow-up.
    if (!product || product.edition !== activeProduct().edition) return 'edition_unsupported';
    const eligible = updateInstallEligibility(this.context(), this.o.env ?? process.env);
    return eligible.eligible ? null : 'not_installed';
  }

  private context(): InstallContext {
    return {
      platform: 'win32',
      execPath: this.o.execPath,
      appBundle: null,
      // The night install has no user profile: its result is kept by this runner, not the desktop.
      userDataDir: this.updatesDir,
      machineDataDir: this.o.machineDataDir,
      serviceRunDir: this.o.serviceRunDir,
      serviceInstalled: true,
      oldPid: this.o.pid,
    };
  }

  private async save(): Promise<void> {
    await (this.o.writeState ?? ((s) => writeStateFile(this.updatesDir, s)))(this.state).catch(
      (err: unknown) => this.log({ nightly: 'state_write_failed', error: String(err) }),
    );
  }

  /** One pass: check (on, every 6 h), download, then install when inside tonight's window. */
  async tick(): Promise<void> {
    const server = this.server;
    if (!server || this.blocked || this.busy) return;
    this.busy = true;
    try {
      if (!server.settings().enabled) {
        this.waiting = null;
        return;
      }
      const now = this.now();
      if (!this.release || now.getTime() - this.lastCheck >= NIGHTLY_CHECK_MS) {
        this.lastCheck = now.getTime();
        const release = await (this.o.checkRelease ?? defaultCheck(this.o.currentVersion))(
          activeProduct(),
        );
        this.release = release && !this.state.skip.includes(release.version) ? release : null;
        if (this.artifact && this.artifact.version !== this.release?.version) this.artifact = null;
      }
      const release = this.release;
      if (!release) return;
      if (!this.artifact) {
        this.artifact = await (this.o.download ?? defaultDownload)(
          release,
          join(this.updatesDir, 'downloads'),
        );
        this.log({ nightly: 'downloaded', version: release.version });
      }
      const night = server.night(now);
      if (!night || night === this.state.lastNight) return;
      if (server.pendingSends() > 0) {
        this.waiting = 'sending';
        return;
      }
      this.waiting = null;
      await this.install(server, release, this.artifact, night);
    } catch (err) {
      this.log({ nightly: 'error', error: err instanceof Error ? err.message : String(err) });
    } finally {
      this.busy = false;
    }
  }

  private async install(
    server: NightlyServerPort,
    release: DesktopRelease,
    artifact: DownloadedRelease,
    night: string,
  ): Promise<void> {
    this.state = { ...this.state, lastNight: night };
    await this.save();
    await (this.o.verify ?? ((a, r) => verifyDownloadedRelease(a, r)))(artifact, release);
    server.installStarting(release.version);
    this.log({ nightly: 'installing', from: this.o.currentVersion, version: release.version });
    await (this.o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(NIGHTLY_NOTICE_MS);
    this.state = {
      ...this.state,
      pending: {
        from: this.o.currentVersion,
        version: release.version,
        at: this.now().toISOString(),
      },
    };
    await this.save();
    try {
      await (this.o.install ?? defaultInstall)(
        artifact,
        this.context(),
        join(this.updatesDir, 'control'),
      );
      // Accepted: the helper now stops this service; the next start reads the result.
    } catch (err) {
      // The helper never took over: nothing was replaced. Do not try this version again by night.
      this.state = resolvePending(this.state, this.o.currentVersion, this.now());
      this.artifact = null;
      this.release = null;
      await this.save();
      throw err;
    }
  }
}

async function readStateFile(dir: string): Promise<NightlyState> {
  return parseState(JSON.parse(await readFile(join(dir, 'nightly.json'), 'utf8')));
}

async function writeStateFile(dir: string, state: NightlyState): Promise<void> {
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, 'nightly.json.tmp');
  await writeFile(tmp, JSON.stringify(state), { mode: 0o600 });
  await rename(tmp, join(dir, 'nightly.json'));
}

const defaultCheck =
  (currentVersion: string) =>
  async (product: Product): Promise<DesktopRelease | null> => {
    const checker = new GitHubUpdateChecker({
      currentVersion,
      platform: 'win32',
      arch: process.arch,
      isHost: () => true,
      product,
    });
    const state = await checker.check();
    return state.status === 'available' && state.release?.downloadUrl ? state.release : null;
  };

const defaultDownload = (release: DesktopRelease, directory: string) =>
  downloadRelease(release, { directory });

function run(file: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) =>
    execFile(file, args, { windowsHide: true, timeout: 60_000 }, (err) =>
      err ? reject(err) : resolve(),
    ),
  );
}

const powershell = () =>
  win32.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );

/** The scheduled task that runs the helper as SYSTEM (one per product, replaced each night). */
export function nightlyTaskName(serviceId: string): string {
  return `${serviceId}-nightly-update`;
}

/** PowerShell that registers and starts the helper task as SYSTEM (exported for tests). */
export function buildSystemTaskCommand(serviceId: string, scriptFile: string): string {
  const name = psQuote(nightlyTaskName(serviceId));
  const exe = psQuote(powershell());
  const args = psQuote(`-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${scriptFile}"`);
  return [
    `$ErrorActionPreference = 'Stop'`,
    `$principal = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\\SYSTEM' -LogonType ServiceAccount -RunLevel Highest`,
    `Register-ScheduledTask -TaskName ${name} -Action (New-ScheduledTaskAction -Execute ${exe} -Argument ${args}) -Principal $principal -Force | Out-Null`,
    `Start-ScheduledTask -TaskName ${name}`,
  ].join('; ');
}

/** The control folder and helper script live in a folder only SYSTEM and Administrators can open. */
async function protectedFolder(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await run('icacls', [
    dir,
    '/inheritance:r',
    '/grant:r',
    '*S-1-5-18:(OI)(CI)F',
    '*S-1-5-32-544:(OI)(CI)F',
    '/Q',
  ]);
}

async function defaultInstall(
  artifact: DownloadedRelease,
  context: InstallContext,
  controlRoot: string,
): Promise<void> {
  await protectedFolder(controlRoot);
  const handoff = await prepareUpdateInstall({
    artifact,
    context,
    nightly: { signer: NIGHTLY_PUBLISHER },
    dependencies: {
      controlRoot,
      // No signed-in person to report to: this runner keeps the result.
      launchBroker: async () => undefined,
      launchElevated: async (plan: InstallPlan, script: string) => {
        const file = join(plan.controlDir, 'install.ps1');
        await writeFile(file, '\uFEFF' + script, { mode: 0o600 });
        await run(powershell(), [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          buildSystemTaskCommand(activeProduct().serviceId, file),
        ]);
      },
    },
  });
  await handoff.commit();
}

/**
 * server-host's entry: starts the runner in a Windows service process. `--data` is the machine data folder,
 * WATI_PORT_FILE sits in the service run folder.
 */
export async function startNightlyUpdates(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<NightlyRunner | null> {
  const flag = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const data = flag('data');
  if (process.platform !== 'win32' || flag('mode') !== 'service' || !data || !env.WATI_PORT_FILE)
    return null;
  const runner = new NightlyRunner({
    platform: process.platform,
    execPath: process.execPath,
    pid: process.pid,
    currentVersion: env.WATI_VERSION ?? '0.0.0',
    machineDataDir: data,
    serviceRunDir: dirname(env.WATI_PORT_FILE),
    env,
    log: (fields) =>
      process.stdout.write(`${JSON.stringify({ mod: 'nightly-updates', ...fields })}\n`),
  });
  await runner.start();
  return runner;
}
