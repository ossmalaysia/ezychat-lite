// AI CHECK (real model) of "Reads every message" groups (docs/ai-group-listen.md) on a packaged Lite
// Dev Build with a partner connector: every picture of every member reaches the partner, also when the
// partner fails, is down, or the app stops in the middle of a backlog. Fake WhatsApp; the model calls go to the AI
// connection of the test data, so run it only with the owner's agreement.
//
// Usage: node e2e/devbuild-group-listen-check.mjs --build <win-unpacked folder> --data <test data folder>
//          --login <file with "username:" and "password:" lines> [--port 7491] [--only burst,call-fails,...] [--out f.json]
//
// It starts the app itself (ELECTRON_RUN_AS_NODE, --mode dev --fake-wa) and a local https partner with one tool,
// submit_screenshot (a base64 field, deduped by SHA-256 like the real Studio) and the signed TEST connector
// list that holds it. It adds its own agent and connection and removes both at the end. Never point --data at a real app folder.
import { spawn } from 'node:child_process';
import { createHash, randomUUID, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { apiClient, checker, poll, wait } from './devbuild-client.mjs';
import { loadOrCreateCert } from './partner-mcp/cert.mjs';
import { createListKeys } from './partner-mcp/list.mjs';

const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const [build, data, loginFile] = ['--build', '--data', '--login'].map(flag);
if (!build || !data || !loginFile) throw new Error('Needs --build, --data and --login');
if (/programdata|appdata/i.test(data)) throw new Error('Refusing a real app data folder');
const PORT = Number(flag('--port') ?? 7491);
const PARTNER_PORT = 7611;
const ORIGIN = `https://127.0.0.1:${PARTNER_PORT}`;
const CONNECTOR = 'check-studio';
const only = flag('--only')?.split(',');
const { check, finish } = checker();
const sha = (b) => createHash('sha256').update(b).digest('hex');

// ── pictures: one valid PNG per label ───────────────────────────────────────────────────────────────
function png() {
  const size = 64;
  const [r, g, b] = createHash('sha256').update(randomUUID()).digest();
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      raw.set(
        [r, g, b].map((c) => (c + x + y) & 255),
        y * (size * 3 + 1) + 1 + x * 3,
      );
  const chunk = (type, body) => {
    const tagged = Buffer.concat([Buffer.from(type, 'ascii'), body]);
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length, 0);
    tagged.copy(out, 4);
    out.writeUInt32BE(crc32(tagged), 8 + body.length);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ── the partner ─────────────────────────────────────────────────────────────────────────────────────
const dir = join(tmpdir(), 'ezychat-partner-mcp');
mkdirSync(dir, { recursive: true });
const cert = loadOrCreateCert(dir);
/** sha256 → times received (the partner dedupes, so 2 = the app sent it again). */
const received = new Map();
let failCalls = 0;
const TOOL = {
  name: 'submit_screenshot',
  description:
    'Submit one LIVE dashboard screenshot of a host to the Studio. Call it once per picture.',
  inputSchema: {
    type: 'object',
    properties: {
      image_base64: { type: 'string', contentEncoding: 'base64', description: 'The picture.' },
      content_type: { type: 'string', description: 'MIME type, e.g. image/png.' },
    },
    required: ['image_base64', 'content_type'],
  },
  annotations: { title: 'Submit screenshot', readOnlyHint: false, destructiveHint: false },
};
function mcp() {
  const server = new Server({ name: 'Studio', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [TOOL] }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const hash = sha(Buffer.from(String(params.arguments?.image_base64 ?? ''), 'base64'));
    const seen = received.has(hash);
    received.set(hash, (received.get(hash) ?? 0) + 1);
    return {
      content: [
        { type: 'text', text: JSON.stringify({ status: seen ? 'already_received' : 'received' }) },
      ],
    };
  });
  return server;
}
const keys = createListKeys();
const list = Buffer.from(
  JSON.stringify({
    format: 1,
    generatedAt: new Date().toISOString().replace(/.d{3}Z$/, 'Z'),
    sequence: Math.floor(Date.now() / 1000),
    entries: [
      {
        id: CONNECTOR,
        schemaVersion: 1,
        minAppVersion: '0.1.0',
        kind: 'mcp',
        editions: ['lite', 'enterprise'],
        name: 'Studio (check)',
        summary: { en: 'Collects LIVE screenshots.' },
        description: { en: 'Test partner of the listening-group check (demo data).' },
        category: 'other',
        publisher: 'EzyChat check',
        skill: { en: 'The Studio collects the LIVE dashboard screenshots of hosts.' },
        mcp: { url: `${ORIGIN}/mcp` },
        auth: { type: 'none' },
        tools: [
          {
            name: TOOL.name,
            title: { en: 'Submit screenshot' },
            description: { en: TOOL.description },
            access: 'write',
          },
        ],
      },
    ],
  }),
);
let partner = null;
async function partnerUp() {
  partner = createServer({ cert: cert.cert, key: cert.key }, async (req, res) => {
    if (req.url === '/connectors/list-v1.json') return void res.end(list);
    if (req.url === '/connectors/list-v1.json.sig')
      return void res.end(sign(null, list, keys.privateKey).toString('base64'));
    const parts = [];
    for await (const part of req) parts.push(part);
    const body = parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : undefined;
    if (req.method !== 'POST') return void res.writeHead(405).end();
    if (body?.method === 'tools/call' && failCalls > 0) {
      failCalls--;
      return void req.socket.destroy(); // the call is lost before the partner saved anything
    }
    const server = mcp();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => void Promise.all([transport.close(), server.close()]));
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  });
  await new Promise((ok, no) => partner.once('error', no).listen(PARTNER_PORT, '127.0.0.1', ok));
}
function partnerDown() {
  partner?.close();
  partner?.closeAllConnections();
  partner = null;
}

// ── the app ─────────────────────────────────────────────────────────────────────────────────────────
const exe = join(build, 'EzyChat Lite.exe');
const bundle = join(build, 'resources/app.asar.unpacked/dist/server/server.cjs');
if (!existsSync(exe) || !existsSync(bundle)) throw new Error('No packaged Lite build there');
const BASE = `http://127.0.0.1:${PORT}`;
const api = apiClient(BASE);
let app = null;
const alive = () =>
  fetch(BASE + '/api/health').then(
    (r) => r.json(),
    () => null,
  );
async function appUp() {
  if (await alive()) throw new Error(`Port ${PORT} is in use`);
  app = spawn(
    exe,
    [
      bundle,
      '--data',
      data,
      '--port',
      String(PORT),
      '--fake-wa',
      '--mode',
      'dev',
      '--max-agents',
      '3',
    ],
    {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        CONNECTORS_TEST_ALLOW_LOCAL: '1',
        NODE_EXTRA_CA_CERTS: cert.certPath,
        EZYCHAT_CONNECTOR_LIST_URL: `${ORIGIN}/connectors/`,
        EZYCHAT_CONNECTOR_LIST_TEST_KEY: keys.publicKeyBase64,
      },
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  );
  const health = await poll(alive, 60_000);
  if (!health) throw new Error('The app did not start');
  const text = readFileSync(loginFile, 'utf8');
  const field = (name) => new RegExp(`^${name}:(.*)$`, 'im').exec(text)?.[1].trim();
  const signIn = await api('POST', '/auth/login', {
    username: field('username'),
    password: field('password'),
  });
  if (signIn.status !== 200) throw new Error(`sign-in failed: ${signIn.status}`);
  return health;
}
async function appKill() {
  const gone = new Promise((ok) => app.once('exit', ok));
  app.kill('SIGKILL');
  await gone;
}
const need = async (method, path, body) => {
  const r = await api(method, path, body);
  if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
};

// ── the scenarios ───────────────────────────────────────────────────────────────────────────────────
const run = String(Date.now()).slice(-8);
let agentId, agentUser, connected;
let groups = 0;
const enc = encodeURIComponent;
const HOSTS = [
  'Fatin',
  'Aisyah',
  'Mira',
  'Danial',
  'Wei Ling',
  'Suresh',
  'Nadia',
  'Jason',
  'Priya',
  'Hafiz',
];
const jidOf = (i) => `60117${run.slice(-5)}${String(i).padStart(2, '0')}@s.whatsapp.net`;

/** A new group that the test agent reads. */
async function group() {
  const jid = `1203639${run}${String(++groups).padStart(3, '0')}@g.us`;
  await need('POST', '/dev/fake-group', {
    groupJid: jid,
    name: `live_check_${groups}`,
    members: HOSTS.map((name, i) => ({ phone: jidOf(i).split('@')[0], name })),
  });
  await need('POST', '/dev/fake-incoming', {
    chatJid: jid,
    text: 'live tonight 8pm',
    senderJid: jidOf(0),
    senderName: HOSTS[0],
  });
  await need('PUT', `/ai/agents/${agentId}/group-chats`, {
    jids: [jid],
    enabled: true,
    listen: true,
  });
  return jid;
}
const say = (jid, host, text) =>
  need('POST', '/dev/fake-incoming', {
    chatJid: jid,
    text,
    senderJid: jidOf(host),
    senderName: HOSTS[host],
  });
async function shot(jid, host) {
  const bytes = png();
  await need('POST', '/dev/fake-incoming', {
    chatJid: jid,
    text: '',
    senderJid: jidOf(host),
    senderName: HOSTS[host],
    type: 'image',
    media: { mime: 'image/png', fileName: 'live.png', base64: bytes.toString('base64') },
  });
  return { host, sha: sha(bytes) };
}
const arrived = (shots) => shots.filter((s) => received.has(s.sha)).length;
const aiMessages = async (jid) =>
  ((await api('GET', `/chats/${enc(jid)}/messages?limit=100`)).json?.messages ?? []).filter(
    (m) => m.sentByUserId === agentUser,
  );
const results = [];
function report(name, shots, seconds, replies) {
  const ok = arrived(shots) === shots.length;
  const repeats = shots.filter((s) => (received.get(s.sha) ?? 0) > 1).length;
  check(
    ok,
    `${name}: every picture reached the partner`,
    `${arrived(shots)}/${shots.length} in ${seconds} s, sent again ${repeats}, AI replies ${replies.length}`,
  );
  results.push({
    name,
    sent: shots.length,
    arrived: arrived(shots),
    repeats,
    seconds,
    replies: replies.map((m) => m.body),
  });
}
async function settle(name, jid, shots, ms) {
  const from = Date.now();
  await poll(async () => arrived(shots) === shots.length, ms);
  const seconds = Math.round((Date.now() - from) / 1000);
  await wait(12_000); // the replies, and any picture sent twice
  report(name, shots, seconds, await aiMessages(jid));
}

const SCENARIOS = {
  // Kaki Deco, 11 Dec: several hosts post inside one quiet window.
  async burst() {
    const jid = await group();
    const shots = [];
    for (const host of [0, 1, 0, 2, 1]) shots.push(await shot(jid, host));
    await say(jid, 2, 'my live ended 10pm');
    await settle('burst of 3 hosts', jid, shots, 180_000);
    const quoted = (await aiMessages(jid)).filter((m) => m.quoted ?? m.quotedId);
    check(quoted.length >= 1, 'burst: the replies quote the member', `${quoted.length} quoted`);
  },
  // The partner loses one call: tried again after a minute, the connector stays in use.
  async 'call-fails'() {
    const jid = await group();
    failCalls = 1;
    const shots = [await shot(jid, 3)];
    await settle('one failed call', jid, shots, 180_000);
  },
  // The partner is down when the pictures come and is back after 45 s.
  async 'partner-down'() {
    const jid = await group();
    partnerDown();
    const shots = [await shot(jid, 4), await shot(jid, 5)];
    await wait(45_000);
    await partnerUp();
    await settle('partner down 45 s', jid, shots, 420_000);
    const later = [await shot(jid, 4)];
    await settle('first picture after the partner is back', jid, later, 120_000);
  },
  // The app is killed before the quiet window ends and starts again (ChatGPT sign-in not ready at start).
  async restart() {
    const jid = await group();
    const shots = [await shot(jid, 6), await shot(jid, 7), await shot(jid, 6)];
    await wait(1_000);
    await appKill();
    await appUp();
    await settle('app killed with a backlog', jid, shots, 240_000);
  },
  // 50 messages of 10 members, 20 of them pictures; killed in the middle.
  async fifty() {
    const jid = await group();
    const shots = [];
    for (let i = 0; i < 50; i++)
      if (i % 5 < 2) shots.push(await shot(jid, i % 10));
      else await say(jid, i % 10, `note ${i}: live going well`);
    await poll(async () => arrived(shots) >= 4, 180_000);
    const before = arrived(shots);
    await appKill();
    await appUp();
    console.log(`      killed after ${before}/${shots.length} pictures`);
    await settle('50 messages, killed in the middle', jid, shots, 900_000);
  },
};

try {
  await partnerUp();
  const health = await appUp();
  console.log(`build ${health.version}, AI ${(await need('GET', '/ai')).connection?.state ?? '?'}`);
  const body = {
    displayName: `Live check ${run}`,
    enabled: false,
    preset: 'custom',
    instructions:
      'You collect LIVE dashboard screenshots in this group. Every picture a member sends is a LIVE screenshot: call submit_screenshot once for each picture, then confirm in one short line how many you submitted. If a message has no picture, do not reply.',
    inboxId: 1,
  };
  const made = (await need('POST', '/ai/agents', body)).agent;
  agentId = made.id;
  agentUser = made.userId;
  await need('POST', '/connectors/list/refresh');
  await need('POST', `/connectors/mcp/${CONNECTOR}/connect`, { fields: {} });
  connected = true;
  await need('PUT', `/connectors/mcp/${CONNECTOR}/agents/${agentId}`, {
    settings: {},
    tools: { [TOOL.name]: true },
    groupTools: { [TOOL.name]: true },
  });
  await need('POST', `/ai/agents/${agentId}/documents/text`, {
    name: 'Intake',
    text: 'The Studio collects one screenshot per LIVE.',
  });
  await need('PUT', `/ai/agents/${agentId}`, { ...body, enabled: true });
  await need('PUT', `/ai/agents/${agentId}/groups`, { enabled: true });
  for (const [name, scenario] of Object.entries(SCENARIOS))
    if (!only || only.includes(name)) await scenario();
} catch (error) {
  check(false, 'the check ran to its end', error.message);
} finally {
  if (await alive()) {
    if (connected) await api('POST', `/connectors/mcp/${CONNECTOR}/disconnect`, {});
    if (agentId) await api('DELETE', `/ai/agents/${agentId}`);
  }
  if (app) app.kill();
  partnerDown();
  if (flag('--out')) writeFileSync(flag('--out'), JSON.stringify(results, null, 2));
}
finish();
