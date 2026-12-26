// Screenshots of the proposed WhatsApp polls (whatsapp-polls) in the running seeded mock (run.ts --fake-wa),
// desktop 1280 px and mobile 360 px (touch), light and dark: polls in a chat, View votes, Create poll (empty,
// filled, repeated answer), a sent poll that gets votes, the agent's Polls card, Ask Ezy's poll and task cards.
// Reports page errors and horizontal overflow; ends with screenshots/results.json.
// Usage: node docs/features/whatsapp-polls/mock/polls-shots.mjs [baseUrl]   (ONLY=desktop-light for one set)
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
const STAFF = encodeURIComponent('120363025550005@g.us');

const run = async (scheme, sizeName, size) => {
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
  page.setDefaultTimeout(12_000);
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
  const step = async (name, act) => {
    try {
      await act();
    } catch (e) {
      problems.push(`${suffix} ${name}: ${e.message.split('\n')[0]}`);
      await page.keyboard.press('Escape').catch(() => {});
    }
  };
  const dialog = () => page.getByRole('dialog');
  const cards = () => page.getByTestId('poll-card');

  await step('chat', async () => {
    await page.goto(`/chats/${STAFF}`);
    await cards().nth(1).waitFor();
    await cards()
      .first()
      .evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot('01-agent-poll');
    await cards()
      .nth(1)
      .evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot('02-member-poll-long');
    await cards().nth(1).getByRole('button', { name: 'View votes' }).click();
    await dialog().waitFor();
    await shot('03-view-votes');
    await page.keyboard.press('Escape');
    await dialog().waitFor({ state: 'detached' });
  });
  await step('create', async () => {
    await page.getByTestId('composer-poll').click();
    await dialog().waitFor();
    await shot('04-create-empty');
    await dialog().getByLabel('Question').fill('What shall we order for lunch?');
    await dialog().getByLabel('Answer 1').fill('Nasi lemak');
    await dialog().getByLabel('Answer 2').fill('Nasi lemak');
    await shot('05-create-same-answer');
    await dialog().getByLabel('Answer 2').fill('Mee goreng');
    await dialog().getByLabel('Answer 3').fill('Roti canai');
    await shot('06-create-filled');
    const before = await cards().count();
    await dialog().getByRole('button', { name: 'Send poll' }).click();
    await dialog().waitFor({ state: 'detached' });
    await cards().nth(before).waitFor();
    await shot('07-sent-no-votes');
    await cards().last().getByRole('button', { name: 'View votes' }).waitFor();
    await page.waitForTimeout(5000);
    await shot('08-sent-with-votes');
  });
  await step('agent', async () => {
    await page.goto('/admin/members');
    await page.getByRole('link', { name: /Aina/ }).first().click();
    const card = page.getByTestId('agent-polls');
    await card.waitFor();
    const toggle = page.getByTestId('agent-polls-switch');
    await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot('09-agent-polls-off');
    await toggle.click();
    await shot('10-agent-polls-on');
  });
  await step('business-api', async () => {
    // Aina moves to the Business API number in this browser only; the page reads it again after a reload.
    await page.evaluate(async () => {
      const agents = await import('/src/mock/agents.ts');
      agents.updateAgent('a1', { inboxId: 'support' });
    });
    await page.reload();
    const card = page.getByTestId('agent-polls');
    await card.waitFor();
    if (!(await page.getByTestId('agent-polls-switch').isDisabled()))
      problems.push(`${suffix} business-api: the Polls switch is not greyed out`);
    await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot('14-agent-business-api');
    await page.goto('/chats/60128814455%40s.whatsapp.net');
    await page.getByRole('button', { name: 'Quick replies' }).waitFor();
    if (await page.getByTestId('composer-poll').count())
      problems.push(`${suffix} business-api: the composer offers a poll`);
    await shot('15-business-api-no-poll');
  });
  await step('ask-ezy', async () => {
    await page.goto(sizeName === 'mobile' ? '/' : `/chats/${STAFF}`);
    await page.getByRole('button', { name: 'Ask Ezy' }).first().click();
    const panel = page.getByTestId('ask-ezy-panel');
    const ask = async (text) => {
      await panel.getByRole('textbox').fill(text);
      await panel
        .getByRole('button', { name: /^(Ask|Send)/ })
        .last()
        .click();
    };
    await ask('Ask the staff group who can work tomorrow with a poll');
    await panel.getByText('Nothing is sent until you press Send poll.').waitFor();
    await shot('11-ezy-poll');
    await panel.getByRole('button', { name: 'Send poll', exact: true }).click();
    await panel.getByText('Poll sent.').waitFor();
    await shot('12-ezy-poll-sent');
    await ask('Send this poll every day at 6 pm');
    const task = panel.locator('[data-testid^="ask-block-task-"]');
    await task.waitFor();
    await task.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot('13-ezy-scheduled-poll');
  });
  await ctx.close();
};

for (const scheme of ['light', 'dark'])
  for (const [sizeName, size] of Object.entries(sizes))
    if (!process.env.ONLY || process.env.ONLY === `${sizeName}-${scheme}`)
      await run(scheme, sizeName, size);

await browser.close();
writeFileSync(join(OUT, 'results.json'), JSON.stringify({ passed, problems }, null, 2) + '\n');
console.log(`${passed.length} screenshots, ${problems.length} problems`);
for (const p of problems) console.log(' -', p);
