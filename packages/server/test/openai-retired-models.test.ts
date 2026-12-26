import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiProvider } from '../src/ai/provider-types.js';
import { currentOpenAiModel } from '../src/ai/openai-models.js';
import { createAiService } from '../src/ai/service.js';
import { AI_PROVIDER_KEY, AI_SECRET_KEY, aiProviderSettings } from '../src/ai/settings-keys.js';
import { TASK_MODELS_KEY } from '../src/ai/task-models.js';
import { generateOpenAi } from '../src/ai/provider.js';
import { authHeaders } from './auth-helpers.js';
import { makeTestApp } from './helpers.js';

const BEFORE = Date.UTC(2027, 0, 13, 23, 59);
const AFTER = Date.UTC(2027, 0, 14);
let t: Awaited<ReturnType<typeof makeTestApp>> | undefined;
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await t?.close();
  t = undefined;
});
const at = (now: number) => vi.useFakeTimers({ toFake: ['Date'], now });

describe('currentOpenAiModel', () => {
  it('switches on the shutdown day, not before', () => {
    for (const id of ['gpt-4.1', 'gpt-4.1-mini', 'gpt-4o', 'gpt-4o-mini']) {
      expect(currentOpenAiModel(id, BEFORE), id).toBe(id);
      expect(currentOpenAiModel(id, AFTER), id).toBe('gpt-6-luna');
    }
    expect(currentOpenAiModel('gpt-5', BEFORE)).toBe('gpt-6.2-sol');
    expect(currentOpenAiModel('gpt-5-mini', BEFORE)).toBe('gpt-6.1-terra');
    expect(currentOpenAiModel('gpt-5.1', AFTER)).toBe('gpt-5.1');
  });
  it('follows the base model for a dated snapshot and a fine-tuned model', () => {
    expect(currentOpenAiModel('gpt-4.1-2025-04-14', AFTER)).toBe('gpt-6-luna');
    expect(currentOpenAiModel('gpt-4-0613', BEFORE)).toBe('gpt-6.2-sol');
    expect(currentOpenAiModel('gpt-3.5-turbo-0125', BEFORE)).toBe('gpt-6.1-terra');
    const tuned = 'ft:gpt-4.1-mini-2025-04-14:acme::abc';
    expect(currentOpenAiModel(tuned, BEFORE)).toBe(tuned);
    expect(currentOpenAiModel(tuned, AFTER)).toBe('gpt-6-luna');
  });
  it('leaves every other name alone', () => {
    for (const id of ['', 'gpt-6.1-terra', 'gpt-5.5', 'gpt-5.2', 'my-own-model'])
      expect(currentOpenAiModel(id, AFTER), id).toBe(id);
  });
});

/** An install with an OpenAI key saved by an older version, opened by this one. */
async function olderInstall(stored: unknown, rows: unknown = {}) {
  t = await makeTestApp();
  const auth = t.ctx.services.auth!;
  const admin = auth.createUser({
    username: 'admin',
    displayName: 'Admin',
    password: 'password123',
    role: 'admin',
    mustChangePassword: false,
  });
  const cookie = `sid=${auth.createSession(admin.id, { ip: '127.0.0.1', userAgent: 't' })}`;
  t.ctx.settings.setSecret(AI_SECRET_KEY, 'sk-older-install-123');
  if (stored) t.ctx.settings.set(AI_PROVIDER_KEY, stored);
  t.ctx.settings.set(TASK_MODELS_KEY, rows);
  const get = async (url: string) =>
    (await t!.app.inject({ method: 'GET', url, headers: authHeaders(cookie) })).json();
  const save = (payload: Record<string, unknown>) =>
    t!.app.inject({
      method: 'PATCH',
      url: '/api/ai/connection',
      headers: authHeaders(cookie),
      payload,
    });
  return { get, save };
}

describe('an install that used an OpenAI model that shuts down', () => {
  it.each([
    ['an empty model', { mode: 'api', model: '' }],
    ['gpt-4.1-mini by name', { mode: 'api', model: 'gpt-4.1-mini' }],
    ['a key without a saved connection', null],
  ])('%s: keeps gpt-4.1-mini until 14 January, then runs gpt-6-luna', async (_name, stored) => {
    const s = await olderInstall(stored);
    at(BEFORE);
    expect((await s.get('/api/ai/task-models')).mainModel).toBe('gpt-4.1-mini');
    at(AFTER);
    const status = await s.get('/api/ai/task-models');
    expect(status).toMatchObject({ mainModel: 'gpt-6-luna', fastModel: 'gpt-6-luna' });
    expect(status.tasks.agentReplies).toMatchObject({
      model: 'gpt-6-luna',
      effectiveThinking: 'medium',
      unavailable: null,
    });
    expect((await s.get('/api/ai')).settings.model).toBe('gpt-6-luna');
  });

  it('a saved row keeps its older model until the day, then follows without a warning', async () => {
    const s = await olderInstall(
      { mode: 'api', model: 'gpt-6.2-sol' },
      { api: { writing: { choice: 'gpt-4.1' }, translate: { choice: 'gpt-5.5' } } },
    );
    at(BEFORE);
    expect((await s.get('/api/ai/task-models')).tasks.writing).toMatchObject({
      model: 'gpt-4.1',
      unavailable: null,
    });
    at(AFTER);
    const { tasks, models } = await s.get('/api/ai/task-models');
    expect(tasks.writing).toMatchObject({ model: 'gpt-6-luna', unavailable: null });
    expect(tasks.translate).toMatchObject({ model: 'gpt-5.5', unavailable: null });
    expect(models.map((m: { id: string }) => m.id)).not.toContain('gpt-4.1');
  });

  it('an empty model saved from now on means gpt-6.1-terra', async () => {
    const s = await olderInstall({ mode: 'api', model: '' });
    expect((await s.save({ mode: 'api', model: '' })).statusCode).toBe(200);
    expect((await s.get('/api/ai/task-models')).mainModel).toBe('gpt-6.1-terra');
    expect((await s.get('/api/ai')).settings.model).toBe('');
  });

  it('never touches the model of another connection', async () => {
    await olderInstall({ mode: 'chatgpt', model: 'gpt-5' });
    at(AFTER);
    expect(aiProviderSettings(t!.ctx.settings)).toEqual({ mode: 'chatgpt', model: 'gpt-5' });
  });

  it('sends the replacement to OpenAI for a real call of the AI service', async () => {
    await olderInstall({ mode: 'api', model: '' });
    const sent: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      const text = JSON.stringify({ reply: 'RM10', action: 'answer', handoffReason: null });
      return new Response(
        JSON.stringify({
          id: 'resp_1',
          object: 'response',
          created_at: 1,
          model: 'gpt-6-luna',
          status: 'completed',
          output: [
            {
              type: 'message',
              id: 'msg_1',
              role: 'assistant',
              status: 'completed',
              content: [{ type: 'output_text', text, annotations: [] }],
            },
          ],
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      );
    });
    at(AFTER);
    const provider = {
      connection: () => ({ state: 'connected', loginUrl: null, error: null }),
      generate: generateOpenAi,
      login: vi.fn(),
      logout: vi.fn(),
      shutdown: vi.fn().mockResolvedValue(undefined),
    } as unknown as AiProvider;
    await t!.ctx.services.ai!.shutdown();
    const ai = (t!.ctx.services.ai = createAiService(t!.ctx, { provider }));
    ai.saveMember(
      { displayName: 'A', enabled: false, instructions: '' },
      { userId: null, ip: null },
    );
    ai.addText(
      null,
      { name: 'Delivery', text: 'Delivery costs RM10.' },
      { userId: null, ip: null },
    );
    const answer = await ai.tryAnswer({
      question: 'Delivery?',
      knowledge: { displayName: 'A', instructions: '' },
    });
    expect(answer).toMatchObject({ ok: true, reply: 'RM10', model: 'gpt-6-luna' });
    // Room for the reasoning tokens of a model that takes gpt-4.1-mini's place.
    expect(sent[0]).toMatchObject({ model: 'gpt-6-luna', max_output_tokens: 10_000 });
  });
});
