// Shared set-up of the mock screenshot scripts (agents-page-shots.mjs, nightly-updates-shots.mjs): one Chromium,
// the two sizes, a signed-in page per size / theme / language, a shot with the page-error and horizontal-overflow
// checks, and results.json at the end. PW_CHROMIUM=<chromium> uses another browser binary.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const SIZES = {
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 },
  mobile: {
    viewport: { width: 360, height: 780 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  },
};

export async function startShots({ base, out }) {
  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch(
    process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  );
  const problems = [];
  const shots = [];
  const signedIn = new Map();

  /** A signed-in page. `storage` is put into localStorage before the app starts (mock demo switches). */
  async function session({
    size,
    scheme = 'light',
    locale = 'en',
    username = 'aisyah',
    storage = {},
  }) {
    // One sign-in per user for the whole run (the login route is rate-limited): later pages reuse its cookie.
    const ctx = await browser.newContext({
      ...SIZES[size],
      baseURL: base,
      colorScheme: scheme,
      timezoneId: 'Asia/Kuala_Lumpur',
      storageState: signedIn.get(username),
    });
    await ctx.addInitScript(
      (entries) => {
        for (const [key, value] of entries) localStorage.setItem(key, value);
      },
      Object.entries({ 'wati.locale': locale, ...storage }),
    );
    if (!signedIn.has(username)) {
      const login = await ctx.request.post('/api/auth/login', {
        data: { username, password: 'demo-pass-123' },
        headers: { origin: base },
      });
      if (!login.ok()) throw new Error(`login failed: ${login.status()}`);
      signedIn.set(username, { cookies: (await ctx.storageState()).cookies, origins: [] });
    }
    const page = await ctx.newPage();
    page.on('pageerror', (e) => problems.push({ size, error: String(e) }));
    return { ctx, page };
  }

  const put = async (ctx, path, data) => {
    const r = await ctx.request.put(path, {
      data,
      headers: { origin: base, 'content-type': 'application/json' },
    });
    if (!r.ok()) throw new Error(`${path} ${JSON.stringify(data)}: ${r.status()}`);
  };

  /** The viewport, or one element (`target`) drawn in full on a tall page. */
  async function shoot(page, name, target) {
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    if (overflow) problems.push({ name, error: 'horizontal overflow' });
    const file = `${name}.png`;
    if (!target) {
      await page.screenshot({ path: join(out, file) });
    } else {
      const size = page.viewportSize();
      await page.setViewportSize({ width: size.width, height: 3600 });
      await page.waitForTimeout(300);
      await target.scrollIntoViewIfNeeded();
      await target.screenshot({ path: join(out, file) });
      await page.setViewportSize(size);
    }
    shots.push(file);
  }

  async function finish(extra = {}) {
    await browser.close();
    writeFileSync(
      join(out, 'results.json'),
      JSON.stringify({ shots, problems, ...extra }, null, 2),
    );
    console.log(`${shots.length} shots, ${problems.length} problems`);
    if (problems.length) {
      console.log(JSON.stringify(problems, null, 2));
      process.exitCode = 1;
    }
  }

  return { session, put, shoot, finish, problems, shots };
}
