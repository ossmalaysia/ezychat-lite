import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import type { AskEzyBlock } from '@ezychat/shared';
import {
  answerWith,
  replies,
  sent,
  startQuestion,
  stubAskEzyFetch,
  stubBrowser,
  unmountPanel,
} from '@/test/ask-ezy-panel';

const auth = vi.hoisted(() => ({
  user: { id: 1, username: 'aisyah', displayName: 'Aisyah Rahman', role: 'admin' },
  isAdmin: true,
}));

vi.mock('../auth/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

beforeAll(stubBrowser);
beforeEach(stubAskEzyFetch);
afterEach(unmountPanel);

const answer = answerWith('Done.');
const start = (question = 'Ask the shop team who works on Saturday') => startQuestion(question);

const agentCard: AskEzyBlock = {
  type: 'agent_proposal',
  id: 'agent-1',
  name: 'Morning greeter',
  preset: 'custom',
  inboxName: 'Anchor MY',
  note: 'Sends scheduled messages only.',
  status: 'proposed',
};
const taskCard: Extract<AskEzyBlock, { type: 'task_proposal' }> = {
  type: 'task_proposal',
  id: 'task-1',
  agent: 'Morning greeter',
  agentId: null,
  dependsOn: 'agent-1',
  name: 'Morning greeting',
  time: '09:00',
  dayRule: 'daily',
  days: [],
  chatName: 'Jee Fong',
  chatEnding: '0084',
  chatType: 'dm',
  instruction: 'Greet Jee Fong warmly.',
  timeZone: 'Asia/Kuala_Lumpur',
  preview: 'Good morning Jee Fong!',
  before: null,
  status: 'proposed',
};

const pollCard: Extract<AskEzyBlock, { type: 'poll_proposal' }> = {
  type: 'poll_proposal',
  id: 'poll-1',
  status: 'proposed',
  jid: '120363000000000001@g.us',
  chatName: 'Shop team',
  chatEnding: null,
  chatType: 'group',
  inboxName: 'WhatsApp',
  question: 'Who can work on Saturday?',
  options: ['Yes', 'No'],
  multiple: false,
};
const ask = async (blocks: AskEzyBlock[]) => {
  replies.push({ events: [answer({ text: 'Here it is.', blocks })] });
  return start();
};

describe('Ask Ezy polls', () => {
  it('sends the poll only when the person presses Send poll, with no Undo after that', async () => {
    const user = await ask([pollCard]);
    const card = await screen.findByTestId('ask-block-poll-poll-1');
    expect(within(card).getByText('Shop team')).toBeTruthy();
    expect(
      within(card)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Yes', 'No']);
    expect(within(card).getByText('Nothing is sent until you press Send poll.')).toBeTruthy();
    expect(sent.some((s) => s.url.includes('/changes/'))).toBe(false);
    replies.push({ json: { id: 'poll-1', status: 'applied' } });
    await user.click(within(card).getByRole('button', { name: 'Send poll' }));
    expect(await within(card).findByText('Poll sent.')).toBeTruthy();
    expect(sent.at(-1)!.url).toBe('/api/ask-ezy/changes/poll-1/apply');
    expect(within(card).queryByRole('button')).toBeNull();
    expect(within(card).getByRole('link', { name: 'Open the chat' }).getAttribute('href')).toMatch(
      /^\/chats\//,
    );
  });

  it('tells Ezy in the next question what became of the poll', async () => {
    const user = await ask([pollCard]);
    const card = await screen.findByTestId('ask-block-poll-poll-1');
    replies.push({ json: { id: 'poll-1', status: 'applied' } });
    await user.click(within(card).getByRole('button', { name: 'Send poll' }));
    await within(card).findByText('Poll sent.');
    replies.push({ events: [answer({ text: 'Two votes.' })] });
    await user.type(screen.getByRole('textbox'), 'Who voted?{Enter}');
    await screen.findByText('Two votes.');
    const last = sent.filter((s) => s.url === '/api/ask-ezy').at(-1)!.body as {
      history: { text: string }[];
    };
    expect(last.history.at(-1)!.text).toContain(
      '[Poll card "Who can work on Saturday?" (Yes | No) to Shop team, sent]',
    );
  });

  it.each([
    [null, '6789', 'Chat …6789'],
    [null, null, 'Chat'],
    ['Mei', '6789', 'Mei (…6789)'],
  ])('names the chat %s / %s without its number', async (chatName, chatEnding, shown) => {
    await ask([{ ...pollCard, chatName, chatEnding, multiple: true }]);
    const card = await screen.findByTestId('ask-block-poll-poll-1');
    expect(within(card).getByText('Select one or more')).toBeTruthy();
    expect(card.querySelector('dd')!.textContent).toBe(shown);
  });

  it('shows that a task may send polls', async () => {
    await ask([{ ...agentCard, polls: true } as AskEzyBlock, { ...taskCard, polls: true }]);
    await screen.findByTestId('ask-block-task-task-1');
    expect(screen.getAllByText('Can send WhatsApp polls')).toHaveLength(2);
  });
});
