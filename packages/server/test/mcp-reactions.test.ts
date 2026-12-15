// Reactions over MCP through the real /mcp route: get_messages shows who reacted with what, and
// react_to_message (scope inbox:send) reacts like the inbox's react button. Fake WhatsApp only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEND_LIMITS } from '../src/mcp/send.js';
import { makeTestApp, type TestApp } from './helpers.js';
import { data, mcpClient, rpc, waitFor, sendTokens, type ToolResult } from './mcp-helpers.js';

const DM = '60123456789@s.whatsapp.net';
const GROUP = '120363000000077@g.us';

let t: TestApp;
let readOnly: string;
let sender: string;
let senderId: number;
let asked: string;
let offered: string;
let groupMessage: string;

const mcp = mcpClient(() => t);
const { post, count } = mcp;
const call = (name: string, args: Record<string, unknown>, token = sender) =>
  mcp.call(name, args, token);
const text = (r: ToolResult) => r.content[0]!.text;
const messagesOf = async (jid: string) =>
  data(await call('get_messages', { jid }, readOnly)).messages as Array<{
    id: string;
    reactions?: Array<{ emoji: string; from: string; sender: string | null; at: string }>;
  }>;

beforeAll(async () => {
  t = await makeTestApp({ listen: true });
  ({ readOnly, sender, senderId } = sendTokens(t));
  asked = t.wa.simulateIncoming({
    chatJid: DM,
    body: 'How much for 2 boxes?',
    senderName: 'Aminah',
  }).id;
  offered = t.wa.simulateIncoming({ chatJid: DM, body: 'RM40 for 2 boxes', fromMe: true }).id;
  groupMessage = t.wa.simulateIncoming({
    chatJid: GROUP,
    senderJid: '60111111111@s.whatsapp.net',
    senderName: 'Farah',
    body: 'Can we order for Friday?',
  }).id;
  await waitFor(() => count('SELECT COUNT(*) AS n FROM messages') === 3);
});
afterAll(async () => {
  await t.close();
});

describe('get_messages shows reactions', () => {
  it('lists who reacted with what on each message, and nothing on messages without one', async () => {
    t.wa.simulateReaction({ chatJid: DM, targetId: offered, emoji: '👍', senderName: 'Aminah' });
    t.wa.simulateReaction({
      chatJid: GROUP,
      targetId: groupMessage,
      emoji: '❤️',
      senderJid: '60122222222@s.whatsapp.net',
      senderName: 'Kopi Ali',
    });
    await waitFor(() => count('SELECT COUNT(*) AS n FROM message_reactions') === 2);

    const dm = await messagesOf(DM);
    expect(dm.find((m) => m.id === asked)?.reactions).toBeUndefined();
    expect(dm.find((m) => m.id === offered)?.reactions).toEqual([
      { emoji: '👍', from: 'customer', sender: 'Aminah', at: expect.any(String) },
    ]);
    expect((await messagesOf(GROUP))[0]!.reactions).toEqual([
      { emoji: '❤️', from: 'customer', sender: 'Kopi Ali', at: expect.any(String) },
    ]);
  });

  it('tells the assistant what a reaction means', async () => {
    const tools = (await post(rpc('tools/list'), readOnly)).json().result.tools as Array<{
      name: string;
      description: string;
    }>;
    expect(tools.find((x) => x.name === 'get_messages')?.description).toContain(
      "a customer's reaction shows how they feel",
    );
  });
});

describe('react_to_message', () => {
  it('is listed only for a token that can send, as a change that reaches WhatsApp', async () => {
    const list = async (token: string) =>
      (await post(rpc('tools/list'), token)).json().result.tools as Array<{
        name: string;
        annotations: Record<string, boolean>;
      }>;
    expect((await list(readOnly)).map((x) => x.name)).not.toContain('react_to_message');
    expect(
      (await list(sender)).find((x) => x.name === 'react_to_message')?.annotations,
    ).toMatchObject({ readOnlyHint: false, openWorldHint: true });
    const refused = await call('react_to_message', { messageId: asked, emoji: '👍' }, readOnly);
    expect(refused.isError).toBe(true);
    expect(t.wa.reactions).toEqual([]);
  });

  it('reacts as the token owner, shows it to the team and audits ids and the emoji only', async () => {
    const r = await call('react_to_message', { messageId: asked, emoji: '🙏' });
    expect(r.isError).toBeUndefined();
    expect(data(r)).toMatchObject({
      messageId: asked,
      chatJid: DM,
      emoji: '🙏',
      reactions: [expect.objectContaining({ emoji: '🙏', fromMe: true })],
    });
    expect(t.wa.reactions.at(-1)).toMatchObject({ emoji: '🙏', target: { id: asked } });
    const mine = (await messagesOf(DM)).find((m) => m.id === asked)?.reactions;
    expect(mine).toEqual([{ emoji: '🙏', from: 'team', sender: 'Owner', at: expect.any(String) }]);
    const audit = t.ctx.db
      .prepare("SELECT meta FROM audit_log WHERE action = 'mcp.react' ORDER BY id DESC")
      .get() as { meta: string };
    expect(JSON.parse(audit.meta)).toEqual({
      tokenId: senderId,
      chatJid: DM,
      messageId: asked,
      emoji: '🙏',
    });
    expect(audit.meta).not.toContain('How much');
  });

  it('replaces the reaction with a new emoji and removes it with an empty one', async () => {
    await call('react_to_message', { messageId: asked, emoji: '❤️' });
    expect((await messagesOf(DM)).find((m) => m.id === asked)?.reactions).toEqual([
      expect.objectContaining({ emoji: '❤️', from: 'team' }),
    ]);
    const removed = await call('react_to_message', { messageId: asked, emoji: '' });
    expect(data(removed)).toMatchObject({ emoji: null, reactions: [] });
    expect((await messagesOf(DM)).find((m) => m.id === asked)?.reactions).toBeUndefined();
  });

  it('refuses an unknown message, text that is not one emoji, and while WhatsApp is offline', async () => {
    const unknown = await call('react_to_message', { messageId: 'NOPE123', emoji: '👍' });
    expect(unknown.isError).toBe(true);
    expect(text(unknown)).toContain('No message found for NOPE123');
    const words = await call('react_to_message', { messageId: asked, emoji: 'ok thanks' });
    expect(words.isError).toBe(true);

    const before = t.wa.reactions.length;
    t.wa.setConnected(false);
    try {
      const offline = await call('react_to_message', { messageId: asked, emoji: '👍' });
      expect(offline.isError).toBe(true);
      expect(text(offline)).toContain('WhatsApp is not connected');
    } finally {
      t.wa.setConnected(true);
    }
    expect(t.wa.reactions).toHaveLength(before);
  });

  it(`stops after ${SEND_LIMITS.reactionsPerMinute.max} reactions a minute per token`, async () => {
    const used = count("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'mcp.react'");
    // Every call that reached the limiter counts, refused ones included (offline above).
    const left = SEND_LIMITS.reactionsPerMinute.max - used - 1;
    for (let i = 0; i < left; i++)
      expect(
        (await call('react_to_message', { messageId: offered, emoji: i % 2 ? '👍' : '👌' }))
          .isError,
      ).toBeUndefined();
    const limited = await call('react_to_message', { messageId: offered, emoji: '🎉' });
    expect(limited.isError).toBe(true);
    expect(text(limited)).toContain('Too many reactions from this token in a minute');
  });
});
