// The service worker ships as source (an edition's vite-plugin-pwa compiles it), so every file it imports
// by a relative path must ship beside it. This follows the import graph from the entry instead of a
// hand-kept list: a new import in sw.ts ships by itself, and a path the package cannot hold fails the build.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

const IMPORT =
  /(?:^|\n)\s*(?:import|export)\b[^'"]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g;

/** The module specifiers of every static import/export-from in `source`. */
export function importSpecifiers(source) {
  return [...source.matchAll(IMPORT)].map((m) => m[1] ?? m[2]);
}

/**
 * Every file under `srcDir` that `entry` (a path relative to `srcDir`) reaches through relative imports,
 * entry included, as paths relative to `srcDir`. Package imports (`workbox-*`, `@ezychat/shared`) stay
 * imports. Throws on an alias (`@/…`) or a relative import that leaves `srcDir` or has no `.ts` file.
 */
export function workerSources(srcDir, entry) {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const spec of importSpecifiers(readFileSync(join(srcDir, file), 'utf8'))) {
      if (spec.startsWith('@/')) {
        throw new Error(
          `${file}: alias import '${spec}' cannot ship in the service worker source; use a relative path`,
        );
      }
      if (!spec.startsWith('.')) continue;
      const target = normalize(join(dirname(file), spec.replace(/\.(?:js|ts)$/, '') + '.ts'));
      if (target.startsWith('..')) throw new Error(`${file}: '${spec}' leaves ${srcDir}`);
      if (!existsSync(join(srcDir, target)))
        throw new Error(`${file}: '${spec}' has no file ${target}`);
      visit(target.split('\\').join('/'));
    }
  };
  visit(entry);
  return [...seen];
}

/** Copies the worker sources of `entry` from `srcDir` to the same relative paths under `outDir`. */
export function copyWorkerSources(srcDir, outDir, entry) {
  const files = workerSources(srcDir, entry);
  for (const file of files) {
    const to = join(outDir, file);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(join(srcDir, file), to);
  }
  return files;
}
