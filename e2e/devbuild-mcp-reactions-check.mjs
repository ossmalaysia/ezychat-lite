// Dev Build check for reactions over MCP with a real MCP client (the official SDK client over Streamable
// HTTP, as AI assistants use it) against a running Dev Build (--fake-wa --mode dev, temp data, fresh setup):
// a customer reacts 👍, get_messages shows it, react_to_message reacts back, the inbox shows it on the bubble.
// Usage: node e2e/devbuild-mcp-reactions-check.mjs <port> [--shots]  (screenshots in <temp>/ezychat-mcp-reactions)
// Prints PASS/FAIL per step; never calls a model or a real WhatsApp number.
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { chromium } from 'playwright';
import { apiClient, checker, wait } from './devbuild-client.mjs';

const PORT = Number(process.argv[2] ?? 7490);
// Screenshots go to one fixed folder under the temp folder (never a path from the command line).
const SHOTS = process.argv.includes('--shots') ? join(tmpdir(), 'ezychat-mcp-reactions') : null;
const BASE = `http://127.0.0.1:${PORT}`;
const CUSTOMER = '60198887755@s.whatsapp.net';
const { check, finish } = checker();
const api = apiClient(BASE);

async function connect(secret) {
  const client = new Client({ name: 'devbuild-reactions', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(BASE + '/mcp'), {
      requestInit: { headers: { authorization: `Bearer ${secret}` } },
    }),
  );
  return client;
}
const body = (r) => JSON.parse(r.content[0].text);

const admin = { username: 'checker', displayName: 'Checker', password: 'check-pass-123' };
if ((await api('GET', '/setup/status')).json.needsSetup) await api('POST', '/setup/admin', admin);
check(
  (await api('POST', '/auth/login', { username: admin.username, password: admin.password }))
    .status === 200,
  'admin signs in',
);
check(
  (await api('PATCH', '/integrations/mcp', { enabled: true })).json?.enabled === true,
  'AI assistant access turned on',
);

// The customer asks, the team quotes a price, the customer reacts 👍 to the price.
const question = (
  await api('POST', '/dev/fake-incoming', {
    chatJid: CUSTOMER,
    text: 'How much for 2 boxes of kuih?',
    senderName: 'Aminah',
  })
).json;
const quote = await api('POST', `/chats/${encodeURIComponent(CUSTOMER)}/messages`, {
  text: 'RM40 for 2 boxes, ready Saturday.',
  clientId: `quote-${Date.now()}`,
});
check(quote.status === 201, 'team sends the price');
let quoteId = null;
for (let i = 0; i < 50 && !quoteId; i++) {
  await wait(100);
  const list = (await api('GET', `/chats/${encodeURIComponent(CUSTOMER)}/messages`)).json.messages;
  quoteId = list.find((m) => m.fromMe && !m.id.startsWith('local-'))?.id ?? null;
}
check(Boolean(quoteId), 'fake WhatsApp gives the price its id', quoteId);
check(
  (await api('POST', '/dev/fake-reaction', { messageId: quoteId, emoji: '👍' })).status === 200,
  'customer reacts 👍 to the price',
);

const reader = (await api('POST', '/integrations/tokens', { name: 'reader', expiresInDays: 30 }))
  .json;
const sender = (
  await api('POST', '/integrations/tokens', { name: 'sender', expiresInDays: 30, canSend: true })
).json;

const readClient = await connect(reader.secret);
const readTools = (await readClient.listTools()).tools;
check(
  !readTools.some((t) => t.name === 'react_to_message'),
  'read-only token: no react_to_message',
);
const page1 = body(
  await readClient.callTool({ name: 'get_messages', arguments: { jid: CUSTOMER } }),
);
const priced = page1.messages.find((m) => m.id === quoteId);
check(
  priced?.reactions?.length === 1 &&
    priced.reactions[0].emoji === '👍' &&
    priced.reactions[0].from === 'customer',
  "get_messages shows the customer's 👍 on the price",
  JSON.stringify(priced?.reactions),
);
await readClient.close();

const client = await connect(sender.secret);
const tool = (await client.listTools()).tools.find((t) => t.name === 'react_to_message');
check(
  tool?.annotations?.readOnlyHint === false && tool?.annotations?.openWorldHint === true,
  'react_to_message listed for the sending token as a change that reaches WhatsApp',
);
const reacted = await client.callTool({
  name: 'react_to_message',
  arguments: { messageId: question.id, emoji: '🙏' },
});
check(
  !reacted.isError && body(reacted).emoji === '🙏',
  'react_to_message reacts 🙏',
  reacted.content[0].text,
);
const bad = await client.callTool({
  name: 'react_to_message',
  arguments: { messageId: 'NOT-A-MESSAGE', emoji: '👍' },
});
check(bad.isError === true, 'unknown message refused', bad.content[0].text);
const page2 = body(await client.callTool({ name: 'get_messages', arguments: { jid: CUSTOMER } }));
const asked = page2.messages.find((m) => m.id === question.id);
check(
  asked?.reactions?.[0]?.emoji === '🙏' && asked.reactions[0].from === 'team',
  'get_messages shows the team reaction, named after the token owner',
  JSON.stringify(asked?.reactions),
);
await client.close();

const audit = (await api('GET', '/audit?limit=20')).json;
const rows = (audit.entries ?? audit.rows ?? audit.items ?? []).filter(
  (e) => e.action === 'mcp.react',
);
check(
  rows.length === 1 && !JSON.stringify(rows).includes('kuih'),
  'one mcp.react audit row, without message text',
  String(rows.length),
);

// The inbox shows both reactions under their bubbles (desktop 1280 and phone 360).
if (SHOTS) {
  mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch(
    process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  );
  for (const [name, viewport] of [
    ['desktop', { width: 1280, height: 800 }],
    ['mobile', { width: 360, height: 740 }],
  ]) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    // Sign in through the API and hand the session cookie to the browser.
    const login = await fetch(BASE + '/api/auth/login', {
      method: 'POST',
      headers: { origin: BASE, 'content-type': 'application/json' },
      body: JSON.stringify({ username: admin.username, password: admin.password }),
    });
    const [pair] = (login.headers.get('set-cookie') ?? '').split(';');
    const eq = pair.indexOf('=');
    await ctx.addCookies([{ name: pair.slice(0, eq), value: pair.slice(eq + 1), url: BASE }]);
    await page.goto(BASE + '/chats/' + encodeURIComponent(CUSTOMER));
    const badges = page.getByTestId('reaction-badges');
    await badges.first().waitFor();
    const texts = await badges.allTextContents();
    check(
      texts.includes('👍') && texts.includes('🙏'),
      `${name}: inbox shows 👍 on the price and 🙏 on the question`,
      texts.join(' '),
    );
    await page.screenshot({ path: join(SHOTS, `mcp-reactions-${name}.png`) });
    await ctx.close();
  }
  await browser.close();
}
finish();
