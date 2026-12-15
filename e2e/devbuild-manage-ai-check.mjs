// Dev Build check of "Can manage AI agents" (docs/manage-ai-agents.md) on a fresh Dev Build:
//   npx tsx packages/server/src/cli.ts --data <temp> --port <port> --fake-wa --mode dev --max-inboxes 3 --web-dist apps/web/dist
// A team member of inbox 2 with the tick signs an AI app in to MCP through OAuth (the path claude.ai and
// ChatGPT use: register, the member's own approval, the code swap) and calls the AI setup tools over the
// real /mcp: only inbox 2's agent exists for them, inbox 1's agent and its saved versions do not, a change
// to their agent is saved, and the tools go away when the admin removes the tick. The app's agent routes
// are checked with the member's session too. Never real app data; nothing reaches WhatsApp or a model.
// Usage: node e2e/devbuild-manage-ai-check.mjs <port>
import { createHash, randomBytes } from 'node:crypto';

const PORT = Number(process.argv[2] ?? 7492);
if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65535) throw new Error('usage: <port>');
const base = `http://127.0.0.1:${PORT}`;
const results = [];
const step = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); // NOSONAR: local check output
};
/** Every request goes to this machine's Dev Build on the checked numeric port. */
const request = (path, init) => fetch(`${base}${path}`, init); // NOSONAR (jssecurity:S5144): own server only

async function session(username, password) {
  const res = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) throw new Error(`login ${username} ${res.status}`);
  const cookie = /sid=[^;]+/.exec(res.headers.get('set-cookie') ?? '')?.[0];
  if (!cookie) throw new Error('no session cookie');
  return async (method, path, body) => {
    const r = await request(`/api${path}`, {
      method,
      headers: { cookie, origin: base, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await r.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: r.status, json };
  };
}

// --- Setup: admin, two inboxes, one agent on each, a ticked member of inbox 2 ----------------------
const setup = await (await request('/api/setup/status')).json();
if (setup.needsSetup)
  await request('/api/setup/admin', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ username: 'owner', displayName: 'Owner', password: 'owner-pass-123' }),
  });
const admin = await session('owner', 'owner-pass-123');
const inbox2 = await admin('POST', '/inboxes', { name: 'Key accounts', memberIds: [] });
const keyInbox = inbox2.json?.id ?? inbox2.json?.inbox?.id ?? 2;
await admin('POST', '/dev/fake-link', { inboxId: keyInbox });
await admin('PATCH', '/inboxes/1', { name: 'Personal' });
const agent = (displayName, instructions, inboxId) =>
  admin('POST', '/ai/agents', {
    displayName,
    enabled: false,
    preset: 'custom',
    instructions,
    inboxId,
  });
const personal = (await agent('Personal helper', 'Private family texts', 1)).json?.agent?.id;
const key = (await agent('Key accounts', 'Sell the studio app', keyInbox)).json?.agent?.id;
step('two agents on two inboxes', Boolean(personal && key), `${personal}, ${key}`);
// a saved version of the Personal agent
await admin('PUT', `/ai/agents/${personal}`, {
  displayName: 'Personal helper',
  enabled: false,
  preset: 'custom',
  instructions: 'Private family texts, v2',
  inboxId: 1,
});
const made = await admin('POST', '/users', {
  username: 'support',
  displayName: 'Support',
  role: 'agent',
  password: 'support-pass-123', // NOSONAR: throwaway password of a temp Dev Build user
});
const supportId = made.json?.id;
await admin('PUT', `/users/${supportId}/inboxes`, { inboxIds: [keyInbox] });
const ticked = await admin('PATCH', `/users/${supportId}`, { canManageAi: true });
step('admin ticks Can manage AI agents', ticked.json?.canManageAi === true);
await admin('PATCH', '/integrations/mcp', { enabled: true, membersEnabled: true });
const first = await session('support', 'support-pass-123');
await first('POST', '/auth/change-password', {
  currentPassword: 'support-pass-123',
  newPassword: 'support-pass-456', // NOSONAR: throwaway password of a temp Dev Build user
});
const support = await session('support', 'support-pass-456');

// --- The app routes with the member's session -------------------------------------------------------
const list = await support('GET', '/ai/agents');
step(
  'app: the agent list has only the Key accounts agent',
  list.status === 200 && JSON.stringify(list.json.agents.map((a) => a.id)) === `[${key}]`,
);
step(
  'app: the Personal agent is 404',
  (await support('GET', `/ai/agents/${personal}`)).status === 404,
);
step(
  'app: moving their agent to Personal is refused',
  (
    await support('PUT', `/ai/agents/${key}`, {
      displayName: 'Key accounts',
      enabled: false,
      preset: 'custom',
      instructions: 'x',
      inboxId: 1,
    })
  ).json?.error?.code === 'agent_inbox_locked',
);

// --- An AI app signs in as the member (OAuth) -------------------------------------------------------
const mcpUrl = `${base}/mcp`;
const redirect = 'https://claude.ai/api/mcp/auth_callback';
const reg = await request('/mcp/oauth/register', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    client_name: 'Manage AI check',
    redirect_uris: [redirect],
    token_endpoint_auth_method: 'client_secret_post',
    grant_types: ['authorization_code'],
  }),
});
const client = await reg.json();
const verifier = randomBytes(40).toString('base64url');
const params = new URLSearchParams({
  response_type: 'code',
  client_id: client.client_id,
  redirect_uri: redirect,
  code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  code_challenge_method: 'S256',
  state: 'check',
  resource: mcpUrl,
});
const decision = await support('POST', '/oauth/decision', {
  ...Object.fromEntries(params),
  approve: true,
});
const code = decision.json?.redirectTo
  ? new URL(decision.json.redirectTo).searchParams.get('code')
  : null;
step('member approves the app for themselves', Boolean(code), String(decision.status));
const tokenRes = await request('/mcp/oauth/token', {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    grant_type: 'authorization_code',
    code: code ?? '',
    redirect_uri: redirect,
    code_verifier: verifier,
    client_id: client.client_id,
    client_secret: client.client_secret,
    resource: mcpUrl,
  }),
});
const token = (await tokenRes.json()).access_token;
step('token issued', typeof token === 'string' && token.startsWith('ezc_pat_'));

let id = 0;
const rpc = async (method, params) => {
  const r = await request('/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  });
  return r.json();
};
const call = async (name, args) => {
  const r = (await rpc('tools/call', { name, arguments: args })).result;
  return { error: r?.isError === true, text: r?.content?.[0]?.text ?? '' };
};
const tools = async () => ((await rpc('tools/list')).result?.tools ?? []).map((t) => t.name);

await rpc('initialize', {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'check', version: '1' },
});
step('MCP: the AI setup tools are offered', (await tools()).includes('update_ai_setup'));
const agents = JSON.parse((await call('list_ai_agents', {})).text).agents.map((a) => a.id);
step('MCP: list_ai_agents has only the Key accounts agent', JSON.stringify(agents) === `[${key}]`);
const noAgent = await call('get_ai_agent_setup', {});
step(
  'MCP: no agentId is refused (no inbox-1 fall back)',
  noAgent.error && noAgent.text.includes('agentId_required'),
);
const other = await call('get_ai_agent_setup', { agentId: personal });
step(
  'MCP: the Personal agent does not exist',
  other.error && other.text.includes('agent_not_found') && !other.text.includes('Private'),
);
const versions = [];
for (let v = 1; v <= 12; v++) {
  const r = await call('get_ai_setup_version', { versionId: v });
  if (!r.error) versions.push(JSON.parse(r.text));
}
step(
  'MCP: no saved version of the Personal agent is readable',
  versions.every((v) => v.agentId === key) && !versions.some((v) => v.text?.includes('Private')),
  `${versions.length} readable, all of their agent`,
);
const change = await call('update_ai_setup', {
  agentId: key,
  target: 'instructions',
  text: 'Sell the studio app. Say the price first.',
  reason: 'Dev Build check',
});
const saved = await admin('GET', `/ai/agents/${key}`);
step(
  'MCP: their agent change is saved',
  !change.error &&
    saved.json?.settings?.instructions === 'Sell the studio app. Say the price first.',
);
const history = await call('get_ai_setup_history', { agentId: key, target: 'instructions' });
const ownVersion = history.error ? null : JSON.parse(history.text).versions[0]?.versionId;
const readOwn = ownVersion ? await call('get_ai_setup_version', { versionId: ownVersion }) : null;
step(
  'MCP: a saved version of their own agent is readable',
  Boolean(readOwn && !readOwn.error && readOwn.text.includes('Say the price first')),
  String(ownVersion),
);
const untouched = await admin('GET', `/ai/agents/${personal}`);
step(
  'the Personal agent is unchanged',
  untouched.json?.settings?.instructions === 'Private family texts, v2',
);
await admin('PATCH', `/users/${supportId}`, { canManageAi: false });
step(
  'MCP: the tools go away when the tick is removed',
  !(await tools()).includes('update_ai_setup'),
);

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
