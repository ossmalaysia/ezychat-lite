// Dev Build check of the Dream mode history list (docs/superpowers/specs/2026-11-14-dream-mode-design.md §8): the agent
// page shows the 5 newest nights, Show older nights adds 10 a time, and past the first server page (30 nights) it reads
// the next one through the real `?before=` cursor until every night shows and the button goes.
// Needs a server with --mode dev --fake-wa (seeded nights, no model) on empty temp data.
// Usage: node e2e/devbuild-dream-history-check.mjs <port>   (docs/dev-build-checks.md)
import { apiClient, checker, poll } from './devbuild-client.mjs';
import { DEMO_ADMIN, launchBrowser, signInDemoAdmin } from './screens-common.mjs';

const port = Number(process.argv[2] ?? 7487);
const BASE = `http://127.0.0.1:${port}`;
const NIGHTS = 37;
const LIST = '[data-testid="agent-dream"] ol > li';
const api = apiClient(BASE);
const { check, finish } = checker();

const cookie = await signInDemoAdmin(BASE);
const login = await api('POST', '/auth/login', {
  username: DEMO_ADMIN.username,
  password: DEMO_ADMIN.password,
});
check(login.status === 200, 'signed in as the demo admin', login.status);
// Empty data has no agent yet: saving the AI member creates agent 1 (as devbuild-dream-check.mjs does).
await api('PUT', '/ai', {
  displayName: 'Aina',
  enabled: false,
  instructions: '',
  handoffRules: '',
});
const agent = (await api('GET', '/ai')).json.agents[0];
await api('PUT', `/ai/agents/${agent.id}/dream`, { enabled: true });
for (let i = 0; i < NIGHTS; i++)
  await api('POST', '/dev/fake-dream-run', { agentId: agent.id, changes: [] });
const first = (await api('GET', `/ai/agents/${agent.id}/dream`)).json;
check(
  first.runs.length === 30 && first.nextBefore !== null,
  'the server gives 30 nights and a cursor',
  `${first.runs.length} / ${first.nextBefore}`,
);

const browser = await launchBrowser();
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const [name, value] = cookie.split('=');
  await context.addCookies([{ name, value, url: BASE }]);
  const page = await context.newPage();
  const reads = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.pathname.endsWith('/dream') && r.method() === 'GET')
      reads.push(url.search || '(first page)');
  });
  await page.goto(`${BASE}/admin/members/ai/${agent.id}`);
  const nights = page.locator(LIST);
  const more = page.getByTestId('agent-dream').getByRole('button', { name: 'Show older nights' });
  await nights.first().waitFor();
  check((await nights.count()) === 5, 'the card shows the 5 newest nights', await nights.count());
  for (const want of [15, 25, 35, NIGHTS]) {
    await more.click();
    await poll(async () => (await nights.count()) === want, 10_000);
    check((await nights.count()) === want, `Show older nights shows ${want}`, await nights.count());
  }
  check((await more.count()) === 0, 'the button goes when every night shows', await more.count());
  check(
    reads.filter((q) => q.startsWith('?before=')).length === 1,
    'the second server page is read once, through ?before=',
    reads.join(' '),
  );
} finally {
  await browser.close();
  await api('PUT', `/ai/agents/${agent.id}/dream`, { enabled: false });
}
finish();
