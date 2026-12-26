// WhatsApp polls and the AI (docs/polls.md): the agent's Polls switch, create_poll in group, direct and scheduled
// turns, Try it, a hand-over, and Ask Ezy's poll card and `polls` on its proposals. Mock model, fake WhatsApp.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AskEzyBlock } from '@ezychat/shared';
import { FakeWaAdapter } from '@ezychat/wa';
import { agentById, listAgents } from '../src/ai/agents.js';
import { setAgentGroups, setGroupChat } from '../src/ai/groups.js';
import type { AiPrompt, AiProvider } from '../src/ai/provider-types.js';
import { createAiService } from '../src/ai/service.js';
import { createMessageService } from '../src/messages/service.js';
import { createScheduledService, type ScheduledService } from '../src/scheduled/service.js';
import { getChats, getMessages } from '../src/wa-bridge/index.js';
import { act, askEzy, askEzyApp, closeAskEzyApps, exec } from './ask-ezy-kit.js';
import { authHeaders, createUserAndLogin } from './auth-helpers.js';
import { makeTestApp, type TestApp } from './helpers.js';

const G = '120363000000001@g.us';
const OWN = '60000000000@s.whatsapp.net';
const FARAH = '60111111111@s.whatsapp.net';
const DM = '60133333333@s.whatsapp.net';
const POLL = { question: 'Working tomorrow?', options: ['Yes', 'No'], multiple: false };
const BUSINESS = {
  qrLink: false,
  history: false,
  groups: true,
  templates: true,
  needsPublicUrl: true,
  replyWindowHours: 24,
};

type Decision = { reply: string; action: string; handoffReason?: string | null };
let t: TestApp | undefined;
let decide: (prompt: AiPrompt) => Decision | Promise<Decision>;
let prompts: AiPrompt[];
let agentId: number;
let scheduled: ScheduledService;
let clock: number;
let actor: { userId: number; ip: null };
let seq = 0;

afterEach(async () => {
  await t?.close();
  t = undefined;
  await closeAskEzyApps();
  vi.useRealTimers();
});

const makePoll = (prompt: AiPrompt, over: object = {}) =>
  exec(prompt.tools ?? {}, 'create_poll', { ...POLL, ...over });

async function setUp(opts: { polls?: boolean; business?: boolean } = {}) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  prompts = [];
  decide = async (prompt) => {
    await makePoll(prompt);
    return { reply: 'Please vote.', action: 'answer' };
  };
  const provider: AiProvider = {
    generate: vi.fn(async (_s, _k, prompt: AiPrompt) => {
      prompts.push(prompt);
      return decide(prompt);
    }) as AiProvider['generate'],
    connection: () => ({ state: 'connected', loginUrl: null, error: null }),
    login: vi.fn(),
    logout: vi.fn(),
    shutdown: vi.fn(async () => {}),
  };
  clock = Date.UTC(2026, 10, 7, 0, 30);
  const app = await makeTestApp({
    wa: new FakeWaAdapter({
      me: { jid: OWN, name: 'Kopi Apong' },
      ...(opts.business ? { capabilities: BUSINESS } : {}),
    }),
    beforeBuild: async (ctx) => {
      await ctx.services.scheduled?.shutdown();
      await ctx.services.ai!.shutdown();
      ctx.services.messages!.shutdown();
      ctx.services.messages = createMessageService(ctx, {
        now: () => Date.now(),
        queue: { spacingMs: 0 },
      });
      ctx.services.ai = createAiService(ctx, { provider, isOnline: () => true });
      scheduled = createScheduledService(ctx, { now: () => clock, timers: false });
      ctx.services.scheduled = scheduled;
    },
  });
  t = app;
  const { user, cookie } = await createUserAndLogin(app, { role: 'admin' });
  actor = { userId: user.id, ip: null };
  const ai = app.ctx.services.ai!;
  ai.saveConnection({ mode: 'api', model: '', apiKey: 'test-api-key-123' }, actor);
  ai.saveMember({ displayName: 'Aina', enabled: false, instructions: '' }, actor);
  ai.addText(null, { name: 'Business context', text: 'Kopi Apong opens 8am to 6pm.' }, actor);
  ai.saveMember({ displayName: 'Aina', enabled: true, instructions: '' }, actor);
  agentId = listAgents(app.ctx.db)[0]!.id;
  if (opts.polls !== false) ai.setAgentPolls(agentId, true, actor);
  getChats(app.ctx).upsertFromWa({ jid: G, type: 'group', name: 'Kopi Staff' });
  if (!opts.business) {
    setAgentGroups(app.ctx, agentId, true, actor);
    setGroupChat(app.ctx, G, true, actor);
  }
  return { app, ai, cookie };
}

async function incoming(app: TestApp, chatJid: string, body: string, tagged = false) {
  await getMessages(app.ctx).ingest(
    {
      id: `in-${++seq}`,
      chatJid,
      body,
      type: 'text',
      fromMe: false,
      senderJid: chatJid === G ? FARAH : chatJid,
      senderName: 'Farah Aziz',
      timestamp: Date.now(),
      quotedId: null,
      media: null,
      ...(tagged ? { mentionedJids: [OWN] } : {}),
    },
    'live',
  );
  await vi.advanceTimersByTimeAsync(15_000);
}
const toolNames = () => prompts.map((p) => Object.keys(p.tools ?? {}).includes('create_poll'));

describe('an AI agent with Polls on', { timeout: 30_000 }, () => {
  it('sends its poll after the reply in a group, then reads the votes', async () => {
    const { app } = await setUp();
    await incoming(app, G, '@60000000000 who works tomorrow?', true);
    expect(app.wa.sent.map((s) => s.text)).toEqual(['Please vote.']);
    expect(app.wa.polls).toEqual([
      expect.objectContaining({ chatJid: G, poll: expect.objectContaining(POLL_SENT) }),
    ]);
    const poll = getMessages(app.ctx).listPolls(G, { limit: 1 })[0]!;
    expect(poll.sentByUserId).toBe(agentById(app.ctx.db, agentId)!.userId);

    app.wa.simulatePollVote({
      chatJid: G,
      targetId: poll.id,
      options: ['Yes'],
      senderJid: FARAH,
      senderName: 'Farah Aziz',
    });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(prompts).toHaveLength(1); // a vote never starts a turn
    decide = () => ({ reply: 'One yes so far.', action: 'answer' });
    await incoming(app, G, '@60000000000 how many said yes?', true);
    expect(JSON.stringify(prompts[1]!.input)).toContain(
      '[poll, choose one: Yes 1 (Farah Aziz), No 0] Working tomorrow?',
    );
  });

  it('may send the poll alone, keeps to 3 different polls and sends none with a hand-over', async () => {
    const { app } = await setUp();
    const answers: unknown[] = [];
    decide = async (prompt) => {
      for (const question of ['A?', 'A?', 'B?', 'C?', 'D?'])
        answers.push(await makePoll(prompt, { question }));
      return { reply: '', action: 'no_reply' };
    };
    await incoming(app, DM, 'Send me the polls');
    expect(app.wa.sent).toEqual([]);
    expect(app.wa.polls.map((p) => p.poll.question)).toEqual(['A?', 'B?', 'C?']);
    expect(answers[1]).toContain('Already made');
    expect(answers[4]).toContain('at most 3');

    decide = async (prompt) => {
      await makePoll(prompt, { question: 'Refund?' });
      return { reply: 'A team member will help.', action: 'handoff', handoffReason: 'sensitive' };
    };
    await incoming(app, DM, 'I want a refund');
    expect(app.wa.polls).toHaveLength(3);
  });

  it('listening in a group: a poll that failed after one went out is never a second round', async () => {
    const { app } = await setUp();
    setGroupChat(app.ctx, G, { enabled: true, listen: true }, actor);
    decide = async (prompt) => {
      await makePoll(prompt);
      await makePoll(prompt, { question: 'And Sunday?' });
      return { reply: '', action: 'no_reply' };
    };
    const real = app.wa.sendPoll.bind(app.wa);
    vi.spyOn(app.wa, 'sendPoll').mockImplementation((jid, poll, opts) =>
      poll.question === 'And Sunday?'
        ? Promise.reject(new Error('refused'))
        : real(jid, poll, opts),
    );
    await incoming(app, G, 'who works this weekend?');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(app.wa.polls.map((p) => p.poll.question)).toEqual(['Working tomorrow?']);
    // The retry of a listening group would come after 1 and 5 minutes.
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(app.wa.polls).toHaveLength(1);
    expect(prompts).toHaveLength(1);
  });

  it('gets no poll tool with the switch off or on a WhatsApp Business API number', async () => {
    const off = await setUp({ polls: false });
    decide = () => ({ reply: 'Hi', action: 'answer' });
    await incoming(off.app, DM, 'Hello');
    expect(toolNames()).toEqual([false]);
    await off.app.close();

    const business = await setUp({ business: true });
    decide = () => ({ reply: 'Hi', action: 'answer' });
    await incoming(business.app, DM, 'Hello');
    expect(toolNames()).toEqual([false]);
    expect(business.ai.agentStatus(agentId).agent).toMatchObject({
      sendPolls: true,
      pollsAvailable: false,
    });
  });

  it('Try it shows the poll and sends nothing', async () => {
    const { app, cookie } = await setUp();
    const res = await app.app.inject({
      method: 'POST',
      url: '/api/ai/try',
      headers: authHeaders(cookie),
      payload: {
        agentId,
        question: 'Ask who works tomorrow',
        knowledge: { displayName: 'Aina', instructions: '', handoffRules: '' },
      },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().reply).toBe('Please vote.\n\n📊 Working tomorrow?\n• Yes\n• No');
    expect(app.wa.polls).toEqual([]);
  });

  it('the switch: admins only, audited once per change', async () => {
    const { app, cookie } = await setUp({ polls: false });
    const put = (who: string, enabled: boolean) =>
      app.app.inject({
        method: 'PUT',
        url: `/api/ai/agents/${agentId}/polls`,
        headers: authHeaders(who),
        payload: { enabled },
      });
    const member = await createUserAndLogin(app, { role: 'agent' });
    expect((await put(member.cookie, true)).statusCode).toBeGreaterThanOrEqual(403);
    const on = await put(cookie, true);
    expect(on.json().agent).toMatchObject({ sendPolls: true, pollsAvailable: true });
    await put(cookie, true);
    const rows = app.ctx.db
      .prepare("SELECT meta FROM audit_log WHERE action = 'ai.agent_polls_update'")
      .all() as Array<{ meta: string }>;
    expect(rows.map((r) => JSON.parse(r.meta))).toEqual([{ agentId, enabled: true }]);
  });
});

const POLL_SENT = { question: 'Working tomorrow?', options: ['Yes', 'No'] };

describe('scheduled tasks', { timeout: 30_000 }, () => {
  it('sends text and poll with the task’s mark; a poll alone counts as sent; preview is text', async () => {
    const { app } = await setUp();
    vi.useRealTimers();
    const task = scheduled.create(
      agentId,
      {
        name: 'Attendance',
        time: '08:30',
        dayRule: 'daily',
        days: [],
        chatJid: G,
        instruction: 'Ask who works tomorrow with a poll: Yes or No.',
        enabled: true,
      },
      actor,
    );
    clock += 86_400_000;
    await scheduled.tick();
    await scheduled.idle();
    expect(app.wa.sent.map((s) => s.text)).toEqual(['Please vote.']);
    expect(app.wa.polls).toHaveLength(1);
    const poll = () => getMessages(app.ctx).listPolls(G, { limit: 5 });
    expect(poll()[0]!.scheduledTask?.id).toBe(task.id);

    decide = async (prompt) => {
      await makePoll(prompt);
      return { reply: '', action: 'no_reply' };
    };
    clock += 86_400_000;
    await scheduled.tick();
    await scheduled.idle();
    expect(app.wa.sent).toHaveLength(1);
    expect(app.wa.polls).toHaveLength(2);
    expect(scheduled.runs(agentId, task.id).runs.map((r) => r.result)).toEqual(['sent', 'sent']);

    const preview = await scheduled.preview(
      agentId,
      { chatJid: G, instruction: 'Ask with a poll.' },
      actor,
    );
    expect(preview).toMatchObject({ result: 'sent', text: '📊 Working tomorrow?\n• Yes\n• No' });
    expect(app.wa.polls).toHaveLength(2);
  });
});

describe('Ask Ezy', { timeout: 30_000 }, () => {
  const pollCard = (blocks: AskEzyBlock[]) => blocks.find((b) => b.type === 'poll_proposal');
  const json = JSON.stringify;

  async function ezy(opts: Parameters<typeof askEzyApp>[0] = {}) {
    const s = await askEzyApp(opts);
    getChats(s.t.ctx).upsertFromWa({ jid: G, type: 'group', name: 'Kopi Staff' });
    return s;
  }
  type Ezy = Awaited<ReturnType<typeof ezy>>;
  const propose = (s: Ezy, lookUp = true) => {
    const got: { result?: Record<string, unknown> } = {};
    s.setScript(async (tools) => {
      if (lookUp) await exec(tools, 'list_chats', { limit: 5 });
      got.result = await exec(tools, 'propose_poll', { chatJid: G, ...POLL });
      return {
        text: 'Here is the poll.',
        blocks: [{ type: 'poll_proposal', json: json({ id: got.result.proposalId }) }],
        followUps: [],
      };
    });
    return got;
  };

  it('shows a member the poll card; Send poll sends it once in their name, with no Undo', async () => {
    const s = await ezy({ fastOnly: true });
    propose(s);
    const card = pollCard((await askEzy(s.t, s.memberCookie, 'Ask the staff group')).blocks)!;
    expect(card).toMatchObject({
      status: 'proposed',
      jid: G,
      chatName: 'Kopi Staff',
      chatType: 'group',
      ...POLL,
    });
    expect(s.t.wa.polls).toEqual([]);
    const id = (card as { id: string }).id;
    // Another person's card does not exist for the admin.
    expect((await act(s.t, s.adminCookie, id, 'apply')).statusCode).toBe(404);
    for (let i = 0; i < 2; i++) {
      const res = await act(s.t, s.memberCookie, id, 'apply');
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().status).toBe('applied');
    }
    await vi.waitFor(() => expect(s.t.wa.polls).toHaveLength(1), { timeout: 5000 });
    expect(getMessages(s.t.ctx).listPolls(G, { limit: 5 })).toMatchObject([
      { sentByUserId: s.member.id },
    ]);
    for (const action of ['undo', 'discard']) {
      const res = await act(s.t, s.memberCookie, id, action);
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('poll_sent');
    }
    expect(s.logLines.join('')).not.toContain('Working tomorrow');
  });

  it('a member cannot act on anything but a poll card', async () => {
    const s = await ezy({ fastOnly: true });
    expect((await act(s.t, s.memberCookie, 'nope', 'apply')).statusCode).toBe(403);
  });

  it('a dismissed card sends nothing until it is shown again', async () => {
    const s = await ezy({ fastOnly: true });
    propose(s);
    const card = pollCard((await askEzy(s.t, s.adminCookie, 'Poll the staff')).blocks)!;
    const id = (card as { id: string }).id;
    expect((await act(s.t, s.adminCookie, id, 'discard')).json().status).toBe('discarded');
    expect((await act(s.t, s.adminCookie, id, 'apply')).statusCode).toBe(404);
    expect((await act(s.t, s.adminCookie, id, 'undo')).json().status).toBe('proposed');
    expect(s.t.wa.polls).toEqual([]);
  });

  it('refuses a chat it did not look up in this answer', async () => {
    const s = await ezy({ fastOnly: true });
    const got = propose(s, false);
    const answer = await askEzy(s.t, s.adminCookie, 'Poll the staff');
    expect(got.result!.error).toContain('look the chat up first');
    expect(pollCard(answer.blocks)).toBeUndefined();
  });

  it('a task with polls turns the agent’s switch on, and Undo turns it off again', async () => {
    const s = await ezy();
    const agent = listAgents(s.t.ctx.db)[0]!;
    const turn = vi
      .spyOn(s.ai, 'scheduledTurn')
      .mockResolvedValue({ outcome: 'send', text: null, polls: [POLL], lookups: [] } as never);
    let id = '';
    s.setScript(async (tools) => {
      expect(tools.propose_poll).toBeUndefined();
      await exec(tools, 'list_chats', { limit: 5 });
      const r = await exec(tools, 'propose_scheduled_task', {
        agentId: agent.id,
        chatJid: G,
        name: 'Attendance',
        time: '18:00',
        dayRule: 'daily',
        instruction: 'Ask who works tomorrow with a poll.',
        polls: true,
      });
      id = String(r.proposalId);
      return {
        text: 'Here.',
        blocks: [{ type: 'task_proposal', json: json({ id }) }],
        followUps: [],
      };
    });
    const answer = await askEzy(s.t, s.adminCookie, 'Poll the staff every day at 6pm');
    expect(answer.blocks[0]).toMatchObject({
      type: 'task_proposal',
      polls: true,
      preview: '📊 Working tomorrow?\n• Yes\n• No',
    });
    expect(turn.mock.calls[0]![0]).toMatchObject({ preview: true, pollsOn: true });
    expect(agentById(s.t.ctx.db, agent.id)!.sendPolls).toBe(false);
    expect((await act(s.t, s.adminCookie, id, 'apply')).statusCode).toBe(200);
    expect(agentById(s.t.ctx.db, agent.id)!.sendPolls).toBe(true);
    expect((await act(s.t, s.adminCookie, id, 'undo')).json().status).toBe('proposed');
    expect(agentById(s.t.ctx.db, agent.id)!.sendPolls).toBe(false);
  });

  it('polls for an existing task: a card of its own, and Undo of one task keeps the other’s polls', async () => {
    const s = await ezy();
    const agent = listAgents(s.t.ctx.db)[0]!;
    vi.spyOn(s.ai, 'scheduledTurn').mockResolvedValue({
      outcome: 'send',
      text: null,
      polls: [POLL],
      lookups: [],
    } as never);
    const spec = {
      name: 'Attendance',
      enabled: true,
      time: '18:00',
      dayRule: 'daily' as const,
      days: [],
      chatJid: G,
      instruction: 'Ask who works tomorrow with a poll: Yes, No.',
    };
    const task = s.t.ctx.services.scheduled!.create(agent.id, spec, actor);
    let id = '';
    let refused: Record<string, unknown> = {};
    const answer = (block: string) => ({
      text: 'Here.',
      blocks: [{ type: 'task_proposal' as const, json: json({ id: block }) }],
      followUps: [],
    });
    const edit = () =>
      s.setScript(async (tools) => {
        const r = await exec(tools, 'propose_scheduled_task_edit', {
          taskId: task.id,
          polls: true,
        });
        refused = r;
        id = String(r.proposalId);
        return r.proposalId ? answer(id) : { text: 'No.', blocks: [], followUps: [] };
      });
    edit();
    const first = await askEzy(s.t, s.adminCookie, 'Let the attendance task send its poll');
    expect(first.blocks[0]).toMatchObject({ type: 'task_proposal', polls: true });
    const editId = id;
    expect((await act(s.t, s.adminCookie, editId, 'apply')).statusCode).toBe(200);
    const on = () => agentById(s.t.ctx.db, agent.id)!.sendPolls;
    expect(on()).toBe(true);
    // Already on: nothing changes.
    await askEzy(s.t, s.adminCookie, 'Let the attendance task send its poll');
    expect(String(refused.error)).toContain('Nothing changes');

    s.setScript(async (tools) => {
      await exec(tools, 'list_chats', { limit: 5 });
      const r = await exec(tools, 'propose_scheduled_task', {
        agentId: agent.id,
        chatJid: G,
        name: 'Lunch',
        time: '11:00',
        dayRule: 'daily',
        instruction: 'Ask who wants lunch with a poll.',
        polls: true,
      });
      id = String(r.proposalId);
      return answer(id);
    });
    await askEzy(s.t, s.adminCookie, 'And a lunch poll every day at 11');
    expect((await act(s.t, s.adminCookie, id, 'apply')).statusCode).toBe(200);
    expect((await act(s.t, s.adminCookie, editId, 'undo')).json().status).toBe('proposed');
    expect(on()).toBe(true);
    expect((await act(s.t, s.adminCookie, id, 'undo')).json().status).toBe('proposed');
    expect(on()).toBe(false);
  });

  it('a new agent with polls starts with the switch on, and Undo still removes it', async () => {
    const s = await ezy({ several: true });
    vi.spyOn(s.ai, 'scheduledTurn').mockResolvedValue({
      outcome: 'skip',
      reason: 'nothing_to_send',
    } as never);
    let id = '';
    s.setScript(async (tools) => {
      await exec(tools, 'list_chats', { limit: 5 });
      const agent = await exec(tools, 'propose_agent', {
        name: 'Attendance taker',
        inboxId: 1,
        purpose: 'Asks the staff group who works tomorrow.',
      });
      const task = await exec(tools, 'propose_scheduled_task', {
        agentProposalId: agent.proposalId,
        chatJid: G,
        name: 'Attendance',
        time: '18:00',
        dayRule: 'daily',
        instruction: 'Ask who works tomorrow with a poll.',
        polls: true,
      });
      id = String(task.proposalId);
      return {
        text: 'Here.',
        blocks: [{ type: 'task_proposal', json: json({ id }) }],
        followUps: [],
      };
    });
    await askEzy(s.t, s.adminCookie, 'A new agent that polls the staff every day at 6pm');
    const res = await act(s.t, s.adminCookie, id, 'apply');
    expect(res.statusCode, res.body).toBe(200);
    expect(agentById(s.t.ctx.db, res.json().agentId)).toMatchObject({
      sendPolls: true,
      enabled: false,
    });
    await act(s.t, s.adminCookie, id, 'undo');
    expect(agentById(s.t.ctx.db, res.json().agentId)).toBeNull();
  });

  it('a group agent with polls gets the switch on', async () => {
    const s = await ezy({ several: true });
    let id = '';
    s.setScript(async (tools) => {
      await exec(tools, 'list_chats', { limit: 5 });
      const r = await exec(tools, 'propose_group_agent', {
        name: 'Roster helper',
        inboxId: 1,
        chatJid: G,
        instructions: 'Poll the staff',
        polls: true,
      });
      id = String(r.groupAgentProposalId);
      return {
        text: 'Here.',
        blocks: [{ type: 'group_agent_proposal', json: json({ id }) }],
        followUps: [],
      };
    });
    const answer = await askEzy(s.t, s.adminCookie, 'Poll the staff');
    expect(answer.blocks[0]).toMatchObject({ type: 'group_agent_proposal', polls: true });
    const res = await act(s.t, s.adminCookie, id, 'apply');
    expect(res.statusCode, res.body).toBe(200);
    expect(agentById(s.t.ctx.db, res.json().agentId)!.sendPolls).toBe(true);
    expect((await act(s.t, s.adminCookie, id, 'undo')).json().status).toBe('proposed');
  });
});
