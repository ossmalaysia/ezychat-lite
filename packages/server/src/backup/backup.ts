import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { cp, mkdir, readdir, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { isArchivedLoginName } from '@ezychat/wa';
import type { DB } from '../db/index.js';

/** Number of backups of each kind (db file, wa-auth dir, wa-auth-inboxes dir) that are kept. */
export const BACKUP_KEEP = 7;

const pad = (n: number) => String(n).padStart(2, '0');

/** Local-date stamp `YYYYMMDD`. */
export function backupStamp(now: Date): string {
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
}

export function backupsDir(dataDir: string): string {
  return join(dataDir, 'backups');
}

/** True when the database backup for `now`'s local date already exists. */
export function hasBackupFor(dataDir: string, now: Date = new Date()): boolean {
  return existsSync(join(backupsDir(dataDir), `app-${backupStamp(now)}.db`));
}

/** A moved-aside login (Log out, Link again, removed inbox) at the top of a copied folder. */
const copyFilter = (src: string) => (p: string) =>
  !(dirname(p) === src && isArchivedLoginName(basename(p)));

function prune(dir: string, re: RegExp, keep: number): void {
  const names = readdirSync(dir)
    .filter((n) => re.test(n))
    .sort(); // YYYYMMDD sorts chronologically
  for (const n of names.slice(0, Math.max(0, names.length - keep))) {
    rmSync(join(dir, n), { recursive: true, force: true });
  }
}

/** Days a pre-merge backup (`app-premerge-YYYYMMDD.db`) is kept; the daily rotation ignores it. */
export const PREMERGE_KEEP_DAYS = 30;

function prunePremerge(dir: string, now: Date): void {
  // Calendar days (not 30 * 24h) so a DST change cannot shift the cutoff by a day.
  const cutoff = backupStamp(
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - PREMERGE_KEEP_DAYS),
  );
  for (const n of readdirSync(dir)) {
    // labelled: <kind>-<label>-YYYYMMDD[-HHMMSS[-N]][.db] (date-only names are the older format)
    // `wa-auth-inboxes-YYYYMMDD` is a daily copy (pruned by count), not `wa-auth` labelled "inboxes"
    const m =
      /^(?:app|wa-auth(?:-inboxes)?)-(?!inboxes-\d{8}$)[a-z]+-(\d{8})(?:-\d{6}(?:-\d+)?)?(?:\.db)?$/.exec(
        n,
      );
    if (m && m[1]! < cutoff) rmSync(join(dir, n), { recursive: true, force: true });
  }
}

const LABEL_RE = /^[a-z]+$/;

/** Local time `HHMMSS`. */
const timeStamp = (now: Date) =>
  `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;

/** First `<label>-YYYYMMDD-HHMMSS[-N]` stamp whose db file and WhatsApp dirs do not exist yet. */
function freshLabelledStamp(dir: string, label: string, now: Date): string {
  const base = `${label}-${backupStamp(now)}-${timeStamp(now)}`;
  for (let i = 1; ; i++) {
    const stamp = i === 1 ? base : `${base}-${i}`;
    if (
      !existsSync(join(dir, `app-${stamp}.db`)) &&
      !existsSync(join(dir, `wa-auth-${stamp}`)) &&
      !existsSync(join(dir, `wa-auth-inboxes-${stamp}`))
    ) {
      return stamp;
    }
  }
}

/**
 * Synchronous backup: `VACUUM INTO backups/app-YYYYMMDD.db` plus a copy of `wa-auth` (inbox 1) and of
 * `wa-auth-inboxes` (every other inbox's WhatsApp folder, as `wa-auth-inboxes-<stamp>/<id>`); the
 * sources are only read, never moved. Must not run
 * inside a SQLite transaction (VACUUM INTO fails there). Daily backups (same-day overwritten) keep
 * the newest 7. A labelled backup (`app-<label>-YYYYMMDD-HHMMSS.db`) never overwrites an existing
 * one and is kept PREMERGE_KEEP_DAYS calendar days. Returns the db backup path.
 */
export function runBackupSync(
  dataDir: string,
  db: DB,
  now: Date = new Date(),
  opts: { label?: string } = {},
): string {
  if (db.inTransaction) throw new Error('runBackupSync cannot run inside a SQLite transaction');
  if (opts.label !== undefined && !LABEL_RE.test(opts.label)) {
    throw new Error(`invalid backup label: ${JSON.stringify(opts.label)}`);
  }
  const dir = backupsDir(dataDir);
  mkdirSync(dir, { recursive: true });
  const { label } = opts;
  const labelled = label !== undefined;
  const stamp = labelled ? freshLabelledStamp(dir, label, now) : backupStamp(now);

  const dbFile = join(dir, `app-${stamp}.db`);
  if (!labelled) rmSync(dbFile, { force: true });
  db.prepare('VACUUM INTO ?').run(dbFile);

  for (const folder of ['wa-auth', 'wa-auth-inboxes']) {
    const src = join(dataDir, folder);
    if (!existsSync(src)) continue;
    const dst = join(dir, `${folder}-${stamp}`);
    if (!labelled) rmSync(dst, { recursive: true, force: true });
    // A moved-aside login (Log out, Link again, removed inbox) is not copied again every night.
    cpSync(src, dst, {
      recursive: true,
      filter: copyFilter(src),
    });
  }

  prune(dir, /^app-\d{8}\.db$/, BACKUP_KEEP);
  prune(dir, /^wa-auth-\d{8}$/, BACKUP_KEEP);
  prune(dir, /^wa-auth-inboxes-\d{8}$/, BACKUP_KEEP);
  prunePremerge(dir, now);
  return dbFile;
}

async function pruneAsync(dir: string, re: RegExp, keep: number): Promise<void> {
  const names = (await readdir(dir)).filter((n) => re.test(n)).sort();
  for (const n of names.slice(0, Math.max(0, names.length - keep))) {
    await rm(join(dir, n), { recursive: true, force: true });
  }
}

/**
 * The daily backup (startup check and every 24 h), the same files as runBackupSync but without blocking the
 * event loop: the database through SQLite's online backup (`db.backup`, copied in steps) and the WhatsApp folders
 * through `fs.promises.cp`. A synchronous `VACUUM INTO` + `cpSync` of thousands of login key files froze a server
 * for more than a minute right after a start (2026-12-04: a start never answered its health check and its logs
 * were lost). Each copy is written under a `.tmp-` name and renamed when complete, so a backup that is cut off
 * never counts as today's (`hasBackupFor`) and the next start tries again.
 */
export async function runBackup(dataDir: string, db: DB, now: Date = new Date()): Promise<string> {
  const dir = backupsDir(dataDir);
  await mkdir(dir, { recursive: true });
  const stamp = backupStamp(now);
  const tmpMark = `.tmp-${process.pid}`;

  const dbFile = join(dir, `app-${stamp}.db`);
  const dbTmp = `${dbFile}${tmpMark}`;
  await rm(dbTmp, { force: true });
  await db.backup(dbTmp);

  for (const folder of ['wa-auth', 'wa-auth-inboxes']) {
    const src = join(dataDir, folder);
    if (!existsSync(src)) continue;
    const dst = join(dir, `${folder}-${stamp}`);
    const tmp = `${dst}${tmpMark}`;
    await rm(tmp, { recursive: true, force: true });
    await cp(src, tmp, { recursive: true, filter: copyFilter(src) });
    await rm(dst, { recursive: true, force: true });
    await rename(tmp, dst);
  }
  // The database last: it is what marks today's backup as done.
  await rm(dbFile, { force: true });
  await rename(dbTmp, dbFile);

  await pruneAsync(dir, /^app-\d{8}\.db$/, BACKUP_KEEP);
  await pruneAsync(dir, /^wa-auth-\d{8}$/, BACKUP_KEEP);
  await pruneAsync(dir, /^wa-auth-inboxes-\d{8}$/, BACKUP_KEEP);
  prunePremerge(dir, now);
  return dbFile;
}
