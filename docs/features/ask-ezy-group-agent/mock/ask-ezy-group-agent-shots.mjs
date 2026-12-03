// Screenshots of the proposed "set up a group agent" flow in Ask Ezy (ask-ezy-group-agent) in the running seeded
// mock (run.ts --fake-wa): desktop 1280 px and phone 360 px (touch), light and dark. States: the way in, the three
// questions with choices, each refusal, the Group agent card (proposed, long text, setting up, applied, not undone,
// undone, discarded, expired, group taken), the agent page after Apply, the agent limit and the Lite view.
// Checks page errors and horizontal overflow (page and panel) on every shot. Ends with ../screenshots/results.json.
// Usage: node docs/features/ask-ezy-group-agent/mock/ask-ezy-group-agent-shots.mjs [baseUrl]   (PW_CHROMIUM=<chromium>)
import { chromium } from 'playwright';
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
  desktop: { viewport: { width: 1280, height: 800 } },
  mobile: { viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true },
};
const NUMBER = 'Kopi Apong (+60 12-345 6789)';
const RESELLER = /^Reseller Group Penang/;
const JOB = "Answer resellers' questions from our price list";
const START = 'Set up an AI agent for a WhatsApp group';

async function run(size, scheme) {
  const ctx = await browser.newContext({
    ...sizes[size],
    baseURL: BASE,
    colorScheme: scheme,
    timezoneId: 'Asia/Kuala_Lumpur',
  });
  await ctx.addInitScript(() => localStorage.setItem('wati.locale', 'en'));
  const r = await ctx.request.post('/api/auth/login', {
    data: { username: 'aisyah', password: 'demo-pass-123' },
    headers: { origin: BASE },
  });
  if (!r.ok()) throw new Error(`login failed ${r.status()}`);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15_000);
  const suffix = `${size === 'desktop' ? 'd1280' : 'm360'}-${scheme}`;
  page.on('pageerror', (e) => problems.push(`${suffix} pageerror: ${e.message}`));
  const panel = page.getByTestId('ask-ezy-panel');
  const shot = async (name) => {
    await page.waitForTimeout(500);
    const overflow = await page.evaluate(() => {
      const wide = (el) => el && el.scrollWidth > el.clientWidth + 1;
      const body = document.querySelector('[data-testid="ask-ezy-panel"] .overflow-y-auto');
      return wide(document.documentElement) || wide(body);
    });
    if (overflow) problems.push(`${suffix} ${name}: horizontal overflow`);
    await page.screenshot({ path: join(OUT, `${name}-${suffix}.png`) });
    passed.push(`${name}-${suffix}`);
  };
  const step = async (name, fn) => {
    try {
      await fn();
    } catch (e) {
      problems.push(`${suffix} ${name}: ${e.message.split('\n')[0]}`);
    }
  };
  const openPanel = async () => {
    if (await panel.isVisible().catch(() => false)) return;
    await page.getByTestId(size === 'desktop' ? 'nav-ask-ezy' : 'tab-ask-ezy').click();
    await panel.waitFor();
  };
  const closePanel = async () => {
    if (!(await panel.isVisible().catch(() => false))) return;
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'hidden' }).catch(() => {});
  };
  const answers = () => panel.getByTestId('ask-ezy-answer');
  /** Sends one message (a chip tap or typed text) and waits for Ezy's next answer. */
  const answered = async (send) => {
    const before = await answers().count();
    await send();
    await answers().nth(before).waitFor({ timeout: 30_000 });
    await panel.getByTestId('ask-ezy-thinking').waitFor({ state: 'hidden' });
  };
  const chip = (name) =>
    answered(() =>
      answers()
        .last()
        .getByRole('button', { name, exact: typeof name === 'string' })
        .click(),
    );
  const say = (text) =>
    answered(async () => {
      await panel.locator('textarea').fill(text);
      await panel.locator('textarea').press('Enter');
    });
  const startOver = async () => {
    await openPanel();
    const button = panel.getByRole('button', { name: 'Start over' });
    if (await button.isVisible().catch(() => false)) {
      await button.click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: /start over/i })
        .click({ timeout: 2000 })
        .catch(() => {});
    }
    await panel.getByTestId('ask-ezy-empty').waitFor();
  };
  /** The dashed Mock only strip: what the stand-in does next. */
  const scenario = async (label) => {
    const trigger = panel.getByTestId('mock-group-agent-scenario').last();
    await trigger.scrollIntoViewIfNeeded();
    await trigger.click();
    await page.getByRole('option', { name: label, exact: true }).click();
    await page.waitForTimeout(200);
  };
  const card = () => panel.getByTestId('ask-block-group-agent').last();
  const top = (locator) =>
    locator.evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
  const end = (locator) =>
    locator.evaluate((el) => el.scrollIntoView({ block: 'end', behavior: 'instant' }));
  const result = () => card().locator('[data-change-result]').last();
  const toCard = async () => {
    await answered(() => panel.getByRole('button', { name: START, exact: true }).click());
  };

  await page.goto('/?edition=enterprise');
  await page.locator('a[href^="/chats/"]').first().waitFor();

  await step('01-start', async () => {
    await openPanel();
    await panel.getByTestId('ask-ezy-empty').waitFor();
    await end(panel.getByTestId('mock-ask-ezy-group-agent'));
    await shot('01-start');
  });
  await step('02-questions', async () => {
    await toCard();
    await shot('02-ask-number');
    await chip(NUMBER);
    await shot('03-ask-group');
    await chip('Kopi Lovers Club');
    await shot('04-group-has-agent');
    await chip(RESELLER);
    await shot('05-ask-job');
    await chip(JOB);
    await card().waitFor();
    await top(card());
    await shot('06-card-proposed');
  });
  await step('07-names', async () => {
    await say('Call it Aina');
    await shot('07-name-taken');
    await say('Call it Assistant');
    await shot('08-name-generic');
    await chip('Reseller desk');
    await card().waitFor();
    await top(card());
    await shot('09-card-renamed');
  });
  await step('10-apply', async () => {
    await scenario('Slow (see Setting up…)');
    await card().getByRole('button', { name: 'Apply' }).click();
    await card().getByText('Setting up…').waitFor();
    await end(card());
    await shot('10-setting-up');
    await result()
      .getByText(/Created, switched off/)
      .waitFor({ timeout: 15_000 });
    await scenario('Normal');
    await end(card());
    await shot('11-applied');
  });
  await step('12-agent-page', async () => {
    await card().getByRole('link', { name: 'Open agent' }).click();
    await page.waitForURL(/\/admin\/members\/ai\//);
    await closePanel();
    await page.getByTestId('agent-groups').waitFor();
    await shot('12-agent-page');
    await top(page.getByTestId('agent-direct'));
    await shot('13-agent-page-groups');
    // Client-side navigation: a reload would drop the conversation (it lives in the open page only).
    await page.evaluate(() => {
      history.pushState({}, '', '/admin/members');
      dispatchEvent(new PopStateEvent('popstate'));
    });
    await page.getByText('Reseller desk').first().waitFor();
    await shot('14-members');
  });
  await step('15-undo', async () => {
    await openPanel();
    await card().waitFor();
    await scenario('Agent changed before Undo');
    await card().getByRole('button', { name: 'Undo' }).click();
    await card().getByText('Not undone').waitFor();
    await end(card());
    await shot('15-not-undone');
    await scenario('Normal');
    await card().getByRole('button', { name: 'Undo' }).click();
    await card()
      .getByText(/^Undone\./)
      .waitFor();
    await end(card());
    await shot('16-undone');
  });
  await step('17-refusals-at-apply', async () => {
    await scenario('Suggestion expired (30 min) at Apply');
    await card().getByRole('button', { name: 'Apply' }).click();
    await card()
      .getByText(/suggestion expired/i)
      .waitFor();
    await end(card());
    await shot('17-expired');
    await card().getByRole('button', { name: 'Discard' }).click();
    await card().getByText('Discarded').waitFor();
    await end(card());
    await shot('18-discarded');
    await card().getByRole('button', { name: 'Show again' }).click();
    await scenario('Group gets another agent before Apply');
    await card().getByRole('button', { name: 'Apply' }).click();
    await card()
      .getByText(/now has another AI agent/)
      .waitFor();
    await end(card());
    await shot('19-group-taken');
    await scenario('Normal');
  });
  await step('20-long', async () => {
    await startOver();
    await answered(() => panel.getByTestId('mock-group-agent-long').click());
    await card().waitFor();
    await top(card());
    await shot('20-long-card');
    await card()
      .getByRole('button', { name: /^Show more of Instructions/ })
      .click();
    await end(card());
    await shot('21-long-card-end');
    // The whole card on a tall screen (one picture for the review).
    const normal = page.viewportSize();
    await page.setViewportSize({ width: normal.width, height: 2300 });
    await top(card());
    await shot('22-long-card-whole');
    await page.setViewportSize(normal);
  });
  await step('23-other-number', async () => {
    await startOver();
    await toCard();
    await chip(NUMBER);
    await say('Wedding orders 2027');
    await shot('23-group-other-number');
  });
  await step('24-limit', async () => {
    await startOver();
    await scenario('AI agent limit reached');
    await toCard();
    await shot('24-agent-limit');
    await chip('Aina');
    await shot('25-agent-limit-next');
  });
  await step('26-lite', async () => {
    await startOver();
    await scenario('Lite, no AI agent yet');
    await toCard();
    await chip(RESELLER);
    await chip(JOB);
    await card().waitFor();
    await end(card());
    await shot('26-lite-card');
    await card().getByRole('button', { name: 'Apply' }).click();
    await result()
      .getByText(/It stays, switched off/)
      .waitFor({ timeout: 15_000 });
    await end(card());
    await shot('27-lite-applied');
    await scenario('Normal');
  });
  await step('28-lite-has-agent', async () => {
    await closePanel();
    await page.goto('/?edition=lite');
    await page.locator('a[href^="/chats/"]').first().waitFor();
    await openPanel();
    await panel.getByTestId('ask-ezy-empty').waitFor();
    await toCard();
    await shot('28-lite-has-agent');
  });
  await ctx.close();
}

for (const size of ['desktop', 'mobile'])
  for (const scheme of ['light', 'dark'])
    // SHOTS_ONLY=desktop-light runs one pass (a quick check).
    if (!process.env.SHOTS_ONLY || process.env.SHOTS_ONLY === `${size}-${scheme}`)
      await run(size, scheme);
await browser.close();
writeFileSync(join(OUT, 'results.json'), JSON.stringify({ passed, problems }, null, 2) + '\n');
console.log(`${passed.length} shots, ${problems.length} problems`);
for (const p of problems) console.log(' -', p);
