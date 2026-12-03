import { expect, vi } from 'vitest';
import pino from 'pino';
import type { ToolSet } from 'ai';
import type { AskEzyEvent, AskEzyTurn } from '@ezychat/shared';
import type { AiAssistCall, AiProvider } from '../src/ai/provider-types.js';
import type { AssistOutput } from '../src/ai/agent/assist.js';
import { createAiService } from '../src/ai/service.js';
import { makeTestApp, type TestApp } from './helpers.js';
import { authHeaders } from './auth-helpers.js';

/**
 * Shared set-up of the Ask Ezy setup tests (`ask-ezy-setup.test.ts`, `ask-ezy-group-agent.test.ts`): a fake
 * model that runs a script against the real tools, the app with its Ask Ezy log captured, an admin and a team
 * member, and the request helpers. Each test file keeps its own chats, groups and agents.
 */

/** What the fake model does in one turn: it gets the real tools and returns the answer. */
export type Script = (tools: ToolSet) => Promise<AssistOutput>;

const open: TestApp[] = [];

/** `afterEach(closeAskEzyApps)`: restores every mock and closes the apps the test opened. */
export async function closeAskEzyApps(): Promise<void> {
  vi.restoreAllMocks();
  for (const t of open.splice(0)) await t.close();
}

/** Runs one tool as the model would. */
export const exec = async (tools: ToolSet, name: string, args: object) => {
  const fn = tools[name]?.execute;
  if (!fn) throw new Error(`no tool ${name}`);
  return (await (fn as (input: object, options: object) => Promise<unknown>)(args, {
    toolCallId: name,
    messages: [],
    context: {},
  })) as Record<string, unknown>;
};

/**
 * The fake AI provider. Its fast turn calls `start_setup` when it is offered (as a real model does for a setup
 * request), so the script runs on the main-model setup turn; `fastOnly` keeps every script on the fast turn.
 */
export function fakeAssistProvider(opts: { fastOnly?: boolean } = {}) {
  let script: Script = async () => ({ text: 'Hello', blocks: [], followUps: [] });
  const calls: AiAssistCall[] = [];
  const provider: AiProvider = {
    generate: vi.fn(),
    assist: vi.fn(async (_settings, _key, call: AiAssistCall) => {
      calls.push(call);
      if (!opts.fastOnly && !call.main && call.tools.start_setup) {
        await exec(call.tools, 'start_setup', {});
        return {
          output: { text: 'Setting up…', blocks: [], followUps: [] },
          toolCalls: ['start_setup'],
          steps: 1,
          model: 'gpt-fast',
        };
      }
      const output = await script(call.tools);
      return { output, toolCalls: [], steps: 1, model: call.main ? 'gpt-main' : 'gpt-fast' };
    }),
    connection: () => ({ state: 'connected', loginUrl: null, error: null }),
    login: vi.fn(),
    logout: vi.fn(),
    shutdown: vi.fn(async () => {}),
  };
  return { provider, calls, setScript: (s: Script) => (script = s) };
}

/**
 * The app with the fake provider and the `ask-ezy` log lines captured, an admin and a team member with their
 * cookies, the ChatGPT connection saved and (unless `noAgent`) the agent "Aina", switched off. Lite: one inbox;
 * `several`: 3 inboxes allowed (so 3 agents), 2 exist.
 */
export async function askEzyApp(
  opts: { several?: boolean; noAgent?: boolean; fastOnly?: boolean } = {},
) {
  const { provider, calls, setScript } = fakeAssistProvider(opts);
  const logLines: string[] = [];
  const t = await makeTestApp({
    ...(opts.several ? { maxInboxes: 3, inboxes: 2 } : {}),
    beforeBuild: async (ctx) => {
      await ctx.services.ai!.shutdown();
      ctx.services.ai = createAiService(ctx, { provider, isOnline: () => true });
      const capture = pino({ level: 'debug' }, { write: (line: string) => logLines.push(line) });
      const child = ctx.log.child.bind(ctx.log);
      vi.spyOn(ctx.log, 'child').mockImplementation(((bindings: Record<string, unknown>) =>
        bindings.mod === 'ask-ezy' ? capture.child(bindings) : child(bindings)) as never);
    },
  });
  open.push(t);
  const auth = t.ctx.services.auth!;
  const makeUser = (username: string, role: 'admin' | 'agent') =>
    auth.createUser({
      username,
      displayName: username,
      role,
      password: 'password123',
      mustChangePassword: false,
    });
  const admin = makeUser('admin', 'admin');
  const member = makeUser('member', 'agent');
  const cookie = (id: number) =>
    `sid=${auth.createSession(id, { ip: '127.0.0.1', userAgent: 't' })}`;
  const ai = t.ctx.services.ai!;
  const actor = { userId: admin.id, ip: null };
  ai.saveConnection({ mode: 'chatgpt', model: '' }, actor);
  if (!opts.noAgent)
    ai.saveMember({ displayName: 'Aina', enabled: false, instructions: 'Be kind.' }, actor);
  return {
    t,
    admin,
    member,
    actor,
    ai,
    logLines,
    calls,
    provider,
    adminCookie: cookie(admin.id),
    memberCookie: cookie(member.id),
    setScript,
  };
}

/** `POST /api/ask-ezy` as the signed-in user: the raw response. */
export const post = (t: TestApp, cookie: string, question: string, history: AskEzyTurn[] = []) =>
  t.app.inject({
    method: 'POST',
    url: '/api/ask-ezy',
    headers: authHeaders(cookie),
    payload: { question, history },
  });

/** One question: expects 200 and returns the answer of the NDJSON stream. */
export async function askEzy(
  t: TestApp,
  cookie: string,
  question: string,
  history: AskEzyTurn[] = [],
) {
  const res = await post(t, cookie, question, history);
  expect(res.statusCode, res.body).toBe(200);
  const events = res.payload
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as AskEzyEvent);
  const last = events.at(-1);
  if (last?.type !== 'answer') throw new Error(`no answer: ${JSON.stringify(last)}`);
  return last.answer;
}

/** Apply, Undo or Discard of a held change: `POST /api/ask-ezy/changes/:id/:action`. */
export const act = (t: TestApp, cookie: string, id: string, action: string) =>
  t.app.inject({
    method: 'POST',
    url: `/api/ask-ezy/changes/${id}/${action}`,
    headers: authHeaders(cookie),
  });
