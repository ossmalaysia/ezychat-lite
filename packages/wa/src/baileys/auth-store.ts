import { access, mkdir } from 'node:fs/promises';
import type { AuthenticationState } from 'baileys';
import type { WaAuthStorage } from '../types.js';
import { renameWithRetry, useFileAuthState } from './file-auth-state.js';
import { createRemoteAuthStore } from './remote-auth-store.js';

export interface AuthStore {
  readonly dir: string;
  /** Load (or create) the multi-file auth state (crash-safe writes, see file-auth-state.ts). */
  load(): Promise<{ state: AuthenticationState; saveCreds: () => Promise<void> }>;
  /**
   * Moves the whole login aside (never deletes it) so the next link starts with a fresh one, and
   * returns where it went ('' when there was nothing to move). Owner rule 2026-12-04: no code path
   * removes or wipes a WhatsApp login; a wrong 401 or Log out must always be recoverable.
   */
  archive(): Promise<string>;
}

/** Name part of a moved-aside login: `<dir>.bak-logout-<epoch ms>`. Never pruned. */
export const BACKUP_MARK = '.bak-logout-';
/** Name part of a removed inbox's login folder: `<dir>.removed-<epoch ms>`. Never pruned. */
export const REMOVED_MARK = '.removed-';

/**
 * True for a folder name that `archiveFolder` made (a moved-aside login). Such a folder is not a live
 * login: the nightly backup and the Lite→Enterprise hand-over skip it, so each copy exists once.
 */
export function isArchivedLoginName(name: string): boolean {
  return /\.(bak-logout|removed)-\d+$/.test(name);
}

const errCode = (err: unknown): string | undefined => (err as NodeJS.ErrnoException)?.code;

/**
 * Renames `dir` to `<dir><mark><ts>` (retrying Windows locks); '' when `dir` does not exist.
 * A taken name gets the next millisecond, so an archive never replaces an older one.
 */
export async function archiveFolder(dir: string, mark = BACKUP_MARK): Promise<string> {
  let ts = Date.now();
  // A taken name (two archives in one millisecond) moves on: Windows reports a rename onto an
  // existing folder as EPERM, so look first instead of reading the error.
  while (await exists(`${dir}${mark}${ts}`)) ts++;
  const target = `${dir}${mark}${ts}`;
  try {
    await renameWithRetry(dir, target);
    return target;
  } catch (err) {
    if (errCode(err) === 'ENOENT') return '';
    throw err;
  }
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

export function createAuthStore(dir: string, storage?: WaAuthStorage): AuthStore {
  if (storage) return createRemoteAuthStore(dir, storage);
  return {
    dir,
    async load() {
      await mkdir(dir, { recursive: true });
      return useFileAuthState(dir);
    },
    archive: () => archiveFolder(dir),
  };
}
