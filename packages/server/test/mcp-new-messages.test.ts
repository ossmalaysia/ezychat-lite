// get_new_messages through the real /mcp route: cheap polling of one chat for messages after a time.
// Only real messages count (never reactions, edits, delivery status or chat changes), pages take the
// oldest messages after `since` and never split one timestamp, and a chat outside the token owner's
// access reads as not found, exactly like get_messages. Fake WhatsApp only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { User } from '@ezychat/shared';
import { setMcpEnabled, setMcpMembersEnabled } from '../src/mcp/settings.js';
import { getChats } from '../src/wa-bridge/index.js';
import { makeTestApp, type TestApp } from './helpers.js';
import { data, mcpClient, waitFor } from './mcp-helpers.js';

const C = '60123456789@s.whatsapp.net'; // inbox 1: the paging chat
const C2 = `${C}#2`; // the same customer on inbox 2
const E = '60177777777@s.whatsapp.net'; // inbox 1: deleted messages and Log out

// WhatsApp times have one-second steps, so several messages often share one timestamp (T3).
const BASE = Math.floor((Date.now() - 3_600_000) / 1000) * 1000;
const T1 = BASE + 1000;
const T2 = BASE + 2000;
const T3 = BASE + 3000;
const T4 = BASE + 4000;

type Row = {
  id: string;
  at: string;
  from: string;
  sender: string | null;
  text: string | null;
  quotedId: string | null;
  type: string;
};
type Page = { messages: Row[]; latestAt: number | null; hasMore: boolean };

let t: TestApp;
let admin: User;
let dan: User; // team member of inbox 1 only
let secret: string;
let danSecret: string;
const mcp = mcpClient(() => t);

const poll = async (args: Record<string, unknown>, token = secret): Promise<Page> =>
  data(await mcp.call('get_new_messages', args, token)) as Page;
const texts = (p: Page) => p.messages.map((m) => m.text);
const count = (sql: string, ...params: unknown[]) =>
  (t.ctx.db.prepare(sql).get(...params) as { n: number }).n;
const messagesIn = (jid: string) =>
  count('SELECT COUNT(*) AS n FROM messages WHERE chat_jid = ?', jid);

function user(username: string, role: 'admin' | 'agent'): User {
  return t.ctx.services.auth!.createUser({
    username,
    displayName: username,
    role,
    password: 'password123',
    mustChangePassword: false,
  });
}

beforeAll(async () => {
  t = await makeTestApp({ listen: true, maxInboxes: 3, inboxes: 2 });
  admin = user('owner', 'admin');
  dan = user('dan', 'agent');
  t.ctx.inboxes.repo.setMembers(1, [dan.id]);
  t.ctx.inboxes.repo.setMembers(2, []);
  setMcpEnabled(t.ctx, true);
  setMcpMembersEnabled(t.ctx, true);
  secret = t.ctx.services.apiTokens!.create(
    admin.id,
    { name: 'read', expiresInDays: 90 },
    'ip',
  ).secret;
  danSecret = t.ctx.services.apiTokens!.createForApp(
    dan.id,
    { clientId: 'ezc_app_newmsg', name: 'dan-app' },
    'ip',
    { canSend: false },
  ).secret;
  const one = t.inboxWa(1);
  one.simulateIncoming({ id: 'A', chatJid: C, body: 'a', senderName: 'Aminah', timestamp: T1 });
  one.simulateIncoming({ id: 'B', chatJid: C, body: 'b', fromMe: true, timestamp: T2 });
  one.simulateIncoming({ id: 'C', chatJid: C, body: 'c', senderName: 'Aminah', timestamp: T3 });
  one.simulateIncoming({
    id: 'D',
    chatJid: C,
    body: 'photo caption',
    senderName: 'Aminah',
    type: 'image',
    quotedId: 'B',
    media: { mime: 'image/jpeg', fileName: 'p.jpg', download: async () => Buffer.from('x') },
    timestamp: T3,
  });
  one.simulateIncoming({ id: 'E', chatJid: C, body: 'e', senderName: 'Aminah', timestamp: T4 });
  t.inboxWa(2).simulateIncoming({
    id: 'X',
    chatJid: C,
    body: 'on inbox two',
    senderName: 'Aminah',
    timestamp: T2,
  });
  await waitFor(() => messagesIn(C) === 5 && messagesIn(C2) === 1);
});
afterAll(async () => {
  await t.close();
});

describe('get_new_messages', () => {
  it('answers nothing new with the empty result', async () => {
    expect(await poll({ jid: C, since: T4 })).toEqual({
      messages: [],
      latestAt: null,
      hasMore: false,
    });
  });

  it('excludes a message exactly at `since` and includes one after it', async () => {
    expect(texts(await poll({ jid: C, since: T4 - 1 }))).toEqual(['e']);
    const after = await poll({ jid: C, since: T1 });
    expect(texts(after)).toEqual(['b', 'c', 'photo caption', 'e']);
    expect(after).toMatchObject({ latestAt: T4, hasMore: false });
    expect(texts(await poll({ jid: C, since: T1 - 1 }))[0]).toBe('a');
  });

  it('gives the compact fields only: a media message has its type and caption', async () => {
    const page = await poll({ jid: C, since: T3 - 1 });
    expect(page.messages.map((m) => Object.keys(m).sort())).toEqual(
      Array(3).fill(['at', 'from', 'id', 'quotedId', 'sender', 'text', 'type']),
    );
    expect(page.messages[1]).toEqual({
      id: 'D',
      at: new Date(T3).toISOString(),
      from: 'customer',
      sender: 'Aminah',
      text: 'photo caption',
      quotedId: 'B',
      type: 'image',
    });
    const team = (await poll({ jid: C, since: T1 })).messages[0]!;
    expect(team).toMatchObject({ id: 'B', from: 'team', sender: 'phone' });
  });

  it('pages forward with latestAt: oldest first, never splitting one timestamp', async () => {
    const first = await poll({ jid: C, since: 0, limit: 2 });
    expect(texts(first)).toEqual(['a', 'b']);
    expect(first).toMatchObject({ latestAt: T2, hasMore: true });
    // c and photo share T3: a cut between them would lose photo, so the page stops before T3
    const split = await poll({ jid: C, since: T1, limit: 2 });
    expect(texts(split)).toEqual(['b']);
    expect(split).toMatchObject({ latestAt: T2, hasMore: true });
    const second = await poll({ jid: C, since: T2, limit: 2 });
    expect(texts(second)).toEqual(['c', 'photo caption']);
    expect(second).toMatchObject({ latestAt: T3, hasMore: true });
    // one timestamp fills the whole page: every message of it comes together
    const whole = await poll({ jid: C, since: T2, limit: 1 });
    expect(texts(whole)).toEqual(['c', 'photo caption']);
    expect(whole).toMatchObject({ latestAt: T3, hasMore: true });
    const last = await poll({ jid: C, since: T3, limit: 2 });
    expect(texts(last)).toEqual(['e']);
    expect(last).toMatchObject({ latestAt: T4, hasMore: false });
    expect(texts(await poll({ jid: C, since: 0 }))).toEqual(['a', 'b', 'c', 'photo caption', 'e']);
  });

  it('never shows reactions, edits, delivery status, assignment or status changes', async () => {
    const one = t.inboxWa(1);
    one.simulateReaction({ chatJid: C, targetId: 'E', emoji: '👍', timestamp: T4 + 5000 });
    one.simulateEdit({ chatJid: C, targetId: 'E', body: 'e edited', timestamp: T4 + 6000 });
    one.emit('messageStatus', { id: 'B', chatJid: C, status: 'read' });
    const chats = getChats(t.ctx);
    chats.patch(C, { assignedTo: dan.id }, admin.id);
    chats.patch(C, { status: 'resolved' }, admin.id);
    await waitFor(
      () =>
        count('SELECT COUNT(*) AS n FROM message_reactions WHERE message_id = ?', 'E') === 1 &&
        count("SELECT COUNT(*) AS n FROM messages WHERE id = 'E' AND body = 'e edited'") === 1 &&
        count("SELECT COUNT(*) AS n FROM messages WHERE id = 'B' AND status = 'read'") === 1,
    );
    expect(count('SELECT COUNT(*) AS n FROM chat_events WHERE chat_jid = ?', C)).toBeGreaterThan(0);
    expect(await poll({ jid: C, since: T4 })).toEqual({
      messages: [],
      latestAt: null,
      hasMore: false,
    });
    // the edited text shows when the message itself is new to the caller
    expect(texts(await poll({ jid: C, since: T3 }))).toEqual(['e edited']);
  });

  it('with includeTeam false returns only customer messages', async () => {
    const page = await poll({ jid: C, since: 0, includeTeam: false });
    expect(texts(page)).toEqual(['a', 'c', 'photo caption', 'e edited']);
    expect(page.messages.every((m) => m.from === 'customer')).toBe(true);
    const paged = await poll({ jid: C, since: 0, includeTeam: false, limit: 1 });
    expect(paged).toMatchObject({ latestAt: T1, hasMore: true });
  });

  it('reads an inbox 2 chat by its key, without inbox 1 messages', async () => {
    const page = await poll({ jid: C2, since: 0 });
    expect(page.messages.map((m) => [m.id, m.text])).toEqual([['X#2', 'on inbox two']]);
    expect(page).toMatchObject({ latestAt: T2, hasMore: false });
  });

  it("is not found outside a member's inboxes, as get_messages", async () => {
    expect(texts(await poll({ jid: C, since: T3 }, danSecret))).toEqual(['e edited']);
    for (const tool of ['get_new_messages', 'get_messages']) {
      const r = await mcp.call(tool, { jid: C2, since: 0 }, danSecret);
      expect(r.isError).toBe(true);
      expect(r.content[0]!.text).toBe(`No chat found for ${C2}`);
    }
  });

  it('shows a deleted message as get_messages does, and a chat hidden on Log out is not found', async () => {
    const one = t.inboxWa(1);
    one.simulateIncoming({ id: 'K', chatJid: E, body: 'keep', senderName: 'Siti', timestamp: T1 });
    one.simulateIncoming({ id: 'G', chatJid: E, body: 'gone', senderName: 'Siti', timestamp: T2 });
    await waitFor(() => messagesIn(E) === 2);
    one.simulateRevoke({ chatJid: E, targetId: 'G' });
    await waitFor(
      () =>
        count("SELECT COUNT(*) AS n FROM messages WHERE id = 'G' AND deleted_at IS NOT NULL") === 1,
    );
    const full = data(await mcp.call('get_messages', { jid: E }, secret)).messages as Row[];
    const page = await poll({ jid: E, since: 0 });
    expect(page.messages.map((m) => [m.id, m.text])).toEqual(full.map((m) => [m.id, m.text]));
    expect(page.messages.find((m) => m.id === 'G')?.text).toBeNull();
    // a message hidden for the team never appears in either tool
    t.ctx.db.prepare("UPDATE messages SET hidden_at = ? WHERE id = 'G'").run(Date.now());
    expect(texts(await poll({ jid: E, since: 0 }))).toEqual(['keep']);
    t.ctx.db.prepare('UPDATE chats SET hidden_at = ? WHERE jid = ?').run(Date.now(), E);
    const hidden = await mcp.call('get_new_messages', { jid: E, since: 0 }, secret);
    expect(hidden.isError).toBe(true);
    expect(hidden.content[0]!.text).toBe(`No chat found for ${E}`);
  });

  it('checks its input: since is required, since and limit are bounded', async () => {
    for (const args of [
      { jid: C },
      { jid: C, since: -1 },
      { jid: C, since: 0, limit: 101 },
      { jid: C, since: 0, limit: 0 },
      { jid: C, since: 1.5 },
    ]) {
      expect((await mcp.call('get_new_messages', args, secret)).isError).toBe(true);
    }
  });
});
