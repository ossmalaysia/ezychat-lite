// Dev Build check of WhatsApp polls (docs/polls.md) against e2e/agents-devbuild.ts (mock model, fake WhatsApp, fresh
// temp data; no --max-agents): a teammate, the AI agent, Ask Ezy and a real MCP client each create a poll, votes come
// in, change and go, and every reader (inbox, agent, MCP) sees the same result. Nothing leaves this computer.
// Usage: node e2e/devbuild-polls-check.mjs <port> [outDir]   (screens at 1280 and 360 px, light and dark)
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { apiClient, checker, poll, wait } from './devbuild-client.mjs';
import {
  DEMO_ADMIN,
  eachScreen,
  launchBrowser,
  screensArgs,
  shot,
  signInDemoAdmin,
} from './screens-common.mjs';

const { base: BASE, out: OUT } = screensArgs('polls-check');
if ((await fetch(BASE + '/api/health')).headers.get('x-agents-devbuild') !== 'mock-ai')
  throw new Error('Run this only against e2e/agents-devbuild.ts (mock model)');
const { check, finish } = checker();
const cookie = await signInDemoAdmin(BASE);
const api = apiClient(BASE);
await api('POST', '/auth/login', { username: DEMO_ADMIN.username, password: DEMO_ADMIN.password });

const GROUP = '120363088800011122@g.us';
const FARAH = '60123110021@s.whatsapp.net';
const HANA = '60162216601@s.whatsapp.net';
const ZUL = '60162216602@s.whatsapp.net';
const chatPath = (jid) => `/chats/${encodeURIComponent(jid)}`;
const messages = async (jid) => (await api('GET', chatPath(jid) + '/messages')).json.messages;
const pollIn = (jid, question) =>
  poll(async () => {
    const m = (await messages(jid)).find((x) => x.type === 'poll' && x.body === question);
    return m && !['pending', 'failed'].includes(m.status) ? m : null;
  }, 30_000);
const vote = (messageId, options, senderJid, senderName) =>
  api('POST', '/dev/fake-poll-vote', { messageId, options, senderJid, senderName });
const counts = (m) => m.poll.options.map((o) => o.voters.length).join('/');
const readPoll = async (jid, id) => (await messages(jid)).find((m) => m.id === id);

await api('POST', '/dev/fake-group', {
  groupJid: GROUP,
  name: 'Kopi Apong crew',
  generated: 2,
  members: [
    { phone: '60162216601', name: 'Hana', role: 'admin' },
    { phone: '60162216602', name: 'Zul' },
  ],
});
const incoming = (chatJid, text, senderName) =>
  api('POST', '/dev/fake-incoming', { chatJid, text, senderName });
await incoming(GROUP, 'Which shifts are open this Saturday?', 'Hana');

// 1. A teammate's poll in a group, and its votes.
const TEAM = 'Who can work this Saturday, 9 am to 5 pm?';
const made = await api('POST', chatPath(GROUP) + '/polls', {
  question: TEAM,
  options: ['Coming', 'Not coming', 'Only in the morning'],
  multiple: false,
  clientId: 'polls-check-team',
});
check(made.status === 201 && made.json.type === 'poll', 'a teammate sends a poll', made.status);
const team = await pollIn(GROUP, TEAM);
check(!!team, 'WhatsApp (fake) took the poll');
await vote(team.id, ['Coming'], HANA, 'Hana');
await vote(team.id, ['Coming'], ZUL, 'Zul');
await poll(async () => counts(await readPoll(GROUP, team.id)) === '2/0/0', 10_000);
check(counts(await readPoll(GROUP, team.id)) === '2/0/0', 'two votes count');
await vote(team.id, ['Not coming'], ZUL, 'Zul');
await poll(async () => counts(await readPoll(GROUP, team.id)) === '1/1/0', 10_000);
check(counts(await readPoll(GROUP, team.id)) === '1/1/0', 'a changed vote replaces the first one');

// 2. The AI agent: no tool with the switch off, a poll with it on, and it reads the votes later.
const list = async () => (await api('GET', '/ai/agents')).json.agents;
if (!(await list()).length)
  await api('POST', '/ai/agents', {
    displayName: 'Aina',
    enabled: false,
    preset: 'custom',
    instructions: 'When a customer wants to choose a time, send a poll with the times.',
    handoffRules: '',
  });
const agent = (await list())[0];
await api('POST', `/ai/agents/${agent.id}/documents/text`, {
  name: 'Tasting',
  text: 'Coffee tasting runs on Saturday.',
});
const on = await api('PUT', `/ai/agents/${agent.id}`, {
  displayName: 'Aina',
  enabled: true,
  instructions: 'When a customer wants to choose a time, send a poll with the times.',
});
check(on.status === 200, 'the agent is on', on.json?.error?.code ?? on.status);
const lastTeam = async (jid, text) =>
  poll(async () => (await messages(jid)).find((m) => m.fromMe && m.body?.includes(text)), 40_000);
await incoming(FARAH, 'POLL Coming to the tasting? | Coming | Not coming', 'Farah Aziz');
check(!!(await lastTeam(FARAH, 'poll=not-offered')), 'switch off: the agent has no poll tool');
const sw = await api('PUT', `/ai/agents/${agent.id}/polls`, { enabled: true });
check(sw.status === 200, 'the Polls switch goes on', sw.status);
const AI = 'Coming to the tasting?';
await incoming(FARAH, `POLL ${AI} | Coming | Not coming`, 'Farah Aziz');
const aiPoll = await pollIn(FARAH, AI);
check(!!aiPoll, 'switch on: the agent sends the poll');
const before = (await messages(FARAH)).length;
await vote(aiPoll.id, ['Coming'], FARAH, 'Farah Aziz');
await poll(async () => counts(await readPoll(FARAH, aiPoll.id)) === '1/0', 10_000);
await wait(12_000);
check((await messages(FARAH)).length === before, 'a vote starts no AI answer');
await incoming(FARAH, 'VOTES', 'Farah Aziz');
const read = await lastTeam(FARAH, 'votes:');
check(
  /Coming/.test(read?.body ?? '') && /1/.test(read?.body ?? ''),
  'the agent reads the votes',
  read?.body,
);

await incoming(FARAH, 'Thanks', 'Farah Aziz');

// 3. Ask Ezy shows a card; only Send poll sends it, once.
const ask = async (question) => {
  const res = await fetch(BASE + '/api/ask-ezy', {
    method: 'POST',
    headers: { ...api.headers(), 'content-type': 'application/json' },
    body: JSON.stringify({ question, history: [] }),
  });
  return JSON.parse((await res.text()).trim().split('\n').at(-1));
};
const EZY = 'Team dinner on Friday?';
const answer = await ask(`Ask Kopi Apong crew: ${EZY} | Yes | No`);
const card = answer.answer?.blocks?.find((b) => b.type === 'poll_proposal');
check(card?.question === EZY && card.chatName === 'Kopi Apong crew', 'Ask Ezy shows the poll card');
check(!(await messages(GROUP)).some((m) => m.body === EZY), 'nothing is sent before Send poll');
const applied = await api('POST', `/ask-ezy/changes/${card.id}/apply`, {});
check(applied.json?.status === 'applied', 'Send poll sends it', applied.status);
check(!!(await pollIn(GROUP, EZY)), 'the poll is in the group');
const undo = await api('POST', `/ask-ezy/changes/${card.id}/undo`, {});
check(undo.status === 409, 'a sent poll has no Undo', undo.json?.error?.code ?? undo.status);

// 4. A real MCP client creates a poll and reads the results.
await api('PATCH', '/integrations/mcp', { enabled: true });
const token = (body) =>
  api('POST', '/integrations/tokens', { expiresInDays: 30, ...body }).then((r) => r.json.secret);
const connect = async (secret) => {
  const client = new Client({ name: 'devbuild-polls', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(BASE + '/mcp'), {
      requestInit: { headers: { authorization: `Bearer ${secret}` } },
    }),
  );
  return client;
};
const body = (r) => JSON.parse(r.content[0].text);
const reader = await connect(await token({ name: 'reader' }));
const names = (await reader.listTools()).tools.map((t) => t.name);
check(
  names.includes('get_poll_results') && !names.includes('create_poll'),
  'a read-only token reads results and cannot create',
);
const sender = await connect(await token({ name: 'sender', canSend: true }));
const MCP = 'Which day suits the stock count?';
const args = {
  jid: GROUP,
  question: MCP,
  options: ['Monday', 'Tuesday'],
  requestId: 'polls-check-1',
};
const first = await sender.callTool({ name: 'create_poll', arguments: args });
const again = await sender.callTool({ name: 'create_poll', arguments: args });
check(
  !first.isError && body(again).duplicate === true,
  'create_poll sends once, a retry is not sent again',
);
const mcpPoll = await pollIn(GROUP, MCP);
await vote(mcpPoll.id, ['Tuesday'], HANA, 'Hana');
await poll(async () => counts(await readPoll(GROUP, mcpPoll.id)) === '0/1', 10_000);
const results = await reader.callTool({
  name: 'get_poll_results',
  arguments: { jid: GROUP, messageId: mcpPoll.id },
});
check(
  results.content[0].text.includes('Hana') && results.content[0].text.includes('Tuesday'),
  'get_poll_results names who chose what',
  results.content[0].text,
);
await reader.close();
await sender.close();

// 5. The screens.
const problems = [];
const browser = await launchBrowser();
try {
  await eachScreen(browser, BASE, cookie, async (ctx, tag) => {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => problems.push(`${tag} pageerror: ${e.message}`));
    await page.goto(chatPath(GROUP));
    const bubble = page.getByTestId('poll-card');
    await bubble.first().waitFor();
    // Shows the first poll from its question on.
    await page.getByRole('log').getByText(TEAM).scrollIntoViewIfNeeded();
    await shot(page, OUT, problems, tag, 'poll-chat');
    await bubble.first().getByRole('button', { name: 'View votes' }).click();
    await page.getByRole('dialog', { name: 'Poll votes' }).waitFor();
    await shot(page, OUT, problems, tag, 'poll-votes');
    await page.keyboard.press('Escape');
    await page.getByTestId('composer-poll').click();
    const form = page.getByRole('dialog', { name: 'Create poll' });
    await form.waitFor();
    await shot(page, OUT, problems, tag, 'poll-create-empty');
    await form.getByLabel('Question').fill('Who can open the shop on Monday?');
    await form.getByLabel('Answer 1').fill('I can');
    await form.getByLabel('Answer 2').fill('I can');
    await shot(page, OUT, problems, tag, 'poll-create-repeated');
    await form.getByLabel('Answer 2').fill('Not this week');
    await shot(page, OUT, problems, tag, 'poll-create');
    await page.goto(`/admin/members/ai/${agent.id}`);
    await page.getByTestId('agent-polls').scrollIntoViewIfNeeded();
    await shot(page, OUT, problems, tag, 'poll-agent');
    await page.goto('/');
    await page
      .locator('[data-testid="nav-ask-ezy"]:visible, [data-testid="tab-ask-ezy"]:visible')
      .first()
      .click();
    const panel = page.getByTestId('ask-ezy-panel');
    await panel
      .getByRole('textbox')
      .fill('Ask Kopi Apong crew: Lunch together on Friday? | Yes | No');
    await panel.getByRole('button', { name: 'Send', exact: true }).click();
    const poll = panel.locator('[data-testid^="ask-block-poll-"]').last();
    await poll.waitFor();
    await poll.scrollIntoViewIfNeeded();
    await shot(page, OUT, problems, tag, 'poll-ask-ezy');
  });
} finally {
  await browser.close();
}
check(
  problems.length === 0,
  'every screen: no page error, no sideways scroll',
  problems.join('; '),
);
finish();
