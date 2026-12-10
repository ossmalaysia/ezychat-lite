import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { copyWorkerSources, importSpecifiers, workerSources } from './sw-sources.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tree = (files) => {
  const dir = mkdtempSync(join(tmpdir(), 'sw-sources-'));
  dirs.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('service worker sources', () => {
  it('reads static imports, export-from and side-effect imports', () => {
    const src = [
      "import { a } from './a';",
      'import {',
      '  b,',
      "} from '../b.js';",
      "export { c } from './c';",
      "import './d';",
      "import { e } from 'workbox-routing';",
    ].join('\n');
    expect(importSpecifiers(src)).toEqual(['./a', '../b.js', './c', './d', 'workbox-routing']);
  });

  it('follows relative imports through folders and keeps package imports as imports', () => {
    const dir = tree({
      'sw.ts':
        "import { x } from 'workbox-precaching';\nimport { r } from './sw-routes';\nimport { s } from './pwa/share';\n",
      'sw-routes.ts': "import { MEDIA } from '@ezychat/shared';\n",
      'pwa/share.ts': "import { k } from '../keys';\n",
      'keys.ts': 'export const k = 1;\n',
      'unused.ts': 'export const u = 1;\n',
    });
    expect(workerSources(dir, 'sw.ts').sort()).toEqual([
      'keys.ts',
      'pwa/share.ts',
      'sw-routes.ts',
      'sw.ts',
    ]);
  });

  it('copies each file to the same path in the output folder', () => {
    const dir = tree({ 'sw.ts': "import './pwa/share';\n", 'pwa/share.ts': 'export {};\n' });
    const out = join(dir, 'out');
    expect(copyWorkerSources(dir, out, 'sw.ts').sort()).toEqual(['pwa/share.ts', 'sw.ts']);
    expect(readFileSync(join(out, 'pwa', 'share.ts'), 'utf8')).toBe('export {};\n');
  });

  it('refuses an alias, a missing file and a path outside the folder', () => {
    expect(() =>
      workerSources(tree({ 'sw.ts': "import { a } from '@/lib/a';\n" }), 'sw.ts'),
    ).toThrow(/alias import/);
    expect(() =>
      workerSources(tree({ 'sw.ts': "import { a } from './gone';\n" }), 'sw.ts'),
    ).toThrow(/has no file/);
    expect(() => workerSources(tree({ 'sw.ts': "import { a } from '../up';\n" }), 'sw.ts')).toThrow(
      /leaves/,
    );
  });

  it("covers the app's real service worker, share target included", () => {
    const files = workerSources(join(root, 'apps', 'web', 'src'), 'sw.ts');
    expect(files).toEqual(expect.arrayContaining(['sw.ts', 'sw-routes.ts', 'pwa/share-target.ts']));
  });
});
