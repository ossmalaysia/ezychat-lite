// "Can manage AI agents" (docs/manage-ai-agents.md): a team member with the tick manages the AI agents of
// the inboxes they may open, in the app and over MCP, and nothing of another inbox exists for them.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AiAgentBody, User } from '@ezychat/shared';
import type { AiProvider } from '../src/ai/provider-types.js';
import { createAiService } from '../src/ai/service.js';
import { setMcpEnabled, setMcpMembersEnabled } from '../src/mcp/settings.js';
import { authHeaders } from './auth-helpers.js';
import { makeTestApp, type TestApp } from './helpers.js';
import { data, mcpClient, rpc, waitFor } from './mcp-helpers.js';
import { DreamRepo } from '../src/ai/dream/repo.js';

let t: TestApp;
let admin: User;
let sam: User; // team member of inbox 2 (Key accounts), ticked
let lee: User; // team member of inbox 2, not ticked
let adminCookie: string;
let samCookie: string;
let leeCookie: string;
let personal: number; // agent on inbox 1, which sam cannot open
let keyAccounts: number; // agent on inbox 2
const mcp = mcpClient(() => t);

const personalBody: AiAgentBody = {
  displayName: 'Personal helper',
  enabled: false,
  preset: 'custom',
  instructions: 'Private family texts',
  inboxId: 1,
};
const keyBody: AiAgentBody = {
  displayName: 'Key accounts',
  enabled: false,
  preset: 'sales',
  instructions: 'Sell the studio app',
  inboxId: 2,
};

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
const inject = (method: Method, url: string, as: string, payload?: object) =>
  t.app.inject({ method, url, headers: authHeaders(as), ...(payload ? { payload } : {}) });

function user(username: string, role: 'admin' | 'agent'): User {
  return t.ctx.services.auth!.createUser({
    username,
    displayName: username,
    role,
    password: 'password123',
    mustChangePassword: false,
  });
}
const cookieOf = (u: User) =>
  `sid=${t.ctx.services.auth!.createSession(u.id, { ip: '127.0.0.1', userAgent: 't' })}`;
const lastAudit = (action: string) =>
  JSON.parse(
    (
      t.ctx.db
        .prepare('SELECT meta FROM audit_log WHERE action = ? ORDER BY id DESC LIMIT 1')
        .get(action) as { meta: string }
    ).meta,
  ) as Record<string, unknown>;
const tick = (u: User, on: boolean) =>
  inject('PATCH', `/api/users/${u.id}`, adminCookie, { canManageAi: on });

let app = 0;
const memberToken = (u: User) =>
  t.ctx.services.apiTokens!.createForApp(
    u.id,
    { clientId: `ezc_app_manage${++app}`, name: `${u.username}-app` },
    'ip',
    { canSend: false },
  ).secret;
const toolNames = async (secret: string) =>
  ((await mcp.post(rpc('tools/list'), secret)).json().result.tools as Array<{ name: string }>).map(
    (x) => x.name,
  );

beforeAll(async () => {
  const provider: AiProvider = {
    generate: vi.fn().mockResolvedValue({ reply: 'We open at 8am.', action: 'answer' }),
    rewrite: vi.fn().mockResolvedValue({ text: 'Better text', model: 'gpt-test' }),
    connection: () => ({ state: 'connected', loginUrl: null, error: null }),
    login: vi.fn(),
    logout: vi.fn(),
    shutdown: vi.fn(async () => {}),
  };
  t = await makeTestApp({
    listen: true,
    maxInboxes: 3,
    inboxes: 2,
    beforeBuild: async (ctx) => {
      await ctx.services.ai!.shutdown();
      ctx.services.ai = createAiService(ctx, { provider, isOnline: () => true });
    },
  });
  admin = user('owner', 'admin');
  sam = user('sam', 'agent');
  lee = user('lee', 'agent');
  adminCookie = cookieOf(admin);
  samCookie = cookieOf(sam);
  leeCookie = cookieOf(lee);
  t.ctx.inboxes.repo.setMembers(1, []);
  t.ctx.inboxes.repo.setMembers(2, [sam.id, lee.id]);
  t.ctx.services.ai!.saveConnection(
    { mode: 'api', model: '', apiKey: 'test-api-key-123' },
    { userId: admin.id, ip: null },
  );
  personal = (await inject('POST', '/api/ai/agents', adminCookie, personalBody)).json().agent.id;
  keyAccounts = (await inject('POST', '/api/ai/agents', adminCookie, keyBody)).json().agent.id;
  setMcpEnabled(t.ctx, true);
  setMcpMembersEnabled(t.ctx, true);
  expect((await tick(sam, true)).statusCode).toBe(200);
});
afterAll(async () => {
  await t.close();
});

describe('the tick', () => {
  it('is set by an admin, audited, and shows on the member', async () => {
    const me = await inject('GET', '/api/me', samCookie);
    expect(me.json()).toMatchObject({ id: sam.id, canManageAi: true });
    expect((await inject('GET', '/api/me', leeCookie)).json().canManageAi).toBeUndefined();
    const row = t.ctx.db
      .prepare("SELECT meta FROM audit_log WHERE action = 'user.update' ORDER BY id DESC LIMIT 1")
      .get() as { meta: string };
    expect(JSON.parse(row.meta)).toMatchObject({ targetId: sam.id, canManageAi: true });
  });

  it('is only for team members who open whole inboxes, and only an admin sets it', async () => {
    expect((await tick(admin, true)).statusCode).toBe(400);
    const chosen = user('chosen', 'agent');
    t.ctx.db.prepare("UPDATE users SET chat_scope = 'chosen' WHERE id = ?").run(chosen.id);
    expect((await tick(chosen, true)).statusCode).toBe(400);
    const self = await inject('PATCH', `/api/users/${lee.id}`, samCookie, { canManageAi: true });
    expect(self.statusCode).toBe(403);
  });

  it('goes off when the member becomes an admin and does not come back on demotion', async () => {
    const pat = user('pat', 'agent');
    t.ctx.inboxes.repo.setMembers(2, [sam.id, lee.id, pat.id]);
    expect((await tick(pat, true)).json().canManageAi).toBe(true);
    // one whole-form save that promotes and still sends the tick: the promotion wins
    const up = await inject('PATCH', `/api/users/${pat.id}`, adminCookie, {
      role: 'admin',
      canManageAi: true,
    });
    expect(up.statusCode, up.body).toBe(200);
    expect(lastAudit('user.update')).toMatchObject({ targetId: pat.id, canManageAi: false });
    const back = await inject('PATCH', `/api/users/${pat.id}`, adminCookie, { role: 'agent' });
    expect(back.json().canManageAi).toBeUndefined();
  });

  it('goes off, audited, when the member is limited to chosen chats', async () => {
    const kim = user('kim', 'agent');
    t.ctx.inboxes.repo.setMembers(2, [sam.id, lee.id, kim.id]);
    await tick(kim, true);
    const res = await inject('PUT', `/api/users/${kim.id}/chats`, adminCookie, {
      scope: 'chosen',
      chats: [],
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(lastAudit('user.chat_scope')).toMatchObject({ targetId: kim.id, canManageAi: false });
    expect((await inject('GET', '/api/me', cookieOf(kim))).json().canManageAi).toBeUndefined();
    t.ctx.inboxes.repo.setMembers(2, [sam.id, lee.id]);
  });
});

describe('agent routes for a ticked member', () => {
  // Every route a member may use, with the agent in the path.
  const memberRoutes: Array<[Method, string, object?]> = [
    ['GET', '/api/ai/agents/:id'],
    ['PUT', '/api/ai/agents/:id/resolution-check', { enabled: false }],
    ['POST', '/api/ai/agents/:id/documents/text', { name: 'Hours', text: 'Open 9 to 5' }],
    ['GET', '/api/ai/agents/:id/documents/999'],
    ['POST', '/api/ai/agents/:id/try', { question: 'When do you open?' }],
    ['GET', '/api/ai/agents/:id/groups'],
    ['PUT', '/api/ai/agents/:id/direct', { enabled: true }],
    ['GET', '/api/ai/agents/:id/scheduled-tasks'],
    ['GET', '/api/ai/agents/:id/dream'],
  ];

  it('answers 404 for an agent of an inbox the member cannot open, as for an unknown one', async () => {
    for (const [method, path, body] of memberRoutes) {
      const res = await inject(method, path.replace(':id', String(personal)), samCookie, body);
      expect(res.statusCode, `${method} ${path}`).toBe(404);
      expect(res.json().error.code, `${method} ${path}`).toBe('agent_not_found');
    }
  });

  it('works for the agent of their own inbox', async () => {
    for (const [method, path, body] of memberRoutes) {
      const res = await inject(method, path.replace(':id', String(keyAccounts)), samCookie, body);
      expect(
        [403, 404].includes(res.statusCode) && !path.includes('999'),
        `${method} ${path}`,
      ).toBe(false);
    }
    const doc = await inject('POST', `/api/ai/agents/${keyAccounts}/documents/text`, samCookie, {
      name: 'Prices',
      text: 'Studio app RM 99',
    });
    expect(doc.statusCode, doc.body).toBe(200);
  });

  it('gives the agent page the status of their own agent only, without sign-in details', async () => {
    const own = await inject('GET', `/api/ai/agents/${keyAccounts}/ai-status`, samCookie);
    expect(own.statusCode, own.body).toBe(200);
    const body = own.json();
    expect(body.settings.instructions).toContain('studio app');
    expect(body.agents.map((a: { id: number }) => a.id)).toEqual([keyAccounts]);
    expect(body.connection).toMatchObject({ loginUrl: null, error: null });
    expect(JSON.stringify(body)).not.toContain('Private family');
    expect(
      (await inject('GET', `/api/ai/agents/${personal}/ai-status`, samCookie)).statusCode,
    ).toBe(404);
    expect(
      (await inject('GET', `/api/ai/agents/${keyAccounts}/ai-status`, leeCookie)).statusCode,
    ).toBe(403);
  });

  it('lists only their agents', async () => {
    const list = await inject('GET', '/api/ai/agents', samCookie);
    expect(list.statusCode).toBe(200);
    expect(list.json().agents.map((a: { id: number }) => a.id)).toEqual([keyAccounts]);
    const all = await inject('GET', '/api/ai/agents', adminCookie);
    expect(all.json().agents).toHaveLength(2);
  });

  it('saves their agent but never moves it to another inbox', async () => {
    const save = await inject('PUT', `/api/ai/agents/${keyAccounts}`, samCookie, {
      ...keyBody,
      instructions: 'Sell the studio app politely',
    });
    expect(save.statusCode, save.body).toBe(200);
    for (const inboxId of [1, null]) {
      const move = await inject('PUT', `/api/ai/agents/${keyAccounts}`, samCookie, {
        ...keyBody,
        inboxId,
      });
      expect(move.statusCode).toBe(403);
      expect(move.json().error.code).toBe('agent_inbox_locked');
    }
  });

  it('keeps creating, deleting, the old default-agent routes and the connection admin-only', async () => {
    const adminOnly: Array<[Method, string, object?]> = [
      ['POST', '/api/ai/agents', { ...keyBody, displayName: 'Another' }],
      ['DELETE', `/api/ai/agents/${keyAccounts}`],
      ['GET', '/api/ai'],
      ['PUT', '/api/ai', { displayName: 'x', enabled: false, instructions: 'x' }],
      ['POST', '/api/ai/try', { question: 'Hi' }],
      ['GET', '/api/ai/models'],
      ['PATCH', '/api/ai/connection', { mode: 'api', model: '', apiKey: 'x' }],
    ];
    for (const [method, url, body] of adminOnly) {
      const res = await inject(method, url, samCookie, body);
      expect(res.statusCode, `${method} ${url}`).toBe(403);
    }
  });

  it('refuses a member without the tick, and stops at once when the tick goes off', async () => {
    expect((await inject('GET', `/api/ai/agents/${keyAccounts}`, leeCookie)).statusCode).toBe(403);
    expect((await inject('GET', '/api/ai/agents', leeCookie)).statusCode).toBe(403);
    await tick(sam, false);
    expect((await inject('GET', `/api/ai/agents/${keyAccounts}`, samCookie)).statusCode).toBe(403);
    await tick(sam, true);
    expect((await inject('GET', `/api/ai/agents/${keyAccounts}`, samCookie)).statusCode).toBe(200);
  });

  it('loses an agent when the admin takes the inbox away', async () => {
    t.ctx.inboxes.repo.setMembers(2, [lee.id]);
    expect((await inject('GET', `/api/ai/agents/${keyAccounts}`, samCookie)).statusCode).toBe(404);
    t.ctx.inboxes.repo.setMembers(2, [sam.id, lee.id]);
  });
});

describe('Dream for a ticked member', () => {
  it('shows only source messages of chats the member may open (a change from before a move)', async () => {
    const personalChat = '60111111111@s.whatsapp.net';
    const keyChat = '60122222222@s.whatsapp.net';
    t.inboxWa(1).simulateIncoming({
      chatJid: personalChat,
      body: 'Family secret',
      senderName: 'Mum',
    });
    t.inboxWa(2).simulateIncoming({
      chatJid: keyChat,
      body: 'Studio app price?',
      senderName: 'Ben',
    });
    const idOf = (jid: string) =>
      (
        t.ctx.db.prepare('SELECT id FROM messages WHERE chat_jid = ? LIMIT 1').get(jid) as
          { id: string } | undefined
      )?.id;
    await waitFor(() => !!idOf(personalChat) && !!idOf(`${keyChat}#2`));
    const repo = new DreamRepo(t.ctx.db);
    const run = repo.claimRun(keyAccounts, 100, 100)!;
    const change = repo.addChange(run, keyAccounts, {
      target: 'instructions',
      itemId: null,
      itemName: null,
      before: 'Sell the studio app',
      after: 'Sell the studio app; say the price',
      summary: 'Say the price',
      sourceMessageIds: [idOf(personalChat)!, idOf(`${keyChat}#2`)!],
      checks: [{ name: 'replay', ok: true }],
      status: 'waiting',
      auto: false,
      versionId: null,
      createdAt: 102,
    });
    const url = `/api/ai/agents/${keyAccounts}/dream/changes/${change}`;
    const texts = async (as: string) =>
      ((await inject('GET', url, as)).json().sources as Array<{ text: string }>).map((s) => s.text);
    expect(await texts(samCookie)).toEqual(['Studio app price?']);
    expect(await texts(adminCookie)).toEqual(['Family secret', 'Studio app price?']);
  });
});

describe('MCP for a ticked member', () => {
  it('offers the AI setup tools only while the tick is on', async () => {
    const secret = memberToken(sam);
    expect(await toolNames(secret)).toEqual(expect.arrayContaining(['list_ai_agents']));
    expect(await toolNames(memberToken(lee))).not.toContain('list_ai_agents');
    await tick(sam, false);
    expect(await toolNames(secret)).not.toContain('list_ai_agents');
    await tick(sam, true);
  });

  it('reaches only the agents of their inboxes and always needs the agent named', async () => {
    const secret = memberToken(sam);
    const list = data(await mcp.call('list_ai_agents', {}, secret));
    expect(list.agents.map((a: { id: number }) => a.id)).toEqual([keyAccounts]);

    const noAgent = await mcp.call('get_ai_agent_setup', {}, secret);
    expect(noAgent.isError).toBe(true);
    expect(noAgent.content[0]!.text).toContain('agentId_required');

    const other = await mcp.call('get_ai_agent_setup', { agentId: personal }, secret);
    expect(other.isError).toBe(true);
    expect(other.content[0]!.text).toContain('agent_not_found');
    expect(other.content[0]!.text).not.toContain('Private family');

    const mine = await mcp.call('get_ai_agent_setup', { agentId: keyAccounts }, secret);
    expect(mine.isError).toBeFalsy();
    expect(data(mine)).toMatchObject({ agentId: keyAccounts, inboxId: 2 });

    const change = await mcp.call(
      'update_ai_setup',
      { agentId: personal, target: 'instructions', text: 'Hacked', reason: 'test' },
      secret,
    );
    expect(change.isError).toBe(true);
    const unchanged = await inject('GET', `/api/ai/agents/${personal}`, adminCookie);
    expect(unchanged.json().settings.instructions).toBe('Private family texts');
  });

  it('never shows a saved version of another inbox agent', async () => {
    // A version of the personal agent: an admin change keeps one.
    await inject('PUT', `/api/ai/agents/${personal}`, adminCookie, {
      ...personalBody,
      instructions: 'Private family texts, v2',
    });
    const versions = t.ctx.db
      .prepare('SELECT id FROM ai_setup_versions WHERE agent_id = ?')
      .all(personal) as Array<{ id: number }>;
    expect(versions.length).toBeGreaterThan(0);
    const secret = memberToken(sam);
    for (const v of versions) {
      const read = await mcp.call('get_ai_setup_version', { versionId: v.id }, secret);
      expect(read.isError).toBe(true);
      expect(read.content[0]!.text).not.toContain('Private family');
    }
  });
});
