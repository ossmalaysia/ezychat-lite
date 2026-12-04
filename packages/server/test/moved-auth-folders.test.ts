import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { authFolders } from '../src/moved.js';

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

describe('authFolders (the live WhatsApp login folders a hand-over moves)', () => {
  it('lists the live logins and never a moved-aside or already moved one', () => {
    dir = mkdtempSync(join(tmpdir(), 'auth-folders-'));
    mkdirSync(join(dir, 'wa-auth'));
    mkdirSync(join(dir, 'wa-auth.bak-logout-1700000000000'));
    for (const name of ['2', '3.moved', '2.bak-logout-1700000000000', '4.removed-1700000000001'])
      mkdirSync(join(dir, 'wa-auth-inboxes', name), { recursive: true });
    expect(authFolders(dir)).toEqual(['wa-auth', 'wa-auth-inboxes/2']);
  });
});
