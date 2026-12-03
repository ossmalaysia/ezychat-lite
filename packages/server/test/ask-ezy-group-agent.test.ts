import { afterEach, describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import type { ToolSet } from 'ai';
import { LINKED_PHONE_CAPABILITIES } from '@ezychat/wa';
import type { AskEzyAnswer, AskEzyBlock, AskEzyEvent, AskEzyTurn } from '@ezychat/shared';
import type { AiAssistCall, AiProvider } from '../src/ai/provider-types.js';
import type { AssistOutput } from '../src/ai/agent/assist.js';
import { createAiService } from '../src/ai/service.js';
import { agentById, listAgents } from '../src/ai/agents.js';
import { groupChatRow, setAgentGroupChats, setAgentGroups } from '../src/ai/groups.js';
import { getChats } from '../src/wa-bridge/index.js';
import { HttpError } from '../src/http/errors.js';
import { CHANGE_TTL_MS, ProposeError } from '../src/ask-ezy/changes.js';
import { createSetupStore } from '../src/ask-ezy/setup.js';
import { makeTestApp, type TestApp } from './helpers.js';
import { authHeaders } from './auth-helpers.js';

/**
 * Ask Ezy sets up an AI agent for one WhatsApp group (design docs/features/ask-ezy-group-agent/design.md):
 * the tool's checks, the held proposal and its card, Apply (all or nothing), Undo and every refusal. The model
 * is a script that calls the real tools; no model is ever called.
 */

const RESELLERS = '120363000000000011@g.us';
const KOPI_LOVERS = '120363000000000012@g.us';
const CUSTOMER = '60123450084@s.whatsapp.net';
const WEDDING = '120363000000000021@g.us';

const INSTRUCTIONS = `You help our resellers in this group.
- Answer price and stock questions from the price list.
- Never promise a delivery date.`;
const RULES = 'Hand over refunds, complaints and orders above RM 5,000.';
const PRICES = 'Latte beans 1 kg: RM 62\nHouse blend 1 kg: RM 48';
const QUESTION = `Set up an AI agent for the Resellers KL group on Kopi Apong.

Instructions:
${INSTRUCTIONS}

Hand-off rules: ${RULES}

Knowledge - Price list:
${PRICES}`;

type Script = (tools: ToolSet) => Promise<AssistOutput>;

const open: TestApp[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const t of open.splice(0)) await t.close();
});

const exec = async (tools: ToolSet, name: string, args: object) => {
  const fn = tools[name]?.execute;
  if (!fn) throw new Error(`no tool ${name}`);
  return (await (fn as (input: object, options: object) => Promise<unknown>)(args, {
    toolCallId: name,
    messages: [],
    context: {},
  })) as Record<string, unknown>;
};

/**
 * Lite: one number, one agent ("Aina"). `several`: 3 numbers allowed (so 3 agents), 2 exist ("Kopi Apong" with
 * two groups and a customer, "Catering" with one group), 1 agent. The fake model's fast turn calls `start_setup`
 * as a real model does, so `script` runs on the main-model setup turn.
 */
async function setup(opts: { several?: boolean; noAgent?: boolean } = {}) {
  let script: Script = async () => ({ text: 'Hello', blocks: [], followUps: [] });
  const logLines: string[] = [];
  const calls: AiAssistCall[] = [];
  const provider: AiProvider = {
    generate: vi.fn(),
    assist: vi.fn(async (_settings, _key, call: AiAssistCall) => {
      calls.push(call);
      if (!call.main && call.tools.start_setup) {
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
  const chats = getChats(t.ctx);
  t.ctx.inboxes.repo.rename(1, 'Kopi Apong');
  chats.upsertFromWa({ jid: RESELLERS, type: 'group', name: 'Resellers KL' }, 1);
  chats.upsertFromWa({ jid: KOPI_LOVERS, type: 'group', name: 'Kopi Lovers Club' }, 1);
  chats.upsertFromWa({ jid: CUSTOMER, type: 'dm', name: 'Jee Fong' }, 1);
  let wedding = '';
  if (opts.several) {
    t.ctx.inboxes.repo.rename(2, 'Catering');
    chats.upsertFromWa({ jid: WEDDING, type: 'group', name: 'Wedding orders 2027' }, 2);
    wedding = (
      t.ctx.db.prepare("SELECT jid FROM chats WHERE inbox_id = 2 AND type = 'group'").get() as {
        jid: string;
      }
    ).jid;
  }
  return {
    t,
    admin,
    member,
    actor,
    ai,
    wedding,
    aina: opts.noAgent ? 0 : listAgents(t.ctx.db)[0]!.id,
    logLines,
    calls,
    adminCookie: cookie(admin.id),
    memberCookie: cookie(member.id),
    setScript: (s: Script) => (script = s),
  };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const post = (t: TestApp, cookie: string, question: string, history: AskEzyTurn[] = []) =>
  t.app.inject({
    method: 'POST',
    url: '/api/ask-ezy',
    headers: authHeaders(cookie),
    payload: { question, history },
  });
const ask = async (t: TestApp, cookie: string, question = QUESTION, history: AskEzyTurn[] = []) => {
  const res = await post(t, cookie, question, history);
  expect(res.statusCode, res.body).toBe(200);
  const events = res.payload
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as AskEzyEvent);
  const last = events.at(-1);
  if (last?.type !== 'answer') throw new Error(`no answer: ${JSON.stringify(last)}`);
  return last.answer;
};
const act = (t: TestApp, cookie: string, id: string, action: string) =>
  t.app.inject({
    method: 'POST',
    url: `/api/ask-ezy/changes/${id}/${action}`,
    headers: authHeaders(cookie),
  });
const cardOf = (answer: AskEzyAnswer) =>
  answer.blocks.find((b) => b.type === 'group_agent_proposal') as
    Extract<AskEzyBlock, { type: 'group_agent_proposal' }> | undefined;
const json = (value: object) => JSON.stringify(value);
const card = (id: unknown): AssistOutput => ({
  text: 'Here is the new group agent.',
  blocks: [{ type: 'group_agent_proposal', json: json({ id }) }],
  followUps: ['Answer only when tagged or quoted'],
});

const FULL = {
  name: 'Reseller helper',
  inboxId: 1,
  chatJid: RESELLERS,
  instructions: INSTRUCTIONS,
  handoffRules: RULES,
  items: [{ name: 'Price list', text: PRICES }],
};

/** The fake model's usual plan: look the groups up, then propose the group agent. */
async function propose(tools: ToolSet, over: Record<string, unknown> = {}) {
  await exec(tools, 'list_chats', {});
  return exec(tools, 'propose_group_agent', { ...FULL, ...over });
}

/** One question that ends with a proposed card; returns its id and the answer. */
async function proposed(s: Setup, over: Record<string, unknown> = {}, question = QUESTION) {
  let result: Record<string, unknown> = {};
  s.setScript(async (tools) => {
    result = await propose(tools, over);
    return card(result.groupAgentProposalId);
  });
  const answer = await ask(s.t, s.adminCookie, question);
  if (typeof result.groupAgentProposalId !== 'string')
    throw new Error(`not proposed: ${JSON.stringify(result)}`);
  return { id: result.groupAgentProposalId, answer };
}

/** One refused proposal: the tool's error text. */
async function refused(s: Setup, over: Record<string, unknown>, question = QUESTION) {
  let result: Record<string, unknown> = {};
  s.setScript(async (tools) => {
    result = await propose(tools, over);
    return card(result.groupAgentProposalId ?? 'none');
  });
  const answer = await ask(s.t, s.adminCookie, question);
  expect(cardOf(answer)).toBeUndefined();
  return String(result.error);
}

const documents = (s: Setup, agentId: number) =>
  s.t.ctx.db
    .prepare('SELECT name, text, internal FROM ai_documents WHERE agent_id = ? ORDER BY id')
    .all(agentId) as Array<{ name: string; text: string; internal: number }>;
const aiUsers = (s: Setup) =>
  (s.t.ctx.db.prepare("SELECT count(*) AS n FROM users WHERE kind = 'ai'").get() as { n: number })
    .n;
const setupLogs = (s: Setup) =>
  s.logLines
    .map((l) => JSON.parse(l) as Record<string, unknown>)
    .filter((l) => l.event === 'ask_ezy_setup');

describe('Ask Ezy group agent: the tool', () => {
  it('is offered to an admin only in the setup turn, never to a team member', async () => {
    const s = await setup({ several: true });
    let names: string[] = [];
    s.setScript(async (tools) => {
      names = Object.keys(tools);
      return card('unknown-id');
    });
    const answer = await ask(s.t, s.adminCookie);
    expect(names).toContain('propose_group_agent');
    // The first (fast) turn has start_setup instead of the setup tools.
    expect(Object.keys(s.calls[0]!.tools)).not.toContain('propose_group_agent');
    // A card id the store does not hold is dropped.
    expect(cardOf(answer)).toBeUndefined();

    const { id } = await proposed(s);
    s.setScript(async (tools) => {
      names = Object.keys(tools);
      return card(id);
    });
    const forMember = await ask(s.t, s.memberCookie, 'Set up a group agent');
    expect(names).not.toContain('propose_group_agent');
    expect(names).not.toContain('start_setup');
    expect(forMember.blocks).toEqual([]);
    expect((await act(s.t, s.memberCookie, id, 'apply')).statusCode).toBe(403);
  });

  it("tells the setup model the numbers that have groups, and passes the admin's messages", async () => {
    const s = await setup({ several: true });
    await ask(s.t, s.adminCookie);
    const main = s.calls.find((c) => c.main)!;
    expect(main.instructions).toContain(
      'WhatsApp numbers with groups (inboxId and name): 1 "Kopi Apong", 2 "Catering".',
    );
    expect(main.instructions).toContain('propose_group_agent');
    expect(s.calls[0]!.instructions).not.toContain('WhatsApp numbers with groups');
  });

  it('holds a proposal and fills the card from it: the texts word for word, listen on', async () => {
    const s = await setup({ several: true });
    const { id, answer } = await proposed(s);
    expect(cardOf(answer)).toEqual({
      type: 'group_agent_proposal',
      id,
      status: 'proposed',
      name: 'Reseller helper',
      instructions: INSTRUCTIONS,
      handoffRules: RULES,
      items: [{ name: 'Price list', preview: PRICES, characters: [...PRICES].length }],
      inboxName: 'Kopi Apong',
      groupName: 'Resellers KL',
      groupMembers: null,
      listen: true,
      removable: true,
    });
    expect(answer.steps.map((step) => step.key)).toEqual(['list_chats', 'propose_group_agent']);
    // Nothing exists before Apply.
    expect(listAgents(s.t.ctx.db)).toHaveLength(1);
    expect(groupChatRow(s.t.ctx.db, RESELLERS)).toMatchObject({ enabled: false, agentId: null });
  });

  it('takes a short job as the instructions and no hand-off rules or items', async () => {
    const s = await setup({ several: true });
    const job = "Answer resellers' questions from our price list";
    const { answer } = await proposed(
      s,
      { instructions: job, handoffRules: undefined, items: undefined },
      job,
    );
    expect(cardOf(answer)).toMatchObject({ instructions: job, handoffRules: null, items: [] });
  });

  it("accepts the admin's text with other spacing, and a text from an earlier message", async () => {
    const s = await setup({ several: true });
    let result: Record<string, unknown> = {};
    s.setScript(async (tools) => {
      result = await propose(tools, {
        instructions: INSTRUCTIONS.replace(/\n/g, '\n\n'),
        handoffRules: undefined,
        items: undefined,
      });
      return card(result.groupAgentProposalId);
    });
    // The job came two turns ago; the question is only the tapped group.
    const answer = await ask(s.t, s.adminCookie, 'Resellers KL', [
      { role: 'user', text: `New group agent. ${INSTRUCTIONS}` },
      { role: 'assistant', text: 'Which group?' },
    ]);
    expect(cardOf(answer)?.instructions).toBe(INSTRUCTIONS.replace(/\n/g, '\n\n'));
  });

  it("refuses a text that is not in the admin's messages (instructions, rules, an item)", async () => {
    const s = await setup({ several: true });
    const invented = 'You are a friendly helper for resellers.';
    for (const over of [
      { instructions: invented },
      { handoffRules: 'Hand over everything.' },
      { items: [{ name: 'Price list', text: 'Latte beans 1 kg: RM 99' }] },
      // An assistant turn is not the admin's message.
      { instructions: 'Which group?' },
    ]) {
      const error = await refused(s, over);
      expect(error, json(over)).toContain('text_not_from_admin');
    }
    expect(await refused(s, { instructions: '   ' })).toContain('ask what the agent should do');
  });

  it('refuses a chat id no look-up returned, a direct chat, and a missing group or number', async () => {
    const s = await setup({ several: true });
    let made: Record<string, unknown> = {};
    s.setScript(async (tools) => {
      // No list_chats in this answer.
      made = await exec(tools, 'propose_group_agent', FULL);
      return card('none');
    });
    await ask(s.t, s.adminCookie);
    expect(String(made.error)).toContain('look the group up first');
    expect(await refused(s, { chatJid: CUSTOMER })).toContain('not_a_group');
    expect(await refused(s, { chatJid: undefined })).toContain('Give chatJid');
    // Two numbers with groups: the model must say which.
    expect(await refused(s, { inboxId: undefined })).toContain(
      'Give inboxId, the WhatsApp number the group is on',
    );
    expect(await refused(s, { inboxId: 9 })).toContain('No WhatsApp number 9');
    expect(listAgents(s.t.ctx.db)).toHaveLength(1);
  });

  it('refuses a group on another number (chat_not_in_inbox) and a hidden group', async () => {
    const s = await setup({ several: true });
    const error = await refused(s, { chatJid: s.wedding });
    expect(error).toContain('chat_not_in_inbox');
    expect(error).toContain('"Wedding orders 2027" is on "Catering", not on "Kopi Apong"');
    // The same group on its own number is fine.
    const { answer } = await proposed(s, { inboxId: 2, chatJid: s.wedding });
    expect(cardOf(answer)).toMatchObject({
      inboxName: 'Catering',
      groupName: 'Wedding orders 2027',
    });
    s.t.ctx.db.prepare('UPDATE chats SET hidden_at = ? WHERE jid = ?').run(Date.now(), RESELLERS);
    let hidden: Record<string, unknown> = {};
    s.setScript(async (tools) => {
      await exec(tools, 'list_chats', {});
      hidden = await exec(tools, 'propose_group_agent', FULL);
      return card('none');
    });
    await ask(s.t, s.adminCookie);
    // The list no longer returns it, so its id is not one of this answer.
    expect(String(hidden.error)).toContain('look the group up first');
  });

  it('refuses a group that already has an AI agent (group_has_agent)', async () => {
    const s = await setup({ several: true });
    setAgentGroups(s.t.ctx, s.aina, true, s.actor);
    setAgentGroupChats(s.t.ctx, s.aina, { jids: [KOPI_LOVERS], enabled: true }, s.actor);
    const error = await refused(s, { chatJid: KOPI_LOVERS });
    expect(error).toContain('group_has_agent');
    expect(error).toContain('"Kopi Lovers Club" already has the AI agent "Aina"');
  });

  it('refuses a generic name and the name of another agent', async () => {
    const s = await setup({ several: true });
    for (const name of ['Assistant', 'AI agent', 'New helper 2'])
      expect(await refused(s, { name }), name).toContain('name_generic');
    expect(await refused(s, { name: ' aina ' })).toContain('name_taken');
    expect(await refused(s, { name: undefined })).toContain('name:');
  });

  it('refuses texts above the limits of the agent page', async () => {
    const s = await setup({ several: true });
    const long = 'a'.repeat(8001);
    expect(await refused(s, { instructions: long }, `Instructions: ${long}`)).toContain(
      'The instructions can be at most 8,000 characters',
    );
    const rules = 'b'.repeat(4001);
    expect(
      await refused(s, { handoffRules: rules }, `${INSTRUCTIONS}\nHand-off rules: ${rules}`),
    ).toContain('The hand-off rules can be at most 4,000 characters');
    expect(
      await refused(s, {
        items: [
          { name: 'Price list', text: PRICES },
          { name: 'Empty', text: '   ' },
        ],
      }),
    ).toContain('items[1]: text: Add some text');
  });

  it('refuses a number without groups, and says so when no number has groups', async () => {
    const s = await setup({ several: true });
    const noGroups = { ...LINKED_PHONE_CAPABILITIES, groups: false };
    Object.defineProperty(s.t.ctx.inboxes.connections.adapter(2), 'capabilities', {
      value: noGroups,
      configurable: true,
    });
    const error = await refused(s, { inboxId: 2, chatJid: s.wedding });
    expect(error).toContain('no_groups: "Catering" has no WhatsApp groups');
    // One number with groups is left: it needs no inboxId.
    const { answer } = await proposed(s, { inboxId: undefined });
    expect(cardOf(answer)?.inboxName).toBe('Kopi Apong');
    expect(s.calls.at(-1)!.instructions).toContain(
      'WhatsApp numbers with groups (inboxId and name): 1 "Kopi Apong".',
    );
    Object.defineProperty(s.t.ctx.inboxes.connections.adapter(1), 'capabilities', {
      value: noGroups,
      configurable: true,
    });
    expect(await refused(s, {})).toContain('no_group_number');
    expect(s.calls.at(-1)!.instructions).toContain('No WhatsApp number here has groups');
  });

  it('refuses at the agent limit and points to the agent page (Lite keeps its own sentence)', async () => {
    const lite = await setup();
    const error = await refused(lite, {});
    expect(error).toContain('agent_limit');
    expect(error).toContain("EzyChat Lite has one AI agent, so I can't add a new one.");
    expect(error).toContain('Groups → Add groups');
    expect(error).not.toContain('offer an existing agent');

    const s = await setup({ several: true });
    for (const name of ['Second', 'Third'])
      s.ai.createAgent(
        { displayName: name, enabled: false, preset: 'custom', instructions: 'x', inboxId: 2 },
        s.actor,
      );
    expect(await refused(s, {})).toContain(
      "This EzyChat allows 3 AI agents and all are in use, so I can't add a new one.",
    );
  });

  it('changes an earlier card with fromProposalId: the texts stay, the older card is discarded', async () => {
    const s = await setup({ several: true });
    const first = await proposed(s);
    let result: Record<string, unknown> = {};
    s.setScript(async (tools) => {
      // No look-up and no texts: the question is only "Call it Kopi desk".
      result = await exec(tools, 'propose_group_agent', {
        fromProposalId: first.id,
        name: 'Kopi desk',
        listen: false,
      });
      return card(result.groupAgentProposalId);
    });
    const answer = await ask(s.t, s.adminCookie, 'Call it Kopi desk, and answer only when tagged');
    const next = cardOf(answer)!;
    expect(next).toMatchObject({
      name: 'Kopi desk',
      listen: false,
      instructions: INSTRUCTIONS,
      handoffRules: RULES,
      groupName: 'Resellers KL',
      status: 'proposed',
    });
    expect(next.id).not.toBe(first.id);
    // The card before it is discarded on the server too; Show again brings it back.
    s.setScript(async () => card(first.id));
    expect(cardOf(await ask(s.t, s.adminCookie, 'Show the first card'))?.status).toBe('discarded');
    expect((await act(s.t, s.adminCookie, first.id, 'undo')).json().status).toBe('proposed');

    // A new text still has to be the admin's own.
    s.setScript(async (tools) => {
      result = await exec(tools, 'propose_group_agent', {
        fromProposalId: next.id,
        instructions: 'Be extra friendly.',
      });
      return card('none');
    });
    await ask(s.t, s.adminCookie, 'Make it friendlier');
    expect(String(result.error)).toContain('text_not_from_admin');

    s.setScript(async (tools) => {
      result = await exec(tools, 'propose_group_agent', { fromProposalId: 'gone', name: 'X desk' });
      return card('none');
    });
    await ask(s.t, s.adminCookie, 'Call it X desk');
    expect(String(result.error)).toContain('Unknown fromProposalId');

    expect((await act(s.t, s.adminCookie, next.id, 'apply')).statusCode).toBe(200);
    s.setScript(async (tools) => {
      result = await exec(tools, 'propose_group_agent', {
        fromProposalId: next.id,
        name: 'Y desk',
      });
      return card('none');
    });
    await ask(s.t, s.adminCookie, 'Call it Y desk');
    expect(String(result.error)).toContain('already created');
  });
});

describe('Ask Ezy group agent: Apply', () => {
  it('creates the agent off with direct chats off, its texts, its items and the group', async () => {
    const s = await setup({ several: true });
    const { id } = await proposed(s);
    const res = await act(s.t, s.adminCookie, id, 'apply');
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ status: 'applied', agentOn: false });
    const agent = agentById(s.t.ctx.db, body.agentId)!;
    expect(agent).toMatchObject({
      enabled: false,
      preset: 'custom',
      inboxId: 1,
      answerDirect: false,
      answerGroups: true,
      instructions: INSTRUCTIONS,
      handoffRules: RULES,
    });
    expect(s.t.ctx.services.auth!.getUser(agent.userId)?.displayName).toBe('Reseller helper');
    expect(documents(s, agent.id)).toEqual([{ name: 'Price list', text: PRICES, internal: 0 }]);
    expect(groupChatRow(s.t.ctx.db, RESELLERS)).toEqual({
      enabled: true,
      agentId: agent.id,
      listen: true,
    });
    // The other group and the other agent are untouched.
    expect(groupChatRow(s.t.ctx.db, KOPI_LOVERS).enabled).toBe(false);
    expect(agentById(s.t.ctx.db, s.aina)).toMatchObject({ answerDirect: true });

    // The app's own audit rows, with the admin as actor.
    const audit = s.t.ctx.db
      .prepare('SELECT action, user_id AS userId, meta FROM audit_log')
      .all() as Array<{ action: string; userId: number; meta: string }>;
    const actions = audit.map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'ai.agent_create',
        'ai.document_add',
        'ai.groups_switch',
        'ai.group_switch',
      ]),
    );
    expect(audit.filter((a) => a.action.startsWith('ai.')).every((a) => a.userId === s.admin.id));
    const auditText = audit.map((a) => a.meta).join('\n');
    expect(auditText).not.toContain('Never promise a delivery date');
    expect(auditText).not.toContain('RM 62');

    // A second Apply answers the same agent and creates nothing.
    expect((await act(s.t, s.adminCookie, id, 'apply')).json()).toMatchObject({
      status: 'applied',
      agentId: agent.id,
    });
    expect(listAgents(s.t.ctx.db)).toHaveLength(2);
    // The card of a later answer shows it applied, with the agent.
    s.setScript(async () => card(id));
    expect(cardOf(await ask(s.t, s.adminCookie, 'Show it'))).toMatchObject({
      status: 'applied',
      agentId: agent.id,
    });
  });

  it('gives the group "Reads every message" off when the card says so', async () => {
    const s = await setup({ several: true });
    const { id } = await proposed(s, { listen: false });
    const body = (await act(s.t, s.adminCookie, id, 'apply')).json();
    expect(groupChatRow(s.t.ctx.db, RESELLERS)).toEqual({
      enabled: true,
      agentId: body.agentId,
      listen: false,
    });
  });

  it('logs ids, counts and codes only: never the name, the texts, the group or the question', async () => {
    const s = await setup({ several: true });
    const { id } = await proposed(s);
    const applied = (await act(s.t, s.adminCookie, id, 'apply')).json();
    await act(s.t, s.adminCookie, id, 'undo');
    const characters = [...INSTRUCTIONS].length + [...RULES].length + [...PRICES].length;
    expect(setupLogs(s)).toEqual([
      expect.objectContaining({ kind: 'group_agent', action: 'propose', ok: true, agentId: null }),
      expect.objectContaining({
        kind: 'group_agent',
        action: 'apply',
        ok: true,
        proposalId: id,
        agentId: applied.agentId,
        inboxId: 1,
        items: 1,
        characters,
      }),
      expect.objectContaining({ kind: 'group_agent', action: 'undo', ok: true }),
    ]);
    const logs = s.logLines.join('\n');
    for (const secret of [
      'Reseller helper',
      'Resellers KL',
      'Never promise a delivery date',
      'Hand over refunds',
      'RM 62',
      'Price list',
      RESELLERS,
      'Set up an AI agent for',
    ])
      expect(logs, secret).not.toContain(secret);
  });

  it('is refused when the group got another agent meanwhile, and nothing is created', async () => {
    const s = await setup({ several: true });
    const { id } = await proposed(s);
    setAgentGroups(s.t.ctx, s.aina, true, s.actor);
    setAgentGroupChats(s.t.ctx, s.aina, { jids: [RESELLERS], enabled: true }, s.actor);
    const users = aiUsers(s);
    const res = await act(s.t, s.adminCookie, id, 'apply');
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('group_has_agent');
    // All or nothing: no agent, no AI user, no text, and the group stays with Aina.
    expect(listAgents(s.t.ctx.db)).toHaveLength(1);
    expect(aiUsers(s)).toBe(users);
    expect(
      (s.t.ctx.db.prepare('SELECT count(*) AS n FROM ai_documents').get() as { n: number }).n,
    ).toBe(0);
    expect(groupChatRow(s.t.ctx.db, RESELLERS).agentId).toBe(s.aina);
    expect(setupLogs(s).at(-1)).toMatchObject({
      action: 'apply',
      ok: false,
      code: 'group_has_agent',
      agentId: null,
    });
    // The card stays a proposal: once the group is free again, Apply works.
    setAgentGroupChats(s.t.ctx, s.aina, { jids: [RESELLERS], enabled: false }, s.actor);
    expect((await act(s.t, s.adminCookie, id, 'apply')).statusCode).toBe(200);
  });

  it('takes everything back when a later step fails, also in Lite where an agent cannot be deleted', async () => {
    const s = await setup({ noAgent: true });
    const { id, answer } = await proposed(s);
    expect(cardOf(answer)).toMatchObject({ removable: false, inboxName: 'Kopi Apong' });
    const addText = vi.spyOn(s.ai, 'addText').mockImplementationOnce(() => {
      throw new HttpError(409, 'context_limit', 'Too much text');
    });
    const failed = await act(s.t, s.adminCookie, id, 'apply');
    expect(failed.statusCode).toBe(409);
    expect(failed.json().error.code).toBe('context_limit');
    expect(listAgents(s.t.ctx.db)).toHaveLength(0);
    expect(aiUsers(s)).toBe(0);
    expect(groupChatRow(s.t.ctx.db, RESELLERS).enabled).toBe(false);
    addText.mockRestore();
    // The same card applies once the cause is gone.
    const applied = await act(s.t, s.adminCookie, id, 'apply');
    expect(applied.statusCode, applied.body).toBe(200);
    expect(listAgents(s.t.ctx.db)).toHaveLength(1);
  });

  it('is refused at the agent limit reached meanwhile, for a group that left, and once expired', async () => {
    const s = await setup({ several: true });
    const { id } = await proposed(s);
    for (const name of ['Second', 'Third'])
      s.ai.createAgent(
        { displayName: name, enabled: false, preset: 'custom', instructions: 'x', inboxId: 2 },
        s.actor,
      );
    const full = await act(s.t, s.adminCookie, id, 'apply');
    expect(full.statusCode).toBe(409);
    expect(full.json().error.code).toBe('agent_limit');
    expect(listAgents(s.t.ctx.db)).toHaveLength(3);

    const other = await setup({ several: true });
    const { id: hiddenId } = await proposed(other);
    other.t.ctx.db
      .prepare('UPDATE chats SET hidden_at = ? WHERE jid = ?')
      .run(Date.now(), RESELLERS);
    const hidden = await act(other.t, other.adminCookie, hiddenId, 'apply');
    expect(hidden.statusCode).toBe(409);
    expect(hidden.json().error.code).toBe('chat_not_in_inbox');
    expect(listAgents(other.t.ctx.db)).toHaveLength(1);

    // The store with a clock: after 30 minutes the proposal is gone (404 change_not_found).
    let now = 1_000_000;
    const store = createSetupStore(other.t.ctx, () => now);
    other.t.ctx.db.prepare('UPDATE chats SET hidden_at = NULL WHERE jid = ?').run(RESELLERS);
    const held = store.proposeGroupAgent(other.admin, FULL, new Set([RESELLERS]), [QUESTION]);
    expect(store.get(held.id, other.admin)?.kind).toBe('group_agent');
    // Another admin never sees it.
    expect(store.get(held.id, other.member)).toBeNull();
    now += CHANGE_TTL_MS + 1;
    expect(() => store.apply(held.id, other.admin, null)).toThrowError(
      expect.objectContaining({ code: 'change_not_found' }),
    );
    expect(() => store.proposeGroupAgent(other.member, FULL, new Set(), [])).toThrow(ProposeError);
  });

  it('never applies a discarded card: no second agent from a card a screen still shows', async () => {
    const s = await setup({ several: true });
    const { id } = await proposed(s);
    expect((await act(s.t, s.adminCookie, id, 'discard')).json().status).toBe('discarded');
    const agents = listAgents(s.t.ctx.db).length;
    const res = await act(s.t, s.adminCookie, id, 'apply');
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('change_not_found');
    expect(listAgents(s.t.ctx.db)).toHaveLength(agents);
  });

  it('can be discarded and shown again; an applied card cannot be discarded', async () => {
    const s = await setup({ several: true });
    const { id } = await proposed(s);
    expect((await act(s.t, s.adminCookie, id, 'discard')).json().status).toBe('discarded');
    expect((await act(s.t, s.adminCookie, id, 'undo')).json().status).toBe('proposed');
    expect((await act(s.t, s.adminCookie, id, 'apply')).statusCode).toBe(200);
    const res = await act(s.t, s.adminCookie, id, 'discard');
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('change_applied');
  });
});

describe('Ask Ezy group agent: Undo', () => {
  it('removes the agent, its texts and its group link, and the card is a proposal again', async () => {
    const s = await setup({ several: true });
    const { id } = await proposed(s);
    const { agentId } = (await act(s.t, s.adminCookie, id, 'apply')).json();
    const res = await act(s.t, s.adminCookie, id, 'undo');
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ status: 'proposed', related: [] });
    expect(agentById(s.t.ctx.db, agentId)).toBeNull();
    expect(documents(s, agentId)).toEqual([]);
    expect(groupChatRow(s.t.ctx.db, RESELLERS)).toMatchObject({ enabled: false, agentId: null });
    const actions = (
      s.t.ctx.db.prepare('SELECT action FROM audit_log').all() as Array<{ action: string }>
    ).map((a) => a.action);
    expect(actions).toContain('ai.agent_delete');
    // It can be applied again.
    const again = (await act(s.t, s.adminCookie, id, 'apply')).json();
    expect(again.status).toBe('applied');
    expect(again.agentId).not.toBe(agentId);
    expect(groupChatRow(s.t.ctx.db, RESELLERS).agentId).toBe(again.agentId);
  });

  it('is refused once the agent is on (agent_in_use)', async () => {
    const s = await setup({ several: true });
    const { id } = await proposed(s);
    const { agentId } = (await act(s.t, s.adminCookie, id, 'apply')).json();
    const agent = agentById(s.t.ctx.db, agentId)!;
    s.t.ctx.db.prepare('UPDATE users SET disabled_at = NULL WHERE id = ?').run(agent.userId);
    const res = await act(s.t, s.adminCookie, id, 'undo');
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('agent_in_use');
    expect(agentById(s.t.ctx.db, agentId)).not.toBeNull();
    expect(setupLogs(s).at(-1)).toMatchObject({ action: 'undo', ok: false, code: 'agent_in_use' });
  });

  it('is refused once the admin changed the agent: a text, or "Reads every message"', async () => {
    const s = await setup({ several: true });
    const { id } = await proposed(s);
    const { agentId } = (await act(s.t, s.adminCookie, id, 'apply')).json();
    setAgentGroupChats(
      s.t.ctx,
      agentId,
      { jids: [RESELLERS], enabled: true, listen: false },
      s.actor,
    );
    const res = await act(s.t, s.adminCookie, id, 'undo');
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('setup_changed');
    expect(agentById(s.t.ctx.db, agentId)).not.toBeNull();

    const other = await setup({ several: true });
    const second = await proposed(other);
    const made = (await act(other.t, other.adminCookie, second.id, 'apply')).json();
    other.ai.addText(made.agentId, { name: 'Hours', text: 'Open 9 to 6.' }, other.actor);
    expect((await act(other.t, other.adminCookie, second.id, 'undo')).json().error.code).toBe(
      'setup_changed',
    );
  });

  it('in Lite the agent stays, switched off (agent_kept)', async () => {
    const s = await setup({ noAgent: true });
    const { id } = await proposed(s);
    const { agentId } = (await act(s.t, s.adminCookie, id, 'apply')).json();
    const res = await act(s.t, s.adminCookie, id, 'undo');
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('agent_kept');
    expect(agentById(s.t.ctx.db, agentId)).toMatchObject({ enabled: false, answerGroups: true });
    expect(groupChatRow(s.t.ctx.db, RESELLERS).agentId).toBe(agentId);
  });
});

describe('Ask Ezy question length', () => {
  it('takes the long earlier question of an admin whole, and keeps 4,000 for answers and other users', async () => {
    const s = await setup();
    const long = 'x'.repeat(12_000);
    // "Which number?" came between the long message and the card: the texts must still be there.
    expect(
      (await post(s.t, s.adminCookie, 'Anchor MY', [{ role: 'user', text: long }])).statusCode,
    ).toBe(200);
    const calls = s.calls.length;
    const answer = await post(s.t, s.adminCookie, 'ok', [
      { role: 'assistant', text: 'y'.repeat(4001) },
    ]);
    expect(answer.statusCode).toBe(400);
    const member = await post(s.t, s.memberCookie, 'ok', [
      { role: 'user', text: 'x'.repeat(4001) },
    ]);
    expect(member.statusCode).toBe(400);
    expect(member.json().error.message).toContain('at most 4,000 characters a turn');
    expect(s.calls).toHaveLength(calls);
  });

  it('lets an admin ask up to 12,000 characters and everyone else up to 2,000', async () => {
    const s = await setup();
    expect((await post(s.t, s.adminCookie, 'x'.repeat(12_000))).statusCode).toBe(200);
    const tooLong = await post(s.t, s.adminCookie, 'x'.repeat(12_001));
    expect(tooLong.statusCode).toBe(400);
    expect((await post(s.t, s.memberCookie, 'x'.repeat(2000))).statusCode).toBe(200);
    const calls = s.calls.length;
    const member = await post(s.t, s.memberCookie, 'x'.repeat(2001));
    expect(member.statusCode).toBe(400);
    expect(member.json().error.message).toContain('at most 2,000 characters');
    // Refused before any model call.
    expect(s.calls).toHaveLength(calls);
  });
});
