import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, 'switch-build.ps1');
const source = readFileSync(script, 'utf8');
const pwsh = spawnSync('pwsh', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], {
  encoding: 'utf8',
});
// The script installs a Windows service and its path guards use Windows paths (`C:\…`, `\` separators):
// on macOS/Linux .NET reads `\` as part of a file name, so the guard checks there test nothing real.
const hasPwsh = pwsh.status === 0 && process.platform === 'win32';

describe('switch-build.ps1', () => {
  it.skipIf(!hasPwsh)('passes its self-test (feeds, download hosts, path guards, pruning)', () => {
    const run = spawnSync('pwsh', ['-NoProfile', '-File', script, '-SelfTest'], {
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(run.stdout + run.stderr).toContain('SELFTEST OK');
    expect(run.status).toBe(0);
  });

  it('never deletes data or a WhatsApp login: each Remove-Item targets a stage, the program folder or the download', () => {
    // Owner rule 2026-12-04 (AGENTS.md security invariants): a login is never deleted.
    expect(source).not.toMatch(/wa-auth/);
    const removals = source
      .split('\n')
      .filter((line) => /\bRemove-Item\b/.test(line) && !line.trimStart().startsWith('#'));
    expect(removals.length).toBeGreaterThan(0);
    for (const line of removals) {
      const target = /Remove-Item\s+-LiteralPath\s+(\$[\w.]+)/.exec(line)?.[1];
      // Remove-OldStages removes a stage folder ($path, checked to be under the switch folder);
      // -Latest removes its download.
      expect(['$path', '$download'], line).toContain(target);
    }
    expect(source).toMatch(/if \(-not \(Test-IsUnder \$path \$switchRoot\)\) \{ continue \}/);
  });

  it('mirrors (robocopy /MIR removes extra files) only between the program folder and its stage copy', () => {
    const calls = [...source.matchAll(/^\s*(?:\$\w+ = \{[^}]*)?Copy-Mirror (\$\w+) (\$\w+)/gm)].map(
      (m) => `${m[1]} ${m[2]}`,
    );
    expect(calls.sort()).toEqual(
      ['$backup $programDir', '$programDir $backup', '$source $ProgramDir'].sort(),
    );
    expect(source).toMatch(/Refusing to mirror into the data folder/);
  });

  it('runs the service only from the program folder the installer writes (never a build folder)', () => {
    expect(source).toMatch(/'\/S', \('\/D=' \+ \$ProgramDir\)/);
    // Nothing writes the service configuration or points it elsewhere.
    expect(source).not.toMatch(/<executable>|sc(\.exe)? config/);
  });
});
