// Screenshots of the proposed Google Contacts sync (google-contacts) in the running seeded mock
// (run.ts --fake-wa), desktop 1280 px and mobile 360 px (touch), light and dark: // Settings → Contact sync, Overview (not connected, consent, syncing, synced, expired, Google unreachable), Disconnect, Settings,
// and Customer details with the Google Contacts line (filled from Google, saved by EzyChat).
// State lives in the browser (localStorage), so every context starts empty.
// Reports page errors and horizontal overflow; ends with screenshots/results.json.
// Usage: node docs/features/google-contacts/mock/contacts-shots.mjs [baseUrl]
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
const passed = [];
const sizes = {
  desktop: { viewport: { width: 1280, height: 860 } },
  mobile: { viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true },
};
const AHMAD = encodeURIComponent('60125550142@s.whatsapp.net');
const FARAH = encodeURIComponent('60123110021@s.whatsapp.net');

for (const scheme of ['light', 'dark'])
  for (const [sizeName, size] of Object.entries(sizes)) {
    const suffix = `${sizeName}-${scheme}`;
    const ctx = await browser.newContext({
      ...size,
      baseURL: BASE,
      colorScheme: scheme,
      timezoneId: 'Asia/Kuala_Lumpur',
      deviceScaleFactor: 2,
    });
    const login = await ctx.request.post('/api/auth/login', {
      data: { username: 'aisyah', password: 'demo-pass-123' },
      headers: { origin: BASE },
    });
    if (!login.ok()) throw new Error(`login failed ${login.status()}`);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => problems.push(`${suffix} pageerror: ${e.message}`));
    const shot = async (name, full = false) => {
      await page.waitForTimeout(450);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      );
      if (overflow) problems.push(`${suffix} ${name}: horizontal overflow`);
      await page.screenshot({ path: join(OUT, `${name}-${suffix}.png`), fullPage: full });
      passed.push(`${name}-${suffix}`);
    };
    const only = process.env.ONLY?.split(',');
    const step = async (name, run) => {
      if (only && !only.includes(name)) return;
      try {
        await run();
      } catch (e) {
        problems.push(`${suffix} ${name}: ${e.message.split('\n')[0]}`);
        await page.keyboard.press('Escape').catch(() => {});
      }
    };
    const dialog = () => page.getByRole('dialog');
    const account = () => page.getByTestId('google-contacts-account');

    await step('gallery', async () => {
      // Settings → Contact sync (desktop side menu, phone Settings list); Connectors no longer lists it.
      await page.goto('/admin');
      await page.getByRole('link', { name: 'Contact sync' }).first().waitFor();
      await shot('01-settings-menu');
    });
    await step('overview', async () => {
      await page.goto('/admin/contact-sync');
      await account().waitFor();
      await shot('02-overview-not-connected', true);
      await page.getByRole('button', { name: 'Connect Google Contacts' }).click();
      await dialog().waitFor();
      await shot('03-consent');
      await dialog().getByRole('button', { name: 'Allow' }).click();
      await page.getByText('Syncing with Google').waitFor();
      await account().scrollIntoViewIfNeeded();
      await shot('04-syncing');
      await page.getByTestId('google-contacts-last-sync').waitFor();
      await account().scrollIntoViewIfNeeded();
      await shot('05-synced');
      await shot('05-synced-full', true);
    });
    await step('states', async () => {
      const mock = page.getByTestId('mock-contacts-controls');
      await mock.getByRole('button', { name: 'Sign-in expired' }).click();
      await account().scrollIntoViewIfNeeded();
      await shot('06-expired');
      await mock.getByRole('button', { name: 'Google unavailable' }).click();
      await page.getByRole('button', { name: 'Sync now' }).click();
      await page.getByText('could not reach Google').first().waitFor();
      await account().scrollIntoViewIfNeeded();
      await shot('07-unreachable');
      await mock.getByRole('button', { name: 'Working' }).click();
      await page.getByRole('button', { name: 'Sync now' }).click();
      await page.getByText('Last sync').waitFor();
    });
    await step('settings', async () => {
      await page.getByRole('tab', { name: 'Settings' }).click();
      await page.getByTestId('google-contacts-settings').waitFor();
      await shot('08-settings');
      await page.getByLabel('Every new chat').click();
      await shot('09-settings-every-chat');
      await page.getByLabel('Every new chat').click();
    });
    await step('customer', async () => {
      await page.goto(`/chats/${AHMAD}?customer=1`);
      await page.getByTestId('customer-google-contact').waitFor();
      await shot('10-customer-from-google');
      await page.goto(`/chats/${FARAH}?customer=1`);
      await page.getByTestId('customer-google-contact').waitFor();
      await shot('11-customer-saved-to-google');
    });
    await step('disconnect', async () => {
      await page.goto('/admin/contact-sync');
      await account().waitFor();
      await page.getByRole('button', { name: 'Disconnect', exact: true }).first().click();
      const confirm = page.getByRole('alertdialog');
      await confirm.waitFor();
      await shot('12-disconnect');
      await confirm.getByRole('button', { name: 'Disconnect' }).click();
      await page.getByRole('button', { name: 'Connect Google Contacts' }).waitFor();
    });
    await ctx.close();
  }

await browser.close();
writeFileSync(join(OUT, 'results.json'), JSON.stringify({ passed, problems }, null, 2));
console.log(`${passed.length} screenshots, ${problems.length} problems`);
for (const p of problems) console.log(' -', p);
