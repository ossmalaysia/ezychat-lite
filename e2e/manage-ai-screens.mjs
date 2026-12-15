// Screens of "Can manage AI agents" (docs/manage-ai-agents.md) in a running Dev Build started fresh with
//   npx tsx packages/server/src/cli.ts --data <temp> --port 7492 --fake-wa --mode dev --max-inboxes 3 --web-dist apps/web/dist
// Desktop 1280 px and mobile 360 px (touch), light and dark: the Members list with the "Manages AI" badge and
// Edit member with the tick (off for a new member, on for one who has it). Reports page errors and horizontal
// overflow. Usage: node e2e/manage-ai-screens.mjs <port> <outDir>   (PW_CHROMIUM=<chromium> if needed)
/* global document -- used inside page.evaluate (runs in the browser) */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { cookieSession } from './devbuild-client.mjs';

const PORT = Number(process.argv[2] ?? 7492);
if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65535)
  throw new Error('The port must be an integer between 1024 and 65535.');
const inside = (base, path) => {
  const rel = relative(base, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};
const repo = resolve(import.meta.dirname, '..');
const OUT = resolve(repo, process.argv[3] ?? 'manage-ai-screens');
if (!inside(repo, OUT) && !inside(resolve(tmpdir()), OUT))
  throw new Error('The output folder must be inside the repository or the temp folder.');
const BASE = `http://127.0.0.1:${PORT}`;
mkdirSync(OUT, { recursive: true });

// Seed: an admin, two team members of inbox 1; Daniel can manage AI agents, Mei cannot.
const api = cookieSession(BASE);
const admin = { username: 'aisyah', displayName: 'Aisyah', password: 'demo-pass-123' };
if ((await api('GET', '/setup/status')).json.needsSetup) await api('POST', '/setup/admin', admin);
await api('POST', '/auth/login', { username: admin.username, password: admin.password });
await api('PATCH', '/inboxes/1', { name: 'Key accounts' });
let users = (await api('GET', '/users')).json.users;
for (const [username, displayName] of [
  ['daniel', 'Daniel Tan'],
  ['mei', 'Mei Ling'],
])
  if (!users.some((u) => u.username === username))
    await api('POST', '/users', {
      username,
      displayName,
      role: 'agent',
      password: `${username}-pass-123`, // NOSONAR: throwaway password of a temp Dev Build user
    });
users = (await api('GET', '/users')).json.users;
for (const u of users.filter((x) => x.role === 'agent' && x.kind !== 'ai'))
  await api('PUT', `/users/${u.id}/inboxes`, { inboxIds: [1] });
const daniel = users.find((u) => u.username === 'daniel');
await api('PATCH', `/users/${daniel.id}`, { canManageAi: true });

const browser = await chromium.launch(
  process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
);
const problems = [];
const passed = [];
const sizes = {
  desktop: { viewport: { width: 1280, height: 860 } },
  mobile: { viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true },
};

for (const scheme of ['light', 'dark'])
  for (const size of Object.keys(sizes)) {
    const ctx = await browser.newContext({ ...sizes[size], baseURL: BASE, colorScheme: scheme });
    const login = await ctx.request.post('/api/auth/login', {
      data: { username: admin.username, password: admin.password },
      headers: { origin: BASE },
    });
    if (!login.ok()) throw new Error(`login ${login.status()}`);
    const page = await ctx.newPage();
    const suffix = scheme === 'dark' ? `${size}-dark` : size;
    page.on('pageerror', (e) => problems.push(`${suffix} pageerror: ${e.message}`));
    const shot = async (name) => {
      await page.waitForTimeout(450);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      );
      if (overflow) problems.push(`${suffix} ${name}: horizontal overflow`);
      await page.screenshot({ path: join(OUT, `${name}-${suffix}.png`) });
      passed.push(`${name}-${suffix}`);
    };
    const edit = async (name) => {
      await page.goto('/admin/members');
      // phone rows: an icon button named "Edit <name>"; desktop table rows: a button named "Edit"
      const button =
        size === 'mobile'
          ? page.getByRole('button', { name: `Edit ${name}` })
          : page.locator('tr').filter({ hasText: name }).getByRole('button', { name: 'Edit' });
      await button.filter({ visible: true }).first().click();
      const box = page.getByRole('dialog').getByRole('checkbox', { name: /Can manage AI agents/ });
      await box.waitFor();
      await box.scrollIntoViewIfNeeded();
    };
    try {
      await page.goto('/admin/members');
      // the desktop table stays in the page on a phone, hidden: wait for a badge that shows
      await page.getByTestId('manage-ai-badge').filter({ visible: true }).first().waitFor();
      await shot('manage-ai-01-members');
      await edit('Mei Ling');
      await shot('manage-ai-02-edit-off');
      await page.keyboard.press('Escape');
      await edit('Daniel Tan');
      await shot('manage-ai-03-edit-on');
    } catch (e) {
      problems.push(`${suffix}: ${e.message.split('\n')[0]}`);
      // what the page showed when the step failed (not a library shot: the name starts with "_")
      await page.screenshot({ path: join(OUT, `_failed-${suffix}.png`) }).catch(() => {});
    }
    await ctx.close();
  }
await browser.close();
console.log(`${passed.length} screenshots in ${OUT}`);
if (problems.length) {
  console.log(problems.join('\n'));
  process.exit(1);
}
