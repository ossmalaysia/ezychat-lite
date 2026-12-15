// Screenshots of the proposed App updates card (nightly-updates) in the running seeded mock (run.ts --fake-wa):
// Settings → General at desktop 1280 px and phone 360 px (touch), light and dark, en/ms/zh-CN, for every
// "This computer" scenario (background service, no service, unpacked, other computer, updated last night, failed and
// went back, messages still sending, up to date), off and on, the time choice open and an unsaved change. Checks page
// errors and horizontal overflow on every shot. Ends with ../screenshots/results.json.
// Usage: node docs/features/nightly-updates/mock/nightly-updates-shots.mjs [baseUrl]   (PW_CHROMIUM=<chromium>)
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.argv[2] ?? 'http://localhost:7489';
const OUT = join(import.meta.dirname, '..', 'screenshots');
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch(
  process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
);
const problems = [];
const shots = [];
const sizes = {
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 },
  mobile: {
    viewport: { width: 360, height: 780 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  },
};

async function session({ size, scheme = 'light', locale = 'en' }) {
  const ctx = await browser.newContext({
    ...sizes[size],
    baseURL: BASE,
    colorScheme: scheme,
    timezoneId: 'Asia/Kuala_Lumpur',
  });
  await ctx.addInitScript((loc) => localStorage.setItem('wati.locale', loc), locale);
  const login = await ctx.request.post('/api/auth/login', {
    data: { username: 'aisyah', password: 'demo-pass-123' },
    headers: { origin: BASE },
  });
  if (!login.ok()) throw new Error(`login failed: ${login.status()}`);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push({ size, error: String(e) }));
  return { ctx, page };
}

const put = async (ctx, path, data) => {
  const r = await ctx.request.put(path, {
    data,
    headers: { origin: BASE, 'content-type': 'application/json' },
  });
  if (!r.ok()) throw new Error(`${path} ${JSON.stringify(data)}: ${r.status()}`);
};
const setScenario = (ctx, scenario) => put(ctx, '/api/mock/app-updates/scenario', { scenario });
const setSettings = (ctx, enabled, time = '03:00') =>
  put(ctx, '/api/mock/app-updates', { enabled, time });

async function openCard(page) {
  await page.goto('/admin/settings/general');
  const card = page.getByTestId('app-updates-settings');
  await card.waitFor();
  await card.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  return card;
}

async function shoot(page, name, target) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  if (overflow) problems.push({ name, error: 'horizontal overflow' });
  const file = `${name}.png`;
  if (!target) {
    await page.screenshot({ path: join(OUT, file) });
  } else {
    const size = page.viewportSize();
    await page.setViewportSize({ width: size.width, height: 3600 });
    await page.waitForTimeout(300);
    await target.scrollIntoViewIfNeeded();
    await target.screenshot({ path: join(OUT, file) });
    await page.setViewportSize(size);
  }
  shots.push(file);
}

const SCENARIOS = [
  ['service', false],
  ['service', true],
  ['standalone', false],
  ['unpacked', false],
  ['browser', true],
  ['updatedLastNight', true],
  ['failedRolledBack', true],
  ['waitingQuiet', true],
  ['upToDate', true],
];

for (const size of ['desktop', 'mobile']) {
  const { ctx, page } = await session({ size });
  for (const [scenario, enabled] of SCENARIOS) {
    await setScenario(ctx, scenario);
    await setSettings(ctx, enabled);
    const card = await openCard(page);
    await shoot(page, `${size}-${scenario}-${enabled ? 'on' : 'off'}`, card);
  }
  // Turning it on from off: unsaved change, time choice open, then saved.
  await setScenario(ctx, 'service');
  await setSettings(ctx, false);
  await openCard(page);
  await page.locator('#app-updates-enabled').click();
  await page.waitForTimeout(200);
  await shoot(page, `${size}-turn-on-unsaved`);
  await page.getByTestId('app-updates-time').click();
  await page.waitForTimeout(200);
  await shoot(page, `${size}-time-open`);
  await page.getByRole('option', { name: '02:00' }).click();
  await page.getByTestId('app-updates-save').click();
  await page.waitForTimeout(400);
  const card = await openCard(page);
  await shoot(page, `${size}-saved-0200`, card);
  await setSettings(ctx, false);
  await ctx.close();
}

for (const [scheme, locale] of [
  ['dark', 'en'],
  ['light', 'ms'],
  ['light', 'zh-CN'],
]) {
  for (const size of ['desktop', 'mobile']) {
    const { ctx, page } = await session({ size, scheme, locale });
    for (const [scenario, enabled] of [
      ['service', true],
      ['failedRolledBack', true],
      ['standalone', false],
    ]) {
      await setScenario(ctx, scenario);
      await setSettings(ctx, enabled);
      const card = await openCard(page);
      await shoot(page, `${size}-${scheme}-${locale}-${scenario}`, card);
    }
    await setSettings(ctx, false);
    await setScenario(ctx, 'service');
    await ctx.close();
  }
}

await browser.close();
writeFileSync(join(OUT, 'results.json'), JSON.stringify({ shots, problems }, null, 2));
console.log(`${shots.length} shots, ${problems.length} problems`);
if (problems.length) {
  console.log(JSON.stringify(problems, null, 2));
  process.exitCode = 1;
}
