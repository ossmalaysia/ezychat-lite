import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_MARK, REMOVED_MARK, archiveFolder, createAuthStore } from './auth-store.js';

let root: string | null = null;
afterEach(async () => {
  vi.useRealTimers();
  if (root) await rm(root, { recursive: true, force: true });
  root = null;
});

describe('auth store archive (owner rule 2026-12-04: a login is never deleted)', () => {
  it('moves the whole login aside with every file intact and never touches older copies', async () => {
    root = await mkdtemp(join(tmpdir(), 'wa-auth-'));
    const dir = join(root, 'wa-auth');
    await mkdir(dir);
    await writeFile(join(dir, 'creds.json'), '{"me":1}');
    await writeFile(join(dir, 'session-a.json'), '{}');
    const older = [100, 200, 300, 400, 500].map((ts) => `wa-auth${BACKUP_MARK}${ts}`);
    for (const name of older) await mkdir(join(root, name));
    await mkdir(join(root, 'wa-auth.bak-50')); // the 500 wipe's copy before 0.1.91

    const target = await createAuthStore(dir).archive();
    expect(target.startsWith(join(root, `wa-auth${BACKUP_MARK}`))).toBe(true);
    expect((await readdir(target)).sort()).toEqual(['creds.json', 'session-a.json']);
    expect(await readFile(join(target, 'creds.json'), 'utf-8')).toBe('{"me":1}');
    // Every older copy is still there: nothing is pruned any more.
    expect(await readdir(root)).toEqual(expect.arrayContaining([...older, 'wa-auth.bak-50']));
    // The next link starts with a fresh folder.
    expect(await readdir(root)).not.toContain('wa-auth');
  });

  it('returns nothing to do when there is no login folder', async () => {
    root = await mkdtemp(join(tmpdir(), 'wa-auth-'));
    expect(await createAuthStore(join(root, 'wa-auth')).archive()).toBe('');
  });

  it('never replaces an archive made in the same millisecond', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000);
    root = await mkdtemp(join(tmpdir(), 'wa-auth-'));
    const dir = join(root, 'wa-auth-inboxes', '7');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'creds.json'), 'first');
    const first = await archiveFolder(dir, REMOVED_MARK);
    await mkdir(dir);
    await writeFile(join(dir, 'creds.json'), 'second');
    const second = await archiveFolder(dir, REMOVED_MARK);
    expect(first).toBe(`${dir}${REMOVED_MARK}1000`);
    expect(second).not.toBe(first);
    expect(await readFile(join(first, 'creds.json'), 'utf-8')).toBe('first');
    expect(await readFile(join(second, 'creds.json'), 'utf-8')).toBe('second');
  });
});

describe('auth store load', () => {
  it('creates the folder and saves creds crash-safely (keeps the previous copy)', async () => {
    root = await mkdtemp(join(tmpdir(), 'wa-auth-'));
    const dir = join(root, 'wa-auth');
    const store = createAuthStore(dir);
    const { state, saveCreds } = await store.load();
    await saveCreds();
    Object.assign(state.creds, { registrationId: 99 });
    await saveCreds();
    expect((await readdir(dir)).sort()).toEqual(['creds.json', 'creds.json.prev']);
    expect((await store.load()).state.creds.registrationId).toBe(99);
  });

  it('refuses to start over when creds.json is damaged', async () => {
    root = await mkdtemp(join(tmpdir(), 'wa-auth-'));
    const dir = join(root, 'wa-auth');
    await mkdir(dir);
    await writeFile(join(dir, 'creds.json'), '{"noiseKey":');
    await expect(createAuthStore(dir).load()).rejects.toMatchObject({
      code: 'AUTH_CREDS_CORRUPT',
    });
  });
});
