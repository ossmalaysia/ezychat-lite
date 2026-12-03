// Screenshots of the agents-page proposal in the running seeded mock (run.ts --fake-wa): the rail with Agents, the
// Agents list in every state (two agents, five with a group-only agent and a long name, at the limit, none, Lite
// with one agent, Lite with none), an agent page under the Agents item, Members with people only (team, only you),
// the phone Settings list with the Agents row and the back links, and an old address that redirects. Desktop
// 1280 px and phone 360 px (touch), light and dark. Checks page errors and horizontal overflow on every shot and
// the redirects by address. Ends with ../screenshots/results.json.
// Usage: node docs/features/agents-page/mock/agents-page-shots.mjs [baseUrl]   (PW_CHROMIUM=<chromium>)
import { join } from 'node:path';
import { startShots } from './shots-lib.mjs';

const BASE = process.argv[2] ?? 'http://localhost:7489';
const OUT = join(import.meta.dirname, '..', 'screenshots');
const { session, shoot, finish, problems } = await startShots({ base: BASE, out: OUT });

/** The mock's demo switches (src/mock/edition.ts, src/mock/agentsPage.ts) as localStorage entries. */
const demo = (edition, agents = 'saved', people = 'team', phone = 'settings') => ({
  'mock.customAgents.edition.v1': edition,
  'mock.agentsPage.v1': JSON.stringify({ agents, people, phone }),
});
const settle = (page) => page.waitForTimeout(500);

async function agentsList(page) {
  await page.goto('/admin/agents');
  await page.getByTestId('agents-page').waitFor();
  await page.getByTestId('mock-agents-demo').waitFor();
  await settle(page);
}

/** Phone: a second shot with the page title at the top, so the rows under the Mock only strips show. */
async function shootRows(page, size, name, title) {
  if (size !== 'mobile') return;
  await page
    .getByTestId('admin-main')
    .getByRole('heading', { name: title, exact: true })
    .evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await settle(page);
  await shoot(page, `${name}-rows`);
}

const toTop = (page) => page.getByTestId('admin-main').evaluate((el) => (el.scrollTop = 0));

const redirects = [];
async function expectLands(page, from, to) {
  await page.goto(from);
  await page
    .waitForURL((url) => url.pathname + url.search === to, { timeout: 10_000 })
    .catch(() => {});
  const url = new URL(page.url());
  const landed = url.pathname + url.search;
  redirects.push({ from, to, landed, ok: landed === to });
  if (landed !== to) problems.push({ name: `redirect ${from}`, error: `landed on ${landed}` });
  await settle(page);
}

const LISTS = [
  ['enterprise', 'saved', 'two'],
  ['enterprise', 'many', 'five'],
  ['enterprise', 'limit', 'limit'],
  ['enterprise', 'none', 'none'],
  ['lite', 'saved', 'lite-one'],
  ['lite', 'none', 'lite-none'],
];

for (const size of ['desktop', 'mobile']) {
  for (const scheme of ['light', 'dark']) {
    const tag = `${size}-${scheme}`;
    for (const [edition, agents, name] of LISTS) {
      // The full state matrix in light; dark keeps the three lists that differ most.
      if (scheme === 'dark' && !['five', 'none', 'lite-one'].includes(name)) continue;
      const { ctx, page } = await session({ size, scheme, storage: demo(edition, agents) });
      await agentsList(page);
      await shoot(page, `${tag}-agents-${name}`);
      await shootRows(page, size, `${tag}-agents-${name}`, 'AI agents');
      if (name === 'five') {
        // An agent page: the Agents item stays active; phone: back goes to the Agents list.
        await page.locator('[data-testid="agent-link"]:visible').first().click();
        await page.getByTestId('agent-page').waitFor();
        await toTop(page);
        await settle(page);
        await shoot(page, `${tag}-agent-page`);
        if (size === 'mobile') {
          await page.getByTestId('phone-bar').getByRole('link').click();
          await page.getByTestId('agents-page').waitFor();
          const backTo = new URL(page.url()).pathname;
          if (backTo !== '/admin/agents')
            problems.push({ name: `${tag} agent back`, error: `went to ${backTo}` });
          await page.getByTestId('phone-bar').getByRole('link').click();
          await page.getByTestId('settings-home').waitFor();
          await settle(page);
          await shoot(page, `${tag}-settings-list`);
        }
        // Old addresses land on the new pages (the dashed note is mock only).
        await expectLands(page, '/admin/members/ai/a1', '/admin/agents/a1');
        await page.getByTestId('moved-note').waitFor();
        await shoot(page, `${tag}-old-link-agent`);
        await expectLands(page, '/admin/members/ai', '/admin/agents');
        if (scheme === 'light') {
          await expectLands(
            page,
            '/admin/members/ai/new?preset=faq',
            '/admin/agents/new?preset=faq',
          );
          await shoot(page, `${tag}-new-agent`);
        }
      }
      if (name === 'lite-one' && scheme === 'light') {
        // Lite: the old "set up the AI agent" address still opens the only agent.
        await expectLands(page, '/admin/members/ai', '/admin/agents/a1');
      }
      await ctx.close();
    }
    // Members: people only (team; only you).
    for (const people of ['team', 'you']) {
      if (scheme === 'dark' && people === 'you') continue;
      const { ctx, page } = await session({
        size,
        scheme,
        storage: demo('enterprise', 'saved', people),
      });
      await page.goto('/admin/members');
      await page.getByTestId('members-page').waitFor();
      await page.getByTestId('agents-moved-hint').waitFor();
      await settle(page);
      const aiRows = await page.getByTestId('agent-status').count();
      if (aiRows > 0) problems.push({ name: `${tag} members`, error: 'an AI agent row is shown' });
      await shoot(page, `${tag}-members-${people}`);
      await shootRows(page, size, `${tag}-members-${people}`, 'Members');
      await ctx.close();
    }
  }
}

// A team member (not an admin) has no Agents item; the address goes back to the inbox.
{
  const { ctx, page } = await session({ size: 'desktop', username: 'daniel' });
  await page.goto('/admin/agents');
  await page.getByTestId('app-rail').waitFor();
  await settle(page);
  if ((await page.getByTestId('nav-agents').count()) > 0)
    problems.push({ name: 'team member rail', error: 'Agents is shown to a team member' });
  const at = new URL(page.url()).pathname;
  if (at !== '/') problems.push({ name: 'team member /admin/agents', error: `stayed on ${at}` });
  await shoot(page, 'desktop-light-team-member-rail');
  await ctx.close();
}

// Open question 1 (design.md): the phone variant with Agents as a 5th tab. 360 px, light and dark.
/** Every tab's box and label at the current width: width, height, and whether its label is cut or on two lines. */
const measureTabs = (page) =>
  page.getByTestId('app-tabs').evaluate((nav) =>
    [...nav.children].map((tab) => {
      const box = tab.getBoundingClientRect();
      const label = tab.querySelector(':scope > span:last-of-type');
      const line = parseFloat(getComputedStyle(label).lineHeight);
      return {
        tab: tab.dataset.testid,
        label: label.textContent,
        width: Math.round(box.width * 10) / 10,
        height: Math.round(box.height * 10) / 10,
        labelWidth: Math.round(label.getBoundingClientRect().width * 10) / 10,
        clipped: label.scrollWidth > label.clientWidth || label.scrollHeight > label.clientHeight,
        lines: Math.round(label.getBoundingClientRect().height / line),
      };
    }),
  );
const tabs = [];
async function checkTabs(page, name, expected) {
  const measured = await measureTabs(page);
  tabs.push({ name, tabs: measured });
  const ids = measured.map((m) => m.tab).join(' ');
  if (ids !== expected) problems.push({ name, error: `tabs are: ${ids}` });
  for (const m of measured) {
    if (m.clipped) problems.push({ name, error: `label "${m.label}" is clipped` });
    if (m.lines > 1) problems.push({ name, error: `label "${m.label}" wraps to ${m.lines} lines` });
    if (m.width < 56 || m.height < 56)
      problems.push({ name, error: `${m.tab} is ${m.width} × ${m.height}, below 56 px` });
  }
}
const FIVE = 'tab-chats tab-reports tab-ask-ezy tab-agents tab-settings';
const FOUR = 'tab-chats tab-reports tab-ask-ezy tab-settings';
const current = (page) =>
  page.getByTestId('app-tabs').locator('[aria-current="page"]').getAttribute('data-testid');

for (const scheme of ['light', 'dark']) {
  const tag = `mobile-${scheme}-tab`;
  const { ctx, page } = await session({
    size: 'mobile',
    scheme,
    storage: demo('enterprise', 'many', 'team', 'tab'),
  });
  await agentsList(page);
  await checkTabs(page, `${tag}-agents-list`, FIVE);
  if ((await current(page)) !== 'tab-agents')
    problems.push({ name: `${tag}-agents-list`, error: 'Agents is not the current tab' });
  if ((await page.getByTestId('phone-bar').getByRole('link').count()) > 0)
    problems.push({ name: `${tag}-agents-list`, error: 'the list has a back arrow' });
  await shoot(page, `${tag}-agents-list`);
  await shootRows(page, 'mobile', `${tag}-agents-list`, 'AI agents');
  await page.locator('[data-testid="agent-link"]:visible').first().click();
  await page.getByTestId('agent-page').waitFor();
  await toTop(page);
  await settle(page);
  if ((await current(page)) !== 'tab-agents')
    problems.push({ name: `${tag}-agent-page`, error: 'Agents is not the current tab' });
  await shoot(page, `${tag}-agent-page`);
  await page.getByTestId('phone-bar').getByRole('link').click();
  await page.getByTestId('agents-page').waitFor();
  await page.getByTestId('tab-settings').click();
  await page.getByTestId('settings-home').waitFor();
  await settle(page);
  if ((await current(page)) !== 'tab-settings')
    problems.push({ name: `${tag}-settings-list`, error: 'Settings is not the current tab' });
  if ((await page.getByTestId('settings-home').locator('a[href="/admin/agents"]').count()) > 0)
    problems.push({
      name: `${tag}-settings-list`,
      error: 'the Settings list has an AI agents row',
    });
  await shoot(page, `${tag}-settings-list`);
  await ctx.close();

  // A team member's bar is the same in both variants: Chats, Ask Ezy, Account.
  const member = await session({
    size: 'mobile',
    scheme,
    username: 'daniel',
    storage: demo('enterprise', 'many', 'team', 'tab'),
  });
  await member.page.goto('/');
  await member.page.getByTestId('app-tabs').waitFor();
  await settle(member.page);
  await checkTabs(member.page, `${tag}-team-member`, 'tab-chats tab-ask-ezy tab-account');
  await shoot(member.page, `${tag}-team-member`);
  await member.ctx.close();
}

// Label fit of both variants in every app language (no shot): 360 px, the Agents list.
for (const locale of ['en', 'ms', 'zh-CN']) {
  for (const [phone, expected] of [
    ['tab', FIVE],
    ['settings', FOUR],
  ]) {
    const { ctx, page } = await session({
      size: 'mobile',
      locale,
      storage: demo('enterprise', 'saved', 'team', phone),
    });
    await agentsList(page);
    await checkTabs(page, `fit-${locale}-${phone}`, expected);
    await ctx.close();
  }
}

await finish({ redirects, tabs });
