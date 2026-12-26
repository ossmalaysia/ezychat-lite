import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  DEFAULT_INBOX_CAPABILITIES,
  type Chat,
  type Inbox,
  type Message,
  type MessagePoll,
  type User,
} from '@ezychat/shared';
import { i18n } from '../i18n';
import { InboxPage } from './InboxPage';
import { quotedPreview } from './MessageBubble';
import { PollCard } from './PollCard';
import { PollDialog } from './PollDialog';
import { forwardable, messageRights } from './message-changes';

// WhatsApp polls (docs/polls.md): the poll in its bubble, View votes, Create poll and the send.
const jid = '120363000000000001@g.us';
const me: User = {
  id: 1,
  username: 'alice',
  displayName: 'Alice',
  role: 'admin',
  mustChangePassword: false,
  disabled: false,
  createdAt: 0,
  locale: null,
};
const voter = (name: string | null, fromMe = false) => ({
  jid: name ? `${name}@lid` : null,
  name,
  fromMe,
});
const votes: MessagePoll = {
  multiple: false,
  voters: 3,
  options: [
    { name: 'Coming', voters: [voter('Ali'), voter('Siti')] },
    { name: 'Not coming', voters: [voter(null, true)] },
    { name: 'Late', voters: [] },
  ],
};
const none = (multiple = false): MessagePoll => ({
  multiple,
  voters: 0,
  options: [
    { name: 'Yes', voters: [] },
    { name: 'No', voters: [] },
  ],
});
const pollMessage: Message = {
  id: 'POLL-1',
  chatJid: jid,
  senderJid: null,
  senderName: 'Alice',
  fromMe: true,
  sentByUserId: 1,
  type: 'poll',
  body: 'Who can work on *Saturday*?',
  mediaUrl: null,
  mediaMime: null,
  mediaName: null,
  mediaStatus: 'none',
  quotedId: null,
  status: 'sent',
  error: null,
  timestamp: Date.now() - 60_000,
  clientId: null,
  reactions: [],
  poll: votes,
};

// The phone drawer (vaul) captures the pointer; jsdom has no such call.
beforeAll(() => {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PollCard', () => {
  it('shows each answer with its votes, and who chose what', async () => {
    render(<PollCard poll={votes} question="Saturday?" />);
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      'Coming22 votes',
      'Not coming11 vote',
      'Late00 votes',
    ]);
    expect(screen.getByText('Select one')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'View votes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Poll votes' });
    expect(within(dialog).getByText('Saturday?')).toBeTruthy();
    const people = (answer: string) =>
      within(within(dialog).getByRole('region', { name: answer }))
        .queryAllByRole('listitem')
        .map((li) => li.textContent);
    expect(people('Coming')).toEqual(['Ali', 'Siti']);
    expect(people('Not coming')).toEqual(['You (this number)']);
    expect(people('Late')).toEqual([]);
  });

  it('keeps touches in View votes away from the bubble behind it (swipe, long press)', async () => {
    const down = vi.fn();
    render(
      <div onPointerDown={down}>
        <PollCard poll={votes} question="Saturday?" />
      </div>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'View votes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Poll votes' });
    down.mockClear();
    fireEvent.pointerDown(within(dialog).getByText('Siti'));
    expect(down).not.toHaveBeenCalled();
  });

  it('names a voter without a name "Someone", never by number', async () => {
    const poll = { ...none(), voters: 1 };
    poll.options[0] = { name: 'Yes', voters: [voter(null)] };
    render(<PollCard poll={poll} question="Q" />);
    await userEvent.click(screen.getByRole('button', { name: 'View votes' }));
    expect(await screen.findByText('Someone')).toBeTruthy();
  });

  it('says there are no votes yet, with nothing to open', () => {
    render(<PollCard poll={none(true)} question="Q" />);
    expect(screen.getByText('Select one or more')).toBeTruthy();
    expect(screen.getByText('No votes yet')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('points to WhatsApp when the answers never reached EzyChat', () => {
    render(<PollCard poll={null} question="Q" />);
    expect(screen.getByText('Open WhatsApp to see the answers.')).toBeTruthy();
  });
});

describe('PollDialog', () => {
  const open = () => {
    const onSend = vi.fn();
    const onOpenChange = vi.fn();
    render(<PollDialog open onOpenChange={onOpenChange} onSend={onSend} />);
    return { onSend, onOpenChange, user: userEvent.setup() };
  };
  const box = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });
  const send = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Send poll' });

  it('sends the trimmed question and answers once it is complete', async () => {
    const { onSend, user } = open();
    expect(send().disabled).toBe(true);
    await user.type(box('Question'), ' Saturday? ');
    await user.type(box('Answer 1'), 'Yes ');
    expect(send().disabled).toBe(true);
    await user.type(box('Answer 2'), 'No');
    // A new empty row follows the last filled one and is not an answer.
    expect(box('Answer 3').value).toBe('');
    await user.click(screen.getByRole('switch', { name: 'Allow several answers' }));
    await user.click(send());
    expect(onSend).toHaveBeenCalledWith({
      question: 'Saturday?',
      options: ['Yes', 'No'],
      multiple: false,
    });
  });

  it('refuses a repeated answer and says which one', async () => {
    const { user } = open();
    await user.type(box('Question'), 'Q');
    await user.type(box('Answer 1'), 'Yes');
    await user.type(box('Answer 2'), 'Yes');
    expect(screen.getByText('This answer is already in the list.')).toBeTruthy();
    expect(box('Answer 2').getAttribute('aria-invalid')).toBe('true');
    expect(send().disabled).toBe(true);
  });

  it('stops at 12 answers and closes with Cancel', async () => {
    const { user, onOpenChange } = open();
    for (let i = 1; i <= 12; i++) await user.type(box(`Answer ${i}`), String(i));
    expect(screen.queryByRole('textbox', { name: 'Answer 13' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

function setup(opts: {
  polls: boolean;
  messages?: Message[];
  assignedTo?: number;
  answer?: () => Response;
}) {
  const chat = {
    jid,
    inboxId: 1,
    waJid: jid,
    type: 'group',
    name: 'Shop team',
    avatarUrl: null,
    unreadCount: 0,
    lastMessageAt: Date.now(),
    lastMessagePreview: '',
    status: 'open',
    assignedTo: opts.assignedTo ?? null,
    updatedAt: Date.now(),
  } as Chat;
  const inbox: Inbox = {
    id: 1,
    name: 'WhatsApp',
    tone: 'primary',
    number: '60111',
    status: { state: 'open', me: null, qr: null, lastError: null },
    removed: false,
    aiAgentId: null,
    type: 'linked_phone',
    capabilities: { ...DEFAULT_INBOX_CAPABILITIES, polls: opts.polls },
  };
  const sent: Array<{ url: string; body: Record<string, unknown> }> = [];
  const path = `/api/chats/${encodeURIComponent(jid)}`;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const json = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), {
          status,
          headers: { 'content-type': 'application/json' },
        });
      if ((init?.method ?? 'GET') !== 'GET') {
        if (url === `${path}/polls`) {
          const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
          sent.push({ url, body });
          return (
            opts.answer?.() ??
            json({ ...pollMessage, id: 'NEW', clientId: body.clientId, body: body.question }, 201)
          );
        }
        if (url.endsWith('/retry')) return json({ error: { code: 'not_found', message: '' } }, 404);
        return json({ ok: true });
      }
      if (url === '/api/me') return json(me);
      if (url === '/api/inboxes') return json({ inboxes: [inbox], maxInboxes: 1, canAdd: false });
      if (url === '/api/wa/status') return json(inbox.status);
      if (url.startsWith('/api/chats?')) return json({ chats: [chat], nextCursor: null });
      if (url.startsWith(`${path}/messages`))
        return json({ messages: opts.messages ?? [pollMessage], nextBefore: null });
      if (url === `${path}/notes` || url === '/api/quick-replies') return json([]);
      if (url === path) return json({ chat, events: [] });
      return json({ error: { code: 'not_found', message: 'nope' } }, 404);
    }),
  );
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/chats/${encodeURIComponent(jid)}`]}>
        <Routes>
          <Route path="/chats/:jid" element={<InboxPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { sent, user: userEvent.setup() };
}

const log = () => screen.findByRole('log', { name: 'Messages' });

async function fillPoll(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByRole('textbox', { name: 'Question' }), 'Lunch?');
  await user.type(screen.getByRole('textbox', { name: 'Answer 1' }), 'Rice');
  await user.type(screen.getByRole('textbox', { name: 'Answer 2' }), 'Noodles');
  await user.click(screen.getByRole('button', { name: 'Send poll' }));
}

describe('polls in a chat', () => {
  it('shows the question as written, without Edit or Forward', async () => {
    setup({ polls: true });
    const list = await log();
    expect(await within(list).findByText('Who can work on *Saturday*?')).toBeTruthy();
    expect(within(list).getByTestId('poll-card')).toBeTruthy();
    expect(forwardable(pollMessage)).toBe(false);
    const caps = { ...DEFAULT_INBOX_CAPABILITIES, editMessage: true, deleteForEveryone: true };
    const rights = messageRights(pollMessage, me, caps, pollMessage.timestamp);
    expect([rights.canEdit, rights.canDeleteForEveryone]).toEqual([false, true]);
    expect(quotedPreview(pollMessage, i18n.getFixedT('en', 'inbox'))).toContain('Who can work');
  });

  it('creates a poll as a reply: the bubble shows at once, then the server answers', async () => {
    const { sent, user } = setup({ polls: true });
    const list = await log();
    await user.click(await within(list).findByRole('button', { name: 'Reply' }));
    await user.click(await screen.findByTestId('composer-poll'));
    await fillPoll(user);
    expect(await within(list).findByText('Lunch?')).toBeTruthy();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({
      question: 'Lunch?',
      options: ['Rice', 'Noodles'],
      multiple: true,
      clientId: expect.any(String),
      quotedId: 'POLL-1',
    });
    expect(screen.queryByRole('dialog', { name: 'Create poll' })).toBeNull();
  });

  it('sends a poll that never reached the server again as a poll', async () => {
    let fail = true;
    const { sent, user } = setup({
      polls: true,
      messages: [],
      answer: () => {
        const failed = fail;
        fail = false;
        return failed
          ? new Response('{}', { status: 500 })
          : new Response(JSON.stringify({ ...pollMessage, id: 'NEW', body: 'Lunch?' }), {
              status: 201,
              headers: { 'content-type': 'application/json' },
            });
      },
    });
    await user.click(await screen.findByTestId('composer-poll'));
    await fillPoll(user);
    await user.click(await within(await log()).findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(sent).toHaveLength(2));
    const { clientId: first, ...poll } = sent[0]!.body;
    const { clientId: second, ...again } = sent[1]!.body;
    expect(again).toEqual(poll);
    expect(second).not.toBe(first);
  });

  it('asks before a poll in a chat of a teammate', async () => {
    const { user } = setup({ polls: true, assignedTo: 7 });
    await user.click(await screen.findByTestId('composer-poll'));
    const ask = await screen.findByRole('alertdialog');
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Create poll' })).toBeNull();
  });

  it('offers no Poll button on a number without polls', async () => {
    setup({ polls: false });
    await within(await log()).findByTestId('poll-card');
    expect(await screen.findByRole('textbox', { name: /message/i })).toBeTruthy();
    expect(screen.queryByTestId('composer-poll')).toBeNull();
  });
});
