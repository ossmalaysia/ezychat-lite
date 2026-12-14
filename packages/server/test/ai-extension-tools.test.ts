import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { AiMemberBody } from '@ezychat/shared';
import { tool, type ToolSet } from 'ai';
import { createAiService, AI_FALLBACK_MS } from '../src/ai/service.js';
import { HANDOFF_REPLY } from '../src/ai/prompt.js';
import type { AiPrompt, AiProvider } from '../src/ai/provider-types.js';
import {
  ToolHandoverError,
  tryAgentReply,
  tunnelPublicUrls,
  type AgentToolsInput,
  type AiToolCallEvent,
  type ServerExtension,
} from '../src/index.js';
import { getChats, getMessages } from '../src/wa-bridge/index.js';
import { extensionLookupsAvailable } from '../src/ai/agent/extension-tools.js';
import { listAgents } from '../src/ai/agents.js';
import { agentTurnTools } from '../src/ai/agent/turn-tools.js';
import { createMessageService } from '../src/messages/service.js';
import { makeTestApp, type TestApp } from './helpers.js';
import { authHeaders } from './auth-helpers.js';

let t: TestApp;
let provider: AiProvider;
let cookie: string;
let inputs: AgentToolsInput[];
let disposed: number;
let lookup: (args: { orderId: string }) => Promise<string>;
let extraTools: ToolSet;
/** The extension marks its tool as one that changes data (chat line "AI did", audit row). */
let changesData = false;
const jid = '60123456789@s.whatsapp.net';
const phone = '+60123456789';
const lid = '123456789@lid';
const body: AiMemberBody = { displayName: 'Sales Agent', enabled: true, instructions: '' };

const orders: ServerExtension = {
  name: 'connectors',
  async agentTools(_ctx, input) {
    inputs.push(input);
    return {
      tools: {
        get_order_status: tool({
          description: 'Order status',
          inputSchema: z.object({ orderId: z.string() }),
          execute: (args) => lookup(args),
        }),
        ...extraTools,
      },
      info: {
        get_order_status: {
          title: 'Get order status',
          sourceLabel: 'Demo catalogue',
          ...(changesData ? { change: true } : {}),
        },
      },
      dispose: async () => {
        disposed++;
      },
    };
  },
};

/** A model that calls `get_order_status` once, then answers (or stops when the turn aborts). */
function callingModel(): AiProvider['generate'] {
  return async (_settings, _key, prompt: AiPrompt, signal) => {
    const execute = prompt.tools?.get_order_status?.execute as (
      input: object,
      options: object,
    ) => Promise<unknown>;
    await execute(
      { orderId: 'A-1001' },
      { toolCallId: 'call-1', messages: [], abortSignal: signal },
    ).catch(() => {});
    signal.throwIfAborted();
    return { reply: 'Your order A-1001 has shipped.', action: 'answer' };
  };
}

async function setUp(extensions: ServerExtension[], { context = true } = {}) {
  inputs = [];
  disposed = 0;
  extraTools = {};
  lookup = async () => 'shipped';
  provider = {
    generate: vi.fn(callingModel()),
    connection: () => ({ state: 'connected', loginUrl: null, error: null }),
    login: vi.fn(),
    logout: vi.fn(),
    shutdown: vi.fn(async () => {}),
  };
  // Before the routes capture the services, so POST /api/ai/try uses this provider too.
  t = await makeTestApp({
    extensions,
    beforeBuild: async (ctx) => {
      await ctx.services.ai!.shutdown();
      ctx.services.messages!.shutdown();
      ctx.services.messages = createMessageService(ctx, {
        now: () => Date.now(),
        queue: { spacingMs: 0 },
      });
      ctx.services.ai = createAiService(ctx, { provider, isOnline: () => true });
    },
  });
  const auth = t.ctx.services.auth!;
  const admin = auth.createUser({
    username: 'admin',
    displayName: 'Admin',
    role: 'admin',
    password: 'password123',
    mustChangePassword: false,
  });
  const actor = { userId: admin.id, ip: null };
  cookie = `sid=${auth.createSession(admin.id, { ip: '127.0.0.1', userAgent: 'test' })}`;
  t.ctx.services.ai!.saveConnection({ mode: 'api', model: '', apiKey: 'test-api-key-123' }, actor);
  t.ctx.services.ai!.saveMember({ ...body, enabled: false }, actor);
  if (context)
    t.ctx.services.ai!.addText(
      null,
      { name: 'Business context', text: 'Orders ship in 2 days.' },
      actor,
    );
  if (context || extensionLookupsAvailable(t.ctx, 'sales'))
    t.ctx.services.ai!.saveMember(body, actor);
}

async function answerLive(chatJid = jid, chatJidAlt?: string) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  await getMessages(t.ctx).ingest(
    {
      id: 'in-1',
      chatJid,
      chatJidAlt,
      body: 'Where is order A-1001?',
      type: 'text',
      fromMe: false,
      senderJid: chatJid,
      senderName: 'Customer',
      timestamp: Date.now(),
      quotedId: null,
      media: null,
    },
    'live',
  );
  await vi.advanceTimersByTimeAsync(AI_FALLBACK_MS + 1500);
}

beforeEach(() => {
  vi.useRealTimers();
});
afterEach(async () => {
  await t?.close();
  vi.useRealTimers();
});

it('merges extension tools with the core tools for a live reply and disposes them', async () => {
  await setUp([orders]);
  const events: AiToolCallEvent[] = [];
  t.ctx.bus.on('ai:tool_call', (event) => events.push(event));
  await answerLive();
  expect(provider.generate).toHaveBeenCalledTimes(1);
  const prompt = vi.mocked(provider.generate).mock.calls[0]![2];
  expect(Object.keys(prompt.tools ?? {})).toEqual(['get_order_status']);
  expect(inputs).toHaveLength(1);
  // A live direct-chat reply is the only turn that may offer tools that change data.
  expect(inputs[0]).toMatchObject({
    agent: 'sales',
    chatJid: jid,
    turn: 'live',
    chatKind: 'direct',
    sender: { phone },
    lookupsOnly: false,
  });
  expect(inputs[0]!.signal).toBeInstanceOf(AbortSignal);
  expect(disposed).toBe(1);
  expect(t.wa.sent[0]?.text).toContain('shipped');
  // The bus event names the call; never its input or output.
  expect(events).toHaveLength(1);
  expect(Object.keys(events[0]!).sort()).toEqual(
    ['agent', 'agentId', 'chatJid', 'ms', 'ok', 'source', 'title', 'tool'].sort(),
  );
  expect(events[0]).toMatchObject({
    agent: 'sales',
    chatJid: jid,
    tool: 'get_order_status',
    source: 'connectors',
    title: 'Get order status',
    ok: true,
  });
  expect(JSON.stringify(events)).not.toContain('A-1001');
  expect(JSON.stringify(events)).not.toContain('shipped');
});

it('records an "AI looked up" chat event above the AI reply, title and source only', async () => {
  await setUp([orders]);
  const live: string[] = [];
  t.ctx.bus.on('chat:event', (event) => live.push(event.type));
  await answerLive();
  const events = getChats(t.ctx).events(jid);
  const used = events.filter((event) => event.type === 'ai_tool_used');
  expect(used).toHaveLength(1);
  expect(used[0]!.payload).toEqual({ title: 'Get order status', sourceLabel: 'Demo catalogue' });
  expect(used[0]!.actorId).toBe(t.ctx.services.ai!.status().member!.id);
  expect(live).toContain('ai_tool_used');
  const reply = getMessages(t.ctx)
    .list(jid, { limit: 10 })
    .messages.find((message) => message.fromMe)!;
  expect(used[0]!.at).toBeLessThanOrEqual(reply.timestamp);
  // The chat stays with the AI: the event is not an assignment change.
  expect(getChats(t.ctx).get(jid)?.assignedTo).toBe(t.ctx.services.ai!.status().member!.id);
});

it('stores a change tool as "AI did" (change: true) and audits the call with ids only', async () => {
  changesData = true;
  try {
    await setUp([orders]);
    await answerLive();
  } finally {
    changesData = false;
  }
  const used = getChats(t.ctx)
    .events(jid)
    .filter((event) => event.type === 'ai_tool_used');
  expect(used.map((event) => event.payload)).toEqual([
    { title: 'Get order status', sourceLabel: 'Demo catalogue', change: true },
  ]);
  const rows = t.ctx.db
    .prepare("SELECT user_id, meta FROM audit_log WHERE action = 'ai.tool_change'")
    .all() as Array<{ user_id: number | null; meta: string }>;
  expect(rows).toHaveLength(1);
  const meta = JSON.parse(rows[0]!.meta) as Record<string, unknown>;
  expect(meta).toMatchObject({
    chatJid: jid,
    tool: 'get_order_status',
    source: 'connectors',
    ok: true,
  });
  // Never the tool's input or output.
  expect(Object.keys(meta).sort()).toEqual(['agentId', 'chatJid', 'ms', 'ok', 'source', 'tool']);
});

it('hands the chat over with lookup_failed when an extension tool throws', async () => {
  await setUp([orders]);
  lookup = async () => {
    throw new ToolHandoverError('order system down: secret detail');
  };
  const events: AiToolCallEvent[] = [];
  const handoffs: unknown[] = [];
  t.ctx.bus.on('ai:tool_call', (event) => events.push(event));
  t.ctx.bus.on('ai:handoff', (chat) => handoffs.push(chat));
  await answerLive();
  expect(events).toEqual([expect.objectContaining({ tool: 'get_order_status', ok: false })]);
  expect(t.wa.sent[0]?.text).toBe(HANDOFF_REPLY);
  expect(handoffs).toHaveLength(1);
  expect(getChats(t.ctx).get(jid)?.assignedTo).not.toBe(t.ctx.services.ai!.status().member!.id);
  const audit = t.ctx.db
    .prepare("SELECT meta FROM audit_log WHERE action = 'ai.handoff'")
    .get() as { meta: string };
  expect(JSON.parse(audit.meta).reason).toBe('lookup_failed');
  const handedEvent = getChats(t.ctx)
    .events(jid)
    .find((event) => event.payload.handoff !== undefined);
  expect(handedEvent?.payload.handoff).toBe('lookup_failed');
  // A failed look-up is no "AI looked up" line.
  expect(
    getChats(t.ctx)
      .events(jid)
      .some((event) => event.type === 'ai_tool_used'),
  ).toBe(false);
  expect(disposed).toBe(1);
});

it('treats any error thrown by an extension tool as a failed look-up', async () => {
  await setUp([orders]);
  lookup = async () => {
    throw new TypeError('boom');
  };
  await answerLive();
  const audit = t.ctx.db
    .prepare("SELECT meta FROM audit_log WHERE action = 'ai.handoff'")
    .get() as { meta: string };
  expect(JSON.parse(audit.meta).reason).toBe('lookup_failed');
});

it('leaves out tools that collide with core or another extension, or have invalid names', async () => {
  const second: ServerExtension = {
    name: 'second',
    async agentTools() {
      return {
        tools: {
          get_order_status: tool({
            inputSchema: z.object({}),
            execute: async () => 'dup',
          }),
          second_tool: tool({ inputSchema: z.object({}), execute: async () => 'ok' }),
        },
      };
    },
  };
  await setUp([orders, second]);
  extraTools = {
    search_business_context: tool({ inputSchema: z.object({}), execute: async () => 'x' }),
    'bad name!': tool({ inputSchema: z.object({}), execute: async () => 'x' }),
  };
  await answerLive();
  const prompt = vi.mocked(provider.generate).mock.calls[0]![2];
  expect(Object.keys(prompt.tools ?? {}).sort()).toEqual(['get_order_status', 'second_tool']);
  // The kept get_order_status is the first extension's.
  expect(t.wa.sent[0]?.text).toContain('shipped');
});

it('offers no extra tools and no events without extensions (Lite)', async () => {
  await setUp([]);
  vi.mocked(provider.generate).mockResolvedValue({ reply: 'Ships in 2 days.', action: 'answer' });
  const events: AiToolCallEvent[] = [];
  t.ctx.bus.on('ai:tool_call', (event) => events.push(event));
  await answerLive();
  expect(Object.keys(vi.mocked(provider.generate).mock.calls[0]![2].tools ?? {})).toEqual([]);
  expect(events).toEqual([]);
  expect(
    getChats(t.ctx)
      .events(jid)
      .some((event) => event.type === 'ai_tool_used'),
  ).toBe(false);
});

const ask = (question: string) =>
  t.app.inject({
    method: 'POST',
    url: '/api/ai/try',
    headers: authHeaders(cookie),
    payload: { question, knowledge: { displayName: 'Agent', instructions: '' } },
  });

it.each([false, true])(
  'passes a live LID sender with a phone only if WhatsApp supplied it (%s)',
  async (hasAlias) => {
    await setUp([orders]);
    await answerLive(lid, hasAlias ? jid : undefined);
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toMatchObject({ chatJid: lid, turn: 'live', chatKind: 'direct' });
    expect(inputs[0]!.sender).toEqual(hasAlias ? { lid, phone } : { lid });
  },
);

it('Try it uses extension tools without a chat and lists the look-ups', async () => {
  await setUp([orders]);
  const events: AiToolCallEvent[] = [];
  t.ctx.bus.on('ai:tool_call', (event) => events.push(event));
  const res = await ask('Where is order A-1001?');
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({
    ok: true,
    action: 'answer',
    lookups: [
      {
        tool: 'get_order_status',
        source: 'connectors',
        title: 'Get order status',
        sourceLabel: 'Demo catalogue',
        ok: true,
      },
    ],
  });
  // No chat: look-ups only.
  expect(inputs[0]).toMatchObject({
    agent: 'sales',
    chatJid: null,
    turn: 'try',
    chatKind: null,
    sender: null,
    lookupsOnly: true,
  });
  expect(events[0]).toMatchObject({ chatJid: null, ok: true });
  expect(disposed).toBe(1);
  expect(t.ctx.db.prepare('SELECT count(*) AS n FROM chat_events').get()).toEqual({ n: 0 });
});

it('Try it returns the lookup_failed hand-over when a look-up fails', async () => {
  await setUp([orders]);
  lookup = async () => {
    throw new ToolHandoverError('down');
  };
  const res = await ask('Where is order A-1001?');
  expect(res.json()).toMatchObject({
    ok: true,
    action: 'handoff',
    handoffReason: 'lookup_failed',
    reply: HANDOFF_REPLY,
    lookups: [{ tool: 'get_order_status', ok: false }],
  });
  expect(disposed).toBe(1);
});

it('tells extensions a scheduled task turn and its preview are look-ups only', async () => {
  await setUp([orders]);
  getChats(t.ctx).upsertFromWa({ jid, type: 'dm', name: 'Customer' });
  const agentId = listAgents(t.ctx.db)[0]!.id;
  const task = { name: 'Order news', instruction: 'Tell the customer where order A-1001 is.' };
  const ai = t.ctx.services.ai!;
  for (const preview of [false, true])
    await ai.scheduledTurn({ agentId, chatJid: jid, task, preview }, new AbortController().signal);
  expect(inputs).toHaveLength(2);
  expect(inputs[0]).toMatchObject({
    chatJid: jid,
    turn: 'scheduled',
    chatKind: 'direct',
    sender: { phone },
    lookupsOnly: true,
  });
  expect(inputs[1]).toMatchObject({
    chatJid: null,
    turn: 'scheduled',
    chatKind: null,
    sender: null,
    lookupsOnly: true,
  });
  const groupJid = '12001@g.us';
  getChats(t.ctx).upsertFromWa({ jid: groupJid, type: 'group', name: 'Group' });
  await ai.scheduledTurn(
    { agentId, chatJid: groupJid, task, preview: false },
    new AbortController().signal,
  );
  expect(inputs[2]).toMatchObject({
    chatJid: groupJid,
    turn: 'scheduled',
    chatKind: 'group',
    sender: null,
    lookupsOnly: true,
  });
});

it('tells extensions lookupsOnly: false only for a direct chat whose caller said false (fail closed)', async () => {
  await setUp([orders]);
  const agentId = listAgents(t.ctx.db)[0]!.id;
  const signal = new AbortController().signal;
  const turn = (input: Partial<AgentToolsInput>, lookupsOnly?: boolean) =>
    agentTurnTools(
      t.ctx,
      t.ctx.log,
      {
        agent: 'sales',
        agentId,
        chatJid: jid,
        turn: 'live',
        chatKind: 'direct',
        sender: null,
        signal,
        ...input,
      },
      { onFailure: () => {}, ...(lookupsOnly === undefined ? {} : { lookupsOnly }) },
    ).then((tools) => tools.dispose());
  await turn({ lookupsOnly: false });
  await turn({}); // an older caller that does not say
  await turn({ lookupsOnly: false }, true); // the core turn is look-ups only
  await turn({ lookupsOnly: false, chatJid: null, turn: 'try', chatKind: null }); // no chat
  await turn({ lookupsOnly: true });
  expect(inputs.map((input) => input.lookupsOnly)).toEqual([false, true, true, true, true]);
});

it('tryAgentReply answers with the saved setup for extension routes', async () => {
  await setUp([orders]);
  const result = await tryAgentReply(t.ctx, { agent: 'sales', question: 'Order A-1001?' });
  expect(result).toMatchObject({ ok: true, action: 'answer' });
  expect(result.lookups).toHaveLength(1);
  await expect(tryAgentReply(t.ctx, { agent: 'sales', question: ' ' })).rejects.toThrow();
});

it('tunnelPublicUrls lists the running Phone access address only', async () => {
  await setUp([]);
  const status = {
    mode: 'quick' as const,
    state: 'running' as const,
    url: 'https://abc.trycloudflare.com',
    hostname: null,
    lastError: null,
    logTail: [],
  };
  const tunnel = t.ctx.services.tunnel!;
  const spy = vi.spyOn(tunnel, 'status');
  spy.mockReturnValue(status);
  expect(tunnelPublicUrls(t.ctx)).toEqual(['https://abc.trycloudflare.com']);
  spy.mockReturnValue({ ...status, state: 'starting' });
  expect(tunnelPublicUrls(t.ctx)).toEqual([]);
  spy.mockReturnValue({ ...status, url: 'http://abc.example' });
  expect(tunnelPublicUrls(t.ctx)).toEqual([]);
});

describe('look-ups count as a fact source when the Business context is empty', () => {
  const withLookups = (available: () => boolean): ServerExtension => ({
    ...orders,
    hasAgentLookups: () => available(),
  });
  it('turns the agent on, answers live and in Try it through the look-up', async () => {
    // setUp turns the agent on: saveMember accepts it without Business context.
    await setUp([withLookups(() => true)], { context: false });
    const res = await ask('Where is order A-1001?');
    expect(res.json()).toMatchObject({ ok: true, action: 'answer' });
    expect(provider.generate).toHaveBeenCalledTimes(1);
    await answerLive();
    expect(provider.generate).toHaveBeenCalledTimes(2);
    expect(t.wa.sent[0]?.text).toContain('shipped');
  });

  it('still hands over at once (no model call) when no extension offers a look-up', async () => {
    await setUp([withLookups(() => false)], { context: false });
    const res = await ask('Where is order A-1001?');
    expect(res.json()).toMatchObject({
      ok: true,
      action: 'handoff',
      handoffReason: 'missing_facts',
    });
    expect(provider.generate).not.toHaveBeenCalled();
  });

  it('treats a throwing look-up check as no look-ups', async () => {
    await setUp(
      [
        withLookups(() => {
          throw new Error('boom');
        }),
      ],
      { context: false },
    );
    expect(extensionLookupsAvailable(t.ctx, 'sales')).toBe(false);
    const res = await ask('Where is order A-1001?');
    expect(res.json()).toMatchObject({ action: 'handoff', handoffReason: 'missing_facts' });
  });
});
