import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { AskEzyAnswer, AskEzyBlock, AskEzyEvent } from '@ezychat/shared';
import { Button } from '@/components/ui/button';
import { AskEzyProvider, useAskEzy } from './AskEzyContext';
import { AskEzyPanel } from './AskEzyPanel';

/**
 * The Group agent card of Ask Ezy (design docs/features/ask-ezy-group-agent/design.md §3): proposed, applying,
 * applied (Open agent, Undo), undone, discarded, each refusal, long texts folded, and the panel around it.
 */

const auth = vi.hoisted(() => ({
  user: { id: 1, username: 'aisyah', displayName: 'Aisyah Rahman', role: 'admin' },
  isAdmin: true,
}));
/** Opens the panel, as the rail and tab button do (nav/AppNav.tsx). */
function OpenAskEzy() {
  const { openPanel } = useAskEzy();
  return <Button onClick={() => openPanel()}>Ask Ezy</Button>;
}

vi.mock('../auth/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

beforeAll(() => {
  Element.prototype.scrollIntoView ??= function () {};
  window.matchMedia ??= ((q: string) => ({
    matches: q.includes('min-width'),
    media: q,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
});

type Reply = { status?: number; events?: AskEzyEvent[]; json?: unknown; wait?: Promise<void> };
let replies: Reply[];
const sent: Array<{ url: string; body: unknown }> = [];

beforeEach(() => {
  replies = [];
  sent.length = 0;
  auth.isAdmin = true;
  auth.user.role = 'admin';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      sent.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url === '/api/ask-ezy/status')
        return new Response(JSON.stringify({ connected: true }), {
          headers: { 'content-type': 'application/json' },
        });
      const next = replies.shift() ?? { events: [] };
      await next.wait;
      if (next.json !== undefined)
        return new Response(JSON.stringify(next.json), {
          status: next.status ?? 200,
          headers: { 'content-type': 'application/json' },
        });
      return new Response((next.events ?? []).map((e) => JSON.stringify(e)).join('\n') + '\n', {
        headers: { 'content-type': 'application/x-ndjson' },
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const answer = (a: Partial<AskEzyAnswer>): AskEzyEvent => ({
  type: 'answer',
  answer: { text: 'Here is the new group agent.', blocks: [], steps: [], followUps: [], ...a },
});
const refusal = (status: number, code: string): Reply => ({
  status,
  json: { error: { code, message: `server says ${code}` } },
});

async function openPanel() {
  render(
    <MemoryRouter>
      <AskEzyProvider>
        <OpenAskEzy />
        <AskEzyPanel />
      </AskEzyProvider>
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: /ask ezy/i }));
  await screen.findByRole('textbox');
  return user;
}
async function start(question = 'Set up an agent for Resellers KL') {
  const user = await openPanel();
  await user.type(screen.getByRole('textbox'), `${question}{Enter}`);
  return user;
}

type Card = Extract<AskEzyBlock, { type: 'group_agent_proposal' }>;
const INSTRUCTIONS = 'Answer resellers from the price list.';
const groupCard: Card = {
  type: 'group_agent_proposal',
  id: 'g1',
  status: 'proposed',
  name: 'Reseller helper',
  instructions: INSTRUCTIONS,
  handoffRules: null,
  items: [],
  inboxName: 'Kopi Apong',
  groupName: 'Resellers KL',
  groupMembers: null,
  listen: true,
  removable: true,
};
const asked = (...blocks: AskEzyBlock[]): Reply => ({
  events: [answer({ blocks, steps: [{ key: 'propose_group_agent', count: 1 }] })],
});
const cardEl = (id = 'g1') =>
  screen
    .getAllByTestId('ask-block-group-agent')
    .find((el) => el.getAttribute('data-change-id') === id)!;
const changeCalls = () =>
  sent.filter((s) => s.url.startsWith('/api/ask-ezy/changes/')).map((s) => s.url);

describe('Ask Ezy group agent card', () => {
  it('offers the starter to admins only, and sends it', async () => {
    replies.push({ events: [answer({ text: 'Which group should the agent work in?' })] });
    const user = await openPanel();
    await user.click(
      screen.getByRole('button', { name: 'Set up an AI agent for a WhatsApp group' }),
    );
    await screen.findByText('Which group should the agent work in?');
    const first = sent.find((s) => s.url === '/api/ask-ezy')!.body as { question: string };
    expect(first.question).toBe('Set up an AI agent for a WhatsApp group');
    cleanup();

    auth.isAdmin = false;
    auth.user.role = 'agent';
    await openPanel();
    expect(
      screen.queryByRole('button', { name: 'Set up an AI agent for a WhatsApp group' }),
    ).toBeNull();
  });

  it("takes an admin's long message in the box, and keeps the short limit for a team member", async () => {
    await openPanel();
    expect(screen.getByRole('textbox').getAttribute('maxlength')).toBe('12000');
    cleanup();
    auth.isAdmin = false;
    auth.user.role = 'agent';
    await openPanel();
    expect(screen.getByRole('textbox').getAttribute('maxlength')).toBe('2000');
  });

  it('shows what Apply saves: number, group, listen, direct chats off, the texts and the notes', async () => {
    replies.push(asked({ ...groupCard, groupMembers: 42 }));
    await start();
    const card = await screen.findByTestId('ask-block-group-agent');
    const inCard = within(card);
    expect(inCard.getByRole('heading', { name: 'Reseller helper' })).toBeTruthy();
    expect(inCard.getByText('New group agent')).toBeTruthy();
    expect(inCard.getByText('Kopi Apong')).toBeTruthy();
    expect(inCard.getByText('Resellers KL')).toBeTruthy();
    expect(inCard.getByText(/42 members/)).toBeTruthy();
    expect(inCard.getByText('On. It sees every member message.')).toBeTruthy();
    expect(inCard.getByText('Off. It works only in this group.')).toBeTruthy();
    expect(inCard.getByTestId('group-agent-text').textContent).toBe(INSTRUCTIONS);
    expect(inCard.getByText(`${INSTRUCTIONS.length} characters`)).toBeTruthy();
    // No hand-off rules and no Business context were given.
    expect(inCard.queryByText('Hand-off rules')).toBeNull();
    expect(inCard.getByText('None. You can add it on the agent’s page.')).toBeTruthy();
    expect(
      inCard.getByText('Tools from connected systems are chosen on the Connectors page.'),
    ).toBeTruthy();
    expect(inCard.getByText('It starts switched off. You turn it on, on its page.')).toBeTruthy();
    // A short text needs no Show more; nothing is turned on from the card.
    expect(inCard.queryByRole('button', { name: /show more/i })).toBeNull();
    expect(inCard.queryByRole('switch')).toBeNull();
    expect(screen.getByText(/Ezy read: a new group agent/i)).toBeTruthy();
  });

  it('folds long instructions and hand-off rules behind Show more, and lists the texts to add', async () => {
    const long = Array.from({ length: 12 }, (_, i) => `Rule ${i + 1}: answer politely.`).join('\n');
    replies.push(
      asked({
        ...groupCard,
        listen: false,
        instructions: long,
        handoffRules: 'Hand over refunds.',
        items: [
          { name: 'Price list', preview: 'Latte beans 1 kg: RM 62', characters: 1234 },
          { name: 'Delivery', preview: 'We deliver in Klang Valley.', characters: 1 },
        ],
      }),
    );
    const user = await start();
    const card = await screen.findByTestId('ask-block-group-agent');
    const inCard = within(card);
    expect(inCard.getByText('Off. It answers only when tagged or quoted.')).toBeTruthy();
    const [instructions, rules] = inCard.getAllByTestId('group-agent-text');
    // The whole text is in the page (as written); the fold is only visual.
    expect(instructions!.textContent).toBe(long);
    expect(instructions!.className).toContain('line-clamp-5');
    expect(rules!.textContent).toBe('Hand over refunds.');
    const more = inCard.getByRole('button', {
      name: 'Show more of Instructions, as you wrote them',
    });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    await user.click(more);
    expect(instructions!.className).not.toContain('line-clamp-5');
    const less = inCard.getByRole('button', {
      name: 'Show less of Instructions, as you wrote them',
    });
    expect(less.getAttribute('aria-expanded')).toBe('true');
    expect(less.textContent).toBe('Show less');
    // The short hand-off rules have no Show more.
    expect(inCard.getAllByRole('button', { name: /show (more|less)/i })).toHaveLength(1);
    const items = within(inCard.getByTestId('group-agent-items')).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]!.textContent).toContain('Price list');
    expect(items[0]!.textContent).toContain('1,234 characters');
    expect(items[0]!.textContent).toContain('Latte beans 1 kg: RM 62');
    expect(items[1]!.textContent).toContain('1 character');
    expect(inCard.getByText('2 texts')).toBeTruthy();
  });

  it('applies: Setting up…, then Created with Open agent and Undo; Undo makes it a proposal again', async () => {
    replies.push(asked(groupCard));
    const user = await start();
    const card = await screen.findByTestId('ask-block-group-agent');
    let release = () => {};
    replies.push({
      wait: new Promise<void>((resolve) => (release = resolve)),
      json: { status: 'applied', related: [], agentId: 7, agentOn: false },
    });
    await user.click(within(card).getByRole('button', { name: 'Apply' }));
    const applying = await within(card).findByRole('button', { name: 'Setting up…' });
    expect(applying.hasAttribute('disabled')).toBe(true);
    expect(card.getAttribute('data-status')).toBe('busy');
    release();
    expect(
      await within(card).findByText(
        'Created, switched off. Open the agent to check it and turn it on.',
      ),
    ).toBeTruthy();
    expect(changeCalls()).toEqual(['/api/ask-ezy/changes/g1/apply']);
    expect(within(card).getByRole('link', { name: 'Open agent' }).getAttribute('href')).toBe(
      '/admin/members/ai/7',
    );
    // The long parts fold away; the facts stay.
    expect(within(card).queryByTestId('group-agent-text')).toBeNull();
    expect(within(card).getByText('Resellers KL')).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(within(card).getByRole('heading', { level: 3 })),
    );

    replies.push({ json: { status: 'proposed', related: [] } });
    await user.click(within(card).getByRole('button', { name: 'Undo' }));
    expect(
      await within(card).findByText('Undone. The agent, its texts and its group link are removed.'),
    ).toBeTruthy();
    expect(changeCalls().at(-1)).toBe('/api/ask-ezy/changes/g1/undo');
    expect(within(card).getByRole('button', { name: 'Apply' })).toBeTruthy();
    expect(within(card).getByTestId('group-agent-text')).toBeTruthy();
    expect(within(card).queryByRole('link', { name: 'Open agent' })).toBeNull();
  });

  it.each([
    [
      'group_has_agent',
      409,
      'Resellers KL now has another AI agent. A group can have one AI agent. Ask Ezy again to pick another group.',
    ],
    [
      'chat_not_in_inbox',
      409,
      'Resellers KL is no longer a group of Kopi Apong. Ask Ezy again to pick a group.',
    ],
    ['agent_limit', 409, 'All AI agents of this app are in use now, so a new one cannot be added.'],
    ['change_not_found', 404, 'This suggestion expired. Ask Ezy again for a fresh one.'],
    ['something_else', 409, 'server says something_else'],
  ])(
    'says why Apply was refused (%s) and offers Ask again and Discard',
    async (code, status, text) => {
      replies.push(asked(groupCard));
      const user = await start();
      const card = await screen.findByTestId('ask-block-group-agent');
      replies.push(refusal(status, code));
      await user.click(within(card).getByRole('button', { name: 'Apply' }));
      const alert = (await within(card).findByText('Not applied')).closest(
        '[data-change-result]',
      ) as HTMLElement;
      expect(alert.textContent).toContain(text);
      expect(card.getAttribute('data-status')).toBe('error');
      // Nothing was created: no Open agent, no Undo, and Apply gives way to Ask again.
      expect(within(card).queryByRole('link', { name: 'Open agent' })).toBeNull();
      expect(within(card).queryByRole('button', { name: 'Apply' })).toBeNull();
      replies.push({ events: [answer({ text: 'Which group instead?' })] });
      await user.click(within(card).getByRole('button', { name: 'Ask again' }));
      await screen.findByText('Which group instead?');
      expect(sent.filter((s) => s.url === '/api/ask-ezy')).toHaveLength(2);
      replies.push({ json: { status: 'discarded', related: [] } });
      await user.click(within(card).getByRole('button', { name: 'Discard' }));
      expect(await within(card).findByRole('button', { name: 'Show again' })).toBeTruthy();
    },
  );

  it.each([
    ['setup_changed', 'The agent changed after it was created. Change or delete it on its page.'],
    [
      'agent_in_use',
      'The agent is on, or has chats or scheduled tasks. Turn it off on its page first, or change it there.',
    ],
    ['agent_kept', 'Created. It stays, switched off: change it and turn it on, on its page.'],
  ])('says why Undo was refused (%s) and keeps the agent link', async (code, text) => {
    replies.push(asked({ ...groupCard, status: 'applied', agentId: 7 }));
    const user = await start();
    const card = await screen.findByTestId('ask-block-group-agent');
    // An applied card of an earlier answer: its link and Undo are there at once.
    expect(within(card).getByRole('link', { name: 'Open agent' })).toBeTruthy();
    replies.push({ json: { status: 'applied', related: [], agentId: 7, agentOn: false } });
    await user.click(within(card).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(changeCalls()).toHaveLength(1));
    replies.push(refusal(409, code));
    await user.click(within(card).getByRole('button', { name: 'Undo' }));
    const alert = (await within(card).findByText('Not undone')).closest(
      '[data-change-result]',
    ) as HTMLElement;
    expect(alert.textContent).toContain(text);
    // The agent is still there: its page is where it is changed.
    expect(within(card).getByRole('link', { name: 'Open agent' }).getAttribute('href')).toBe(
      '/admin/members/ai/7',
    );
    expect(within(alert).queryByRole('button', { name: 'Ask again' })).toBeNull();
  });

  it('in an edition with one agent the card says it cannot be undone, and has no Undo after Apply', async () => {
    replies.push(asked({ ...groupCard, removable: false }));
    const user = await start();
    const card = await screen.findByTestId('ask-block-group-agent');
    expect(
      within(card).getByText(
        'It starts switched off. EzyChat Lite keeps its one AI agent, so this cannot be undone here.',
      ),
    ).toBeTruthy();
    replies.push({ json: { status: 'applied', related: [], agentId: 1, agentOn: false } });
    await user.click(within(card).getByRole('button', { name: 'Apply' }));
    expect(
      await within(card).findByText(
        'Created. It stays, switched off: change it and turn it on, on its page.',
      ),
    ).toBeTruthy();
    expect(within(card).getByRole('link', { name: 'Open agent' })).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('can be discarded and shown again', async () => {
    replies.push(asked(groupCard));
    const user = await start();
    const card = await screen.findByTestId('ask-block-group-agent');
    replies.push({ json: { status: 'discarded', related: [] } });
    await user.click(within(card).getByRole('button', { name: 'Discard' }));
    const again = await within(card).findByRole('button', { name: 'Show again' });
    expect(within(card).getByText('Discarded')).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Apply' })).toBeNull();
    replies.push({ json: { status: 'proposed', related: [] } });
    await user.click(again);
    expect(await within(card).findByRole('button', { name: 'Apply' })).toBeTruthy();
    // Showing a discarded card again took nothing back: no "Undone" line.
    expect(within(card).queryByText(/^Undone\./)).toBeNull();
    expect(changeCalls()).toEqual([
      '/api/ask-ezy/changes/g1/discard',
      '/api/ask-ezy/changes/g1/undo',
    ]);
  });

  it('a newer card discards the one before it, and the next question carries both cards', async () => {
    replies.push(asked(groupCard));
    const user = await start();
    await screen.findByTestId('ask-block-group-agent');
    replies.push(asked({ ...groupCard, id: 'g2', name: 'Kopi desk' }));
    await user.type(screen.getByRole('textbox'), 'Call it Kopi desk{Enter}');
    await waitFor(() => expect(screen.getAllByTestId('ask-block-group-agent')).toHaveLength(2));
    const second = sent.filter((s) => s.url === '/api/ask-ezy')[1]!.body as {
      history: Array<{ role: string; text: string }>;
    };
    // The model reads the open card's id back, so a rename changes that card.
    expect(second.history.at(-1)!.text).toContain(
      '[Group agent card "Reseller helper" for Resellers KL, groupAgentProposalId g1, proposed]',
    );
    await waitFor(() =>
      expect(within(cardEl('g1')).getByRole('button', { name: 'Show again' })).toBeTruthy(),
    );
    expect(within(cardEl('g1')).queryByRole('button', { name: 'Apply' })).toBeNull();
    expect(within(cardEl('g2')).getByRole('button', { name: 'Apply' })).toBeTruthy();

    replies.push({ events: [answer({ text: 'Anything else?' })] });
    await user.type(screen.getByRole('textbox'), 'Thanks{Enter}');
    await screen.findByText('Anything else?');
    const third = sent.filter((s) => s.url === '/api/ask-ezy')[2]!.body as {
      history: Array<{ role: string; text: string }>;
    };
    const lines = third.history.map((turn) => turn.text).join('\n');
    expect(lines).toContain('groupAgentProposalId g1, discarded]');
    expect(lines).toContain(
      '[Group agent card "Kopi desk" for Resellers KL, groupAgentProposalId g2, proposed]',
    );
  });
});
