import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Owner rule 2026-12-04: a dev build is for the team's own installs and is never released to users.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
const devBuild = read('scripts/dev-build.ps1');

const hasPwsh =
  spawnSync('pwsh', ['-NoProfile', '-Command', '1'], { encoding: 'utf8' }).status === 0;

describe('the dev scripts', () => {
  // A parse error stops the whole script before its first line (`"$dir:"` is a drive-scoped variable).
  it.skipIf(!hasPwsh).each(['dev-build.ps1', 'switch-build.ps1'])('%s parses', (name) => {
    const command = `$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${join(root, 'scripts', name)}', [ref]$null, [ref]$e); if ($e.Count) { $e | ForEach-Object { $_.Message + ' @' + $_.Extent.StartLineNumber }; exit 1 }`;
    const run = spawnSync('pwsh', ['-NoProfile', '-Command', command], { encoding: 'utf8' });
    expect(run.stdout + run.stderr).toBe('');
    expect(run.status).toBe(0);
  });
});

describe('dev builds never reach a user installer', () => {
  it('names every dev installer …-win-x64-DEV-<commit>.exe, which no release feed or updater accepts', () => {
    expect(devBuild).toMatch(/-replace '-win-x64\\\.exe\$', "-win-x64-DEV-\$devCommit\.exe"/);
    const devName = 'EzyChat-Enterprise-0.1.43-win-x64-DEV-aed7204-core-cf2a3715.exe';
    // The in-app updater and the release feeds pick the Windows installer by this exact ending.
    expect(read('apps/desktop/src/update-checker.ts')).toContain("suffix = 'win-x64.exe'");
    expect(devName.endsWith('-win-x64.exe')).toBe(false);
  });

  it('no release workflow or publish script uses the dev scripts or their builds folder', () => {
    const workflows = readdirSync(join(root, '.github', 'workflows')).filter((n) =>
      /\.ya?ml$/.test(n),
    );
    expect(workflows.length).toBeGreaterThan(0);
    for (const name of workflows) {
      const text = read(join('.github', 'workflows', name));
      expect(text, name).not.toMatch(/dev-build\.ps1|switch-build\.ps1|ezychat-builds|-DEV-/);
    }
  });

  it('the scripts are not packed into the app or the npm packages', () => {
    const builder = read('apps/desktop/electron-builder.yml');
    // It names other build scripts (comments, the sign hook); never the dev scripts or a .ps1.
    expect(builder).not.toMatch(/dev-build|switch-build|\.ps1/);
    for (const pkg of ['shared', 'wa', 'server']) {
      const files = JSON.parse(read(`packages/${pkg}/package.json`)).files ?? [];
      expect(files.join(','), pkg).not.toMatch(/scripts|\.ps1/);
    }
  });
});
