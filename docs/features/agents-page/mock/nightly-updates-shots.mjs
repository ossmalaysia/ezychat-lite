// Screenshots of the proposed App updates card (nightly-updates) in the running seeded mock (run.ts --fake-wa):
// Settings → General at desktop 1280 px and phone 360 px (touch), light and dark, en/ms/zh-CN, for every
// "This computer" scenario (background service, no service, unpacked, other computer, updated last night, failed and
// went back, messages still sending, up to date), off and on, the time choice open and an unsaved change. Checks page
// errors and horizontal overflow on every shot. Ends with ../screenshots/results.json.
// Usage: node docs/features/nightly-updates/mock/nightly-updates-shots.mjs [baseUrl]   (PW_CHROMIUM=<chromium>)
import { join } from 'node:path';
import { startShots } from './shots-lib.mjs';

const BASE = process.argv[2] ?? 'http://localhost:7489';
// The App updates shots belong to the nightly-updates feature folder (this file is the clone kept by later mocks).
const OUT = join(import.meta.dirname, '..', 'screenshots', 'nightly-updates');
const { session, put, shoot, finish } = await startShots({ base: BASE, out: OUT });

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

await finish();
