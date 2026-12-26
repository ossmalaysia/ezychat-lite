// WhatsApp polls in the inbox (docs/polls.md): the send route, the votes people cast and change, the socket
// payload, Delete chat, the dev route, and create_poll / get_poll_results over the real /mcp. Fake WhatsApp only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeWaAdapter } from '@ezychat/wa';
import type { Message, MessagePollPayload } from '@ezychat/shared';
import { getAliases } from '../src/chats/aliases.js';
import { getMessages } from '../src/wa-bridge/index.js';
import { authHeaders, createUserAndLogin } from './auth-helpers.js';
import { makeTestApp, type TestApp } from './helpers.js';
import { data, mcpClient, rpc, sendTokens, waitFor } from './mcp-helpers.js';

const enc = encodeURIComponent;
const DM = '60177777777@s.whatsapp.net';
const GROUP = '120363000000001@g.us';
const ALI = '60111111111@s.whatsapp.net';
const SITI = '60122222222@s.whatsapp.net';
const ASK = { question: 'Are you working on Saturday?', options: ['Yes', 'No', 'Half day'] };

let t: TestApp;
let cookie: string;
let events: MessagePollPayload[];

async function open(wa?: FakeWaAdapter) {
  t = await makeTestApp(wa ? { wa, listen: true } : { listen: true });
  cookie = (await createUserAndLogin(t, { role: 'admin' })).cookie;
  events = [];
  t.ctx.bus.on('message:poll', (p) => events.push(p));
  t.wa.simulateIncoming({
    chatJid: GROUP,
    senderJid: ALI,
    senderName: 'Ali',
    body: 'Morning all',
  });
  t.wa.simulateIncoming({ chatJid: DM, senderName: 'Mei', body: 'Hi' });
  await waitFor(
    () => (t.ctx.db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n === 2,
  );
}
beforeEach(() => open());
afterEach(() => t.close());

const inject = (method: 'GET' | 'POST', url: string, payload?: object) =>
  t.app.inject({ method, url, headers: authHeaders(cookie), ...(payload ? { payload } : {}) });
const send = (jid: string, body: object) => inject('POST', `/api/chats/${enc(jid)}/polls`, body);
const pollsOf = (jid: string) => getMessages(t.ctx).listPolls(jid, { limit: 20 });
/** Sends a poll and waits until (fake) WhatsApp took it, so it has its WhatsApp id. */
async function sentPoll(jid: string, over: object = {}, clientId = 'poll-1'): Promise<Message> {
  const res = await send(jid, { ...ASK, multiple: false, clientId, ...over });
  expect(res.statusCode, res.body).toBe(201);
  await waitFor(() => pollsOf(jid)[0]?.status === 'sent');
  return pollsOf(jid)[0]!;
}
const vote = (poll: Message, who: { jid: string; name: string }, options: string[], at?: number) =>
  t.wa.simulatePollVote({
    chatJid: poll.chatJid,
    targetId: poll.id,
    options,
    senderJid: who.jid,
    senderName: who.name,
    ...(at ? { timestamp: at } : {}),
  });
const ali = { jid: ALI, name: 'Ali' };
const siti = { jid: SITI, name: 'Siti' };
const tally = (poll: Message) =>
  poll.poll!.options.map((o) => [o.name, o.voters.map((v) => v.name)]);

describe('sending a poll', () => {
  it('sends the question and the answers to WhatsApp once, also on a retry', async () => {
    const poll = await sentPoll(GROUP);
    expect(poll).toMatchObject({ type: 'poll', body: ASK.question, fromMe: true });
    expect(poll.poll).toEqual({
      multiple: false,
      voters: 0,
      options: ASK.options.map((name) => ({ name, voters: [] })),
    });
    const again = await send(GROUP, { ...ASK, multiple: false, clientId: 'poll-1' });
    expect(again.json().id).toBe(poll.id);
    expect(t.wa.polls).toHaveLength(1);
    expect(t.wa.polls[0]).toMatchObject({ chatJid: GROUP, poll: { options: ASK.options } });
  });

  it('refuses a poll with one answer, with the same answer twice and in an unknown chat', async () => {
    const bad = (options: string[]) => send(GROUP, { question: 'Q?', options, clientId: 'x-1' });
    expect((await bad(['Yes'])).statusCode).toBe(400);
    expect((await bad(['Yes', 'Yes'])).statusCode).toBe(400);
    const unknown = await send('60199999999@s.whatsapp.net', { ...ASK, clientId: 'x-2' });
    expect(unknown.statusCode).toBe(404);
    expect(t.wa.polls).toEqual([]);
  });

  it('refuses a number without polls (WhatsApp Business API)', async () => {
    await t.close();
    await open(
      new FakeWaAdapter({
        capabilities: {
          qrLink: false,
          history: false,
          groups: true,
          templates: true,
          needsPublicUrl: true,
          replyWindowHours: 24,
        },
      }),
    );
    const res = await send(DM, { ...ASK, clientId: 'x-3' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('polls_unsupported');
  });
});

describe('votes', () => {
  it('counts each person once, follows a changed vote and one taken back', async () => {
    const poll = await sentPoll(GROUP);
    const t0 = Date.now();
    vote(poll, ali, ['Yes'], t0 + 1);
    vote(poll, siti, ['Yes'], t0 + 2);
    await waitFor(() => events.length === 2);
    expect(events[1]).toMatchObject({ chatJid: GROUP, messageId: poll.id, poll: { voters: 2 } });
    expect(tally(pollsOf(GROUP)[0]!)).toEqual([
      ['Yes', ['Ali', 'Siti']],
      ['No', []],
      ['Half day', []],
    ]);
    vote(poll, ali, ['No'], t0 + 3);
    vote(poll, siti, [], t0 + 4);
    await waitFor(() => events.length === 4);
    // An older vote that arrives late never undoes the newer one.
    vote(poll, ali, ['Half day'], t0 + 1);
    await new Promise((r) => setTimeout(r, 30));
    expect(events).toHaveLength(4);
    expect(tally(pollsOf(GROUP)[0]!)).toEqual([
      ['Yes', []],
      ['No', ['Ali']],
      ['Half day', []],
    ]);
  });

  it('the same answer again moves its time on: a late vote from in between never wins', async () => {
    const poll = await sentPoll(GROUP);
    const t0 = Date.now();
    vote(poll, ali, ['Yes'], t0 + 1);
    vote(poll, ali, ['Yes'], t0 + 3);
    vote(poll, ali, ['No'], t0 + 2);
    vote(poll, siti, ['No'], t0 + 4);
    await waitFor(() => tally(pollsOf(GROUP)[0]!)[1]![1]!.length > 0);
    expect(tally(pollsOf(GROUP)[0]!).slice(0, 2)).toEqual([
      ['Yes', ['Ali']],
      ['No', ['Siti']],
    ]);
    // The repeated answer changed nothing on screen, so no event for it.
    expect(events).toHaveLength(2);
  });

  it('counts a person once when their number turns out to be the WhatsApp ID that voted later', async () => {
    const poll = await sentPoll(GROUP);
    const lid = '900111@lid';
    const t0 = Date.now();
    vote(poll, ali, ['Yes'], t0 + 1);
    vote(poll, { jid: lid, name: 'Ali' }, ['No'], t0 + 2);
    await waitFor(() => pollsOf(GROUP)[0]!.poll!.voters === 2);
    getAliases(t.ctx).learn({ jid: lid, alias: ALI }, 'message');
    expect(pollsOf(GROUP)[0]!.poll!.voters).toBe(1);
    expect(tally(pollsOf(GROUP)[0]!).slice(0, 2)).toEqual([
      ['Yes', []],
      ['No', ['Ali']],
    ]);
    // Taken back under the new ID: the old answer does not come back.
    vote(poll, { jid: lid, name: 'Ali' }, [], t0 + 3);
    await waitFor(() => pollsOf(GROUP)[0]!.poll!.voters === 0);
  });

  it('sends a poll WhatsApp refused again, under the same id', async () => {
    const poll = await sentPoll(GROUP);
    await waitFor(() => pollsOf(GROUP)[0]!.status === 'delivered');
    t.ctx.db.prepare("UPDATE messages SET status = 'failed' WHERE id = ?").run(poll.id);
    const res = await inject('POST', `/api/messages/${enc(poll.id)}/retry`);
    expect(res.statusCode, res.body).toBe(200);
    await waitFor(() => t.wa.polls.length === 2);
    expect(t.wa.polls[1]).toMatchObject({ poll: { question: ASK.question, options: ASK.options } });
    await waitFor(() => pollsOf(GROUP)[0]!.status !== 'pending');
    expect(pollsOf(GROUP).map((m) => m.id)).toEqual([poll.id]);
    // Without its answers there is nothing to send.
    t.ctx.db.prepare("UPDATE messages SET status = 'failed' WHERE id = ?").run(poll.id);
    t.ctx.db.prepare('DELETE FROM message_polls').run();
    expect((await inject('POST', `/api/messages/${enc(poll.id)}/retry`)).statusCode).toBe(409);
  });

  it('WhatsApp Safety reads the answers of a customer’s poll as well as its question', async () => {
    const inspect = vi.spyOn(t.ctx.services.safety!, 'inspect');
    t.wa.simulateIncoming({
      chatJid: DM,
      senderName: 'Mei',
      type: 'poll',
      body: 'Which one?',
      poll: {
        options: [
          { name: 'https://bank.example/verify', hash: 'a'.repeat(64) },
          { name: 'No', hash: 'b'.repeat(64) },
        ],
        selectable: 1,
      },
    });
    await waitFor(() => inspect.mock.calls.length === 1);
    expect(inspect.mock.calls[0]![0].text).toBe('Which one?\nhttps://bank.example/verify\nNo');
  });

  it('keeps the chat as it was: a vote is no message, no unread and no notification', async () => {
    const poll = await sentPoll(GROUP);
    const before = t.ctx.db.prepare('SELECT * FROM chats WHERE jid = ?').get(GROUP);
    let notified = 0;
    t.ctx.bus.on('inbound:notify', () => notified++);
    vote(poll, ali, ['Yes']);
    await waitFor(() => events.length === 1);
    expect(t.ctx.db.prepare('SELECT * FROM chats WHERE jid = ?').get(GROUP)).toEqual(before);
    expect(notified).toBe(0);
  });

  it('goes with the chat on Delete chat', async () => {
    const poll = await sentPoll(GROUP);
    vote(poll, ali, ['Yes']);
    await waitFor(() => events.length === 1);
    const res = await t.app.inject({
      method: 'DELETE',
      url: `/api/chats/${enc(GROUP)}`,
      headers: authHeaders(cookie),
    });
    expect(res.statusCode, res.body).toBe(204);
    for (const table of ['message_polls', 'message_poll_votes'])
      expect(t.ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
  });

  it('dev route: a pretend vote, only for a stored poll', async () => {
    const poll = await sentPoll(GROUP);
    const dev = (body: object) => inject('POST', '/api/dev/fake-poll-vote', body);
    expect((await dev({ messageId: 'nope', options: ['Yes'] })).statusCode).toBe(404);
    expect((await dev({ messageId: poll.id, options: ['Yes'] })).statusCode).toBe(400);
    const res = await dev({
      messageId: poll.id,
      options: ['Yes'],
      senderJid: ALI,
      senderName: 'Ali',
    });
    expect(res.statusCode, res.body).toBe(200);
    await waitFor(() => events.length === 1);
    expect(tally(pollsOf(GROUP)[0]!)[0]).toEqual(['Yes', ['Ali']]);
  });
});

describe('over MCP', () => {
  it('creates a poll only with Can send, once per requestId, and reads who chose what', async () => {
    const { readOnly, sender } = sendTokens(t);
    const mcp = mcpClient(() => t);
    const names = async (token: string) =>
      (
        (await mcp.post(rpc('tools/list'), token)).json().result.tools as Array<{ name: string }>
      ).map((x) => x.name);
    expect(await names(readOnly)).toContain('get_poll_results');
    expect(await names(readOnly)).not.toContain('create_poll');
    const args = { jid: GROUP, ...ASK, requestId: 'request-0001' };
    expect((await mcp.call('create_poll', args, readOnly)).isError).toBe(true);

    const first = await mcp.call('create_poll', args, sender);
    expect(first.isError, first.content[0]!.text).toBeUndefined();
    await waitFor(() => pollsOf(GROUP)[0]?.status === 'sent');
    expect(data(await mcp.call('create_poll', args, sender))).toMatchObject({ duplicate: true });
    expect(t.wa.polls).toHaveLength(1);
    const other = await mcp.call('create_poll', { ...args, options: ['A', 'B'] }, sender);
    expect(other.isError).toBe(true);
    expect(other.content[0]!.text).toContain('requestId was already used');
    const row = t.ctx.db
      .prepare("SELECT meta FROM audit_log WHERE action = 'mcp.send'")
      .all() as Array<{ meta: string }>;
    expect(row).toHaveLength(1);
    expect(row[0]!.meta).not.toContain('Saturday');

    const poll = pollsOf(GROUP)[0]!;
    vote(poll, ali, ['Yes']);
    await waitFor(() => events.length === 1);
    const read = data(await mcp.call('get_poll_results', { jid: GROUP }, readOnly));
    expect(read.polls).toEqual([
      expect.objectContaining({
        messageId: poll.id,
        from: 'team',
        question: ASK.question,
        multiple: false,
        voters: 1,
        options: [
          { answer: 'Yes', votes: 1, voters: ['Ali'] },
          { answer: 'No', votes: 0, voters: [] },
          { answer: 'Half day', votes: 0, voters: [] },
        ],
      }),
    ]);
    const messages = data(await mcp.call('get_messages', { jid: GROUP }, readOnly)).messages;
    expect(messages.find((m: { id: string }) => m.id === poll.id).poll.options[0].votes).toBe(1);
    const missing = await mcp.call('get_poll_results', { jid: GROUP, messageId: 'nope' }, readOnly);
    expect(missing.isError).toBe(true);
    expect(
      (await mcp.call('get_poll_results', { jid: '60190000000@s.whatsapp.net' }, readOnly)).isError,
    ).toBe(true);
  });
});
