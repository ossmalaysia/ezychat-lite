// Screenshots of the proposed nightly switch in the desktop Status & Service window (nightly-updates), from the
// static status-mock (real status.html/css/js plus mock-bridge.js). Window width 680 px, light and dark,
// en/ms/zh-CN, every scenario off and on. Checks page errors and horizontal overflow.
// Usage: node docs/features/nightly-updates/status-mock/status-shots.mjs   (PW_CHROMIUM=<chromium>)
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';

const ROOT = import.meta.dirname;
const OUT = join(ROOT, '..', 'screenshots', 'status-window');
mkdirSync(OUT, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const path = normalize(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
  let body;
  try {
    body = readFileSync(join(ROOT, path));
  } catch {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'text/plain' });
  res.end(body);
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const BASE = `http://127.0.0.1:${server.address().port}/index.html`;

const browser = await chromium.launch(
  process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
);
const problems = [];
const shots = [];

async function shot(name, query, scheme = 'light') {
  const ctx = await browser.newContext({
    viewport: { width: 680, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: scheme,
    timezoneId: 'Asia/Kuala_Lumpur',
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push({ name, error: String(e) }));
  await page.goto(`${BASE}?${new URLSearchParams(query)}`);
  await page.waitForTimeout(400);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  if (overflow) problems.push({ name, error: 'horizontal overflow' });
  await page.locator('#updates-card').screenshot({ path: join(OUT, `${name}.png`) });
  shots.push(`${name}.png`);
  await ctx.close();
}

const SCENARIOS = [
  ['service', 'off'],
  ['service', 'on'],
  ['standalone', 'off'],
  ['unpacked', 'off'],
  ['updatedLastNight', 'on'],
  ['failedRolledBack', 'on'],
  ['waitingQuiet', 'on'],
  ['upToDate', 'on'],
];
for (const [scenario, nightly] of SCENARIOS)
  await shot(`en-${scenario}-${nightly}`, { lang: 'en', scenario, nightly });
for (const lang of ['ms', 'zh-CN'])
  for (const [scenario, nightly] of [
    ['service', 'on'],
    ['failedRolledBack', 'on'],
    ['standalone', 'off'],
  ])
    await shot(`${lang}-${scenario}-${nightly}`, { lang, scenario, nightly });
for (const [scenario, nightly] of [
  ['service', 'on'],
  ['standalone', 'off'],
])
  await shot(`dark-en-${scenario}-${nightly}`, { lang: 'en', scenario, nightly }, 'dark');

// The whole window once, with the service card under it (where the screenshot came from).
{
  const ctx = await browser.newContext({
    viewport: { width: 680, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
    timezoneId: 'Asia/Kuala_Lumpur',
  });
  const page = await ctx.newPage();
  await page.goto(`${BASE}?lang=en&scenario=service&nightly=on`);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, 'window-dark-full.png'), fullPage: true });
  shots.push('window-dark-full.png');
  await ctx.close();
}

await browser.close();
server.close();
writeFileSync(join(OUT, 'results.json'), JSON.stringify({ shots, problems }, null, 2));
console.log(`${shots.length} shots, ${problems.length} problems`);
if (problems.length) {
  console.log(JSON.stringify(problems, null, 2));
  process.exitCode = 1;
}
