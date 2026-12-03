import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AskEzyAnswer, AskEzyEvent } from '@ezychat/shared';
import { Button } from '@/components/ui/button';
import { AskEzyProvider, useAskEzy } from './AskEzyContext';
import { AskEzyPanel } from './AskEzyPanel';

const auth = vi.hoisted(() => ({
  user: { id: 1, username: 'aisyah', displayName: 'Aisyah Rahman', role: 'admin' },
  isAdmin: true,
}));
/** Opens the panel, as the rail and tab button do (nav/AppNav.tsx). */
function OpenAskEzy() {
  const { openPanel } = useAskEzy();
  return <Button onClick={() => openPanel()}>Ask Ezy</Button>;
}

/** The app's query client: Ask Ezy's Apply and Undo tell open pages to read the AI setup again. */
const queryClient = new QueryClient();

vi.mock('../auth/AuthProvider', () => ({ useAuth: () => auth }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

beforeAll(() => {
  Element.prototype.scrollIntoView ??= function () {};
  window.matchMedia ??= ((q: string) => ({
    matches: q.includes('min-width'),
    media: q,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
});

type Reply = { status?: number; events?: AskEzyEvent[]; json?: unknown; hang?: boolean };
let replies: Reply[];
let connected: boolean;
let readsPictures: boolean;
const sent: Array<{ url: string; body: unknown }> = [];

const stream = (events: AskEzyEvent[]) =>
  new Response(events.map((e) => JSON.stringify(e)).join('\n') + '\n', {
    headers: { 'content-type': 'application/x-ndjson' },
  });

beforeEach(() => {
  replies = [];
  connected = true;
  readsPictures = true;
  sent.length = 0;
  auth.isAdmin = true;
  auth.user.role = 'admin';
  (auth.user as { chatScope?: string }).chatScope = undefined;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      sent.push({ url, body });
      if (url === '/api/ask-ezy/status')
        return new Response(JSON.stringify({ connected, pictures: readsPictures }), {
          headers: { 'content-type': 'application/json' },
        });
      const next = replies.shift() ?? { events: [] };
      if (next.hang)
        return new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          ),
        );
      if (next.json !== undefined)
        return new Response(JSON.stringify(next.json), {
          status: next.status ?? 200,
          headers: { 'content-type': 'application/json' },
        });
      return stream(next.events ?? []);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const answer = (a: Partial<AskEzyAnswer>): AskEzyEvent => ({
  type: 'answer',
  answer: { text: 'Done.', blocks: [], steps: [], followUps: [], ...a },
});

function renderPanel() {
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <AskEzyProvider>
          <OpenAskEzy />
          <AskEzyPanel />
        </AskEzyProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
async function openAndAsk(user: ReturnType<typeof userEvent.setup>, question: string) {
  await user.click(screen.getByRole('button', { name: /ask ezy/i }));
  const box = await screen.findByRole('textbox');
  await user.type(box, `${question}{Enter}`);
}

describe('AskEzyPanel', () => {
  it('greets an admin with suggestions, streams what Ezy read, and shows every block', async () => {
    replies.push({
      events: [
        { type: 'step', key: 'get_stats', count: 1 },
        { type: 'step', key: 'list_chats', count: 3 },
        answer({
          text: 'A good week.',
          steps: [
            { key: 'get_stats', count: 1 },
            { key: 'list_chats', count: 3 },
          ],
          followUps: ['Why does the AI hand off chats?'],
          blocks: [
            {
              type: 'stats',
              items: [{ label: 'New conversations', value: '18', change: '+4', good: true }],
            },
            { type: 'bars', title: 'Hand-offs', rows: [{ label: 'Missing facts', count: 5 }] },
            {
              type: 'heatmap',
              title: 'Busy hours',
              hours: Array.from({ length: 7 }, (_, wd) =>
                Array.from({ length: 24 }, (_, h) => (wd === 5 && h === 12 ? 9 : 1)),
              ),
            },
            {
              type: 'chats',
              title: 'Waiting',
              chats: [
                {
                  jid: '601@s.whatsapp.net',
                  name: 'Priya',
                  preview: 'Order?',
                  wait: '42 min',
                  assignee: null,
                },
              ],
            },
            {
              type: 'customer',
              jid: '602@s.whatsapp.net',
              name: 'Farah Aziz',
              facts: ['4 messages'],
              points: ['Catering for 30.'],
              open: ['Deposit'],
              next: 'Confirm the deposit.',
            },
            {
              type: 'test',
              question: 'Ada hantar?',
              before: 'A human will help.',
              after: 'Ya, RM8.',
            },
          ],
        }),
      ],
    });
    const user = renderPanel();
    await user.click(screen.getByRole('button', { name: /ask ezy/i }));
    expect(await screen.findByText('Hi Aisyah, what do you want to know?')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Fix my knowledge and hand-off rules' }),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'How is my inbox this week?' }));
    const answerEl = await screen.findByTestId('ask-ezy-answer');
    expect(within(answerEl).getByText('A good week.')).toBeTruthy();
    expect(within(answerEl).getByTestId('ask-block-stats').textContent).toContain('18');
    expect(within(answerEl).getByTestId('ask-block-bars').textContent).toContain('Missing facts');
    expect(within(answerEl).getByTestId('ask-block-heatmap').textContent).toContain('Saturday');
    expect(within(answerEl).getByRole('link', { name: /Priya/ }).getAttribute('href')).toContain(
      '/chats/',
    );
    expect(within(answerEl).getByTestId('ask-block-customer').textContent).toContain(
      'Confirm the deposit.',
    );
    expect(within(answerEl).getByTestId('ask-block-test').textContent).toContain('Ya, RM8.');
    expect(within(answerEl).getByText('Ezy read: inbox statistics · 3 chats')).toBeTruthy();
    expect(sent.find((r) => r.url === '/api/ask-ezy')!.body).toEqual({
      question: 'How is my inbox this week?',
      history: [],
      chatJid: null,
    });
  });

  it('sends the earlier turns with a follow-up question', async () => {
    replies.push(
      { events: [answer({ text: 'First answer.' })] },
      { events: [answer({ text: 'Second.' })] },
    );
    const user = renderPanel();
    await openAndAsk(user, 'First question');
    await screen.findByText('First answer.');
    await user.type(screen.getByRole('textbox'), 'And then?{Enter}');
    await screen.findByText('Second.');
    const asks = sent.filter((r) => r.url === '/api/ask-ezy');
    expect((asks[1]!.body as { history: unknown }).history).toEqual([
      { role: 'user', text: 'First question' },
      { role: 'assistant', text: 'First answer.' },
    ]);
  });

  it('shows the setup first when no AI is connected, with the box off', async () => {
    connected = false;
    const user = renderPanel();
    await user.click(screen.getByRole('button', { name: /ask ezy/i }));
    expect(await screen.findByText('Connect an AI to use Ask Ezy')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open Settings → AI' }).getAttribute('href')).toBe(
      '/admin/settings/ai',
    );
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).disabled).toBe(true);
  });

  it('docks beside the page on a wide screen and gives the page its room back on close', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(min-width: 1280px)',
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    try {
      const user = renderPanel();
      await user.click(screen.getByRole('button', { name: /ask ezy/i }));
      await screen.findByTestId('ask-ezy-panel');
      expect(document.documentElement.dataset.askEzy).toBe('docked');
      await user.click(screen.getByRole('button', { name: 'Close Ask Ezy' }));
      await waitFor(() => expect(document.documentElement.dataset.askEzy).toBeUndefined());
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('tells a team member to ask their admin, without a settings link', async () => {
    connected = false;
    auth.isAdmin = false;
    auth.user.role = 'agent';
    const user = renderPanel();
    await user.click(screen.getByRole('button', { name: /ask ezy/i }));
    expect(await screen.findByText(/Ask them to connect one/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open Settings → AI' })).toBeNull();
  });

  it('explains a timeout and offers Try again and Edit question', async () => {
    replies.push({ events: [{ type: 'error', code: 'ai_timeout' }] });
    const user = renderPanel();
    await openAndAsk(user, 'A very long question');
    const error = await screen.findByTestId('ask-ezy-error');
    expect(error.textContent).toContain('Ezy took too long');
    await user.click(within(error).getByRole('button', { name: 'Edit question' }));
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('A very long question');
  });

  it('shows the setup message when the server says there is no connection', async () => {
    replies.push({ status: 409, json: { error: { code: 'ai_not_connected', message: 'x' } } });
    const user = renderPanel();
    await openAndAsk(user, 'Hi');
    expect((await screen.findByTestId('ask-ezy-error')).textContent).toContain(
      'Connect an AI to use Ask Ezy',
    );
  });

  it('stops a running question and keeps what was read', async () => {
    replies.push({ hang: true });
    const user = renderPanel();
    await openAndAsk(user, 'Slow one');
    await screen.findByTestId('ask-ezy-thinking');
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect((await screen.findByTestId('ask-ezy-stopped')).textContent).toContain(
      'Nothing was changed.',
    );
  });

  it('applies a change, undoes it, and explains a conflict with Ask again', async () => {
    const change = {
      type: 'change' as const,
      id: 'c1',
      agent: 'Aina',
      title: 'Delivery to Bayan Lepas',
      target: 'context_text' as const,
      itemName: 'Delivery areas',
      added: 1,
      removed: 0,
      before: 'George Town.',
      after: 'George Town.\nBayan Lepas: RM8.',
      reason: '4 customers asked.',
      status: 'proposed' as const,
    };
    replies.push(
      { events: [answer({ text: 'One change.', blocks: [change] })] },
      { json: { status: 'applied', version: 14 } },
      { json: { status: 'proposed' } },
      { status: 409, json: { error: { code: 'setup_changed', message: 'changed' } } },
      { events: [answer({ text: 'Asked again.' })] },
    );
    const user = renderPanel();
    queryClient.setQueryData(['ai-agent', 3], { open: true });
    queryClient.setQueryData(['ai-document', 3, 9], { open: true });
    await openAndAsk(user, 'Fix my knowledge');
    const card = await screen.findByTestId('ask-block-change-c1');
    expect(card.textContent).toContain('Adds 1 line · Business context · Delivery areas · Aina');
    expect(card.textContent).toContain('+ Added');
    await user.click(within(card).getByRole('button', { name: 'Apply' }));
    expect(
      await within(card).findByText(
        'Applied to Aina’s setup. Undo stays here until you start over.',
      ),
    ).toBeTruthy();
    // The Apply button is gone: focus stays on this card's title, not the top of the page.
    expect(document.activeElement).toBe(within(card).getByRole('heading', { level: 3 }));
    expect(sent.at(-1)!.url).toBe('/api/ask-ezy/changes/c1/apply');
    // An open agent page reads the saved setup again (it showed the old text before).
    expect(queryClient.getQueryState(['ai-agent', 3])?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(['ai-document', 3, 9])?.isInvalidated).toBe(true);
    queryClient.setQueryData(['ai-agent', 3], { stale: false });
    await user.click(within(card).getByRole('button', { name: 'Undo' }));
    await within(card).findByRole('button', { name: 'Apply' });
    // Undo also changes the saved setup.
    expect(queryClient.getQueryState(['ai-agent', 3])?.isInvalidated).toBe(true);
    await user.click(within(card).getByRole('button', { name: 'Apply' }));
    expect(await within(card).findByText('Not applied')).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Apply' })).toBeNull();
    await user.click(within(card).getByRole('button', { name: 'Ask again' }));
    expect(await screen.findByText('Asked again.')).toBeTruthy();
  });

  it('asks before a new conversation clears change cards', async () => {
    replies.push({
      events: [
        answer({
          text: 'One change.',
          blocks: [
            {
              type: 'change',
              id: 'c2',
              agent: 'Aina',
              title: 'Rule',
              target: 'handoff_rules',
              itemName: null,
              added: 1,
              removed: 0,
              before: 'A',
              after: 'A\nB',
              reason: 'Late orders.',
              status: 'proposed',
            },
          ],
        }),
      ],
    });
    const user = renderPanel();
    await openAndAsk(user, 'Fix rules');
    await screen.findByTestId('ask-block-change-c2');
    await user.click(screen.getByRole('button', { name: /start over/i }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Keep this conversation' }));
    expect(screen.getByTestId('ask-block-change-c2')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /start over/i }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Start over' }),
    );
    await waitFor(() => expect(screen.queryByTestId('ask-block-change-c2')).toBeNull());
  });

  it('copies an answer as plain text with its blocks, and says when copying fails', async () => {
    const writeText = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('no'));
    replies.push({
      events: [
        answer({
          text: 'Your week.',
          blocks: [
            {
              type: 'stats',
              items: [
                { label: 'New conversations', value: '18', change: '+4', good: true },
                { label: 'Hand-offs', value: '9' },
              ],
            },
            {
              type: 'bars',
              title: 'Hand-offs by reason',
              rows: [{ label: 'Missing facts', count: 5 }],
            },
            {
              type: 'heatmap',
              title: 'Busy hours',
              finding: 'Saturday noon is busiest.',
              hours: Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 1)),
            },
            {
              type: 'chats',
              title: 'Waiting',
              chats: [
                {
                  jid: '601@s.whatsapp.net',
                  name: 'Priya',
                  preview: 'Order?',
                  wait: '42 min',
                  assignee: null,
                },
              ],
            },
            {
              type: 'customer',
              jid: '602@s.whatsapp.net',
              name: 'Farah Aziz',
              facts: [],
              points: ['Catering for 30.'],
              open: [],
              next: 'Confirm the deposit.',
            },
          ],
        }),
      ],
    });
    const user = renderPanel();
    // userEvent.setup() installs its own clipboard: replace it after setup.
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await openAndAsk(user, 'How is my week?');
    await screen.findByTestId('ask-block-stats');
    await user.click(screen.getByRole('button', { name: 'Copy answer' }));
    expect(writeText).toHaveBeenCalledWith(
      [
        'Your week.',
        'New conversations: 18 (+4)',
        'Hand-offs: 9',
        'Hand-offs by reason',
        '- Missing facts: 5',
        'Saturday noon is busiest.',
        'Waiting',
        '- Priya (42 min): Order?',
        'Farah Aziz',
        '- Catering for 30.',
        'Next: Confirm the deposit.',
      ].join('\n'),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Copied'));
    await user.click(screen.getByRole('button', { name: 'Copy answer' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Could not copy. Select the text instead.'),
    );
  });

  it('applies both suggested changes with one button', async () => {
    const change = (id: string, title: string) => ({
      type: 'change' as const,
      id,
      agent: 'Aina',
      title,
      target: 'handoff_rules' as const,
      itemName: null,
      added: 1,
      removed: 0,
      before: 'Old rule.',
      after: `Old rule.\n${title}.`,
      reason: 'Seen in hand-offs.',
      status: 'proposed' as const,
    });
    replies.push(
      {
        events: [
          answer({
            text: 'Two changes.',
            blocks: [change('c1', 'Late orders'), change('c2', 'Refunds')],
          }),
        ],
      },
      { json: { status: 'applied', version: 3 } },
      { json: { status: 'applied', version: 4 } },
    );
    const user = renderPanel();
    await openAndAsk(user, 'Fix my hand-off rules');
    await user.click(await screen.findByTestId('ask-ezy-apply-all'));
    await waitFor(() =>
      expect(sent.map((s) => s.url).filter((u) => u.includes('/changes/'))).toEqual([
        '/api/ask-ezy/changes/c1/apply',
        '/api/ask-ezy/changes/c2/apply',
      ]),
    );
    await waitFor(() => expect(screen.queryByTestId('ask-ezy-apply-all')).toBeNull());
  });

  it('explains too many questions and an unavailable AI, with Settings for an admin', async () => {
    replies.push(
      { status: 429, json: { error: { code: 'rate_limited', message: 'slow down' } } },
      { status: 503, json: { error: { code: 'ai_unavailable', message: 'down' } } },
    );
    const user = renderPanel();
    await openAndAsk(user, 'First');
    expect(await screen.findByText('Too many questions')).toBeTruthy();
    // The Send button asks too, not only Enter.
    await user.type(screen.getByRole('textbox'), 'Second');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Ezy could not answer this time')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Check Settings → AI' }).getAttribute('href')).toBe(
      '/admin/settings/ai',
    );
    expect(
      sent
        .filter((s) => s.url === '/api/ask-ezy')
        .map((s) => (s.body as { question: string }).question),
    ).toEqual(['First', 'Second']);
  });
});

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const pngFile = (name = 'shot.png') =>
  new File([new Uint8Array([...PNG, 1, 2, 3, 4])], name, { type: 'image/png' });
const pngBase64 = btoa(String.fromCharCode(...PNG, 1, 2, 3, 4));
const pick = (files: File[]) =>
  fireEvent.change(screen.getByTestId('ask-ezy-picture-input'), { target: { files } });
type Sent = {
  question: string;
  pictures?: Array<{ base64: string }>;
  history: Array<{ text: string }>;
};
const askBodies = () => sent.filter((x) => x.url === '/api/ask-ezy').map((x) => x.body as Sent);

describe('AskEzyPanel pictures (design ask-ezy-image)', () => {
  it('adds up to 2 pictures, removes one, sends them with the question only, and notes them in history', async () => {
    replies.push({ events: [answer({ text: 'It handed over a discount.' })] });
    replies.push({ events: [answer({ text: 'Twice this week.' })] });
    const user = renderPanel();
    await user.click(screen.getByRole('button', { name: /ask ezy/i }));
    expect(await screen.findByText(/You can also add a screenshot/)).toBeTruthy();
    pick([pngFile('a.png')]);
    expect(await screen.findByText('1 of 2')).toBeTruthy();
    pick([pngFile('b.png'), pngFile('c.png')]);
    expect(await screen.findByText('You can add up to 2 pictures to one question.')).toBeTruthy();
    expect(screen.getByText('2 of 2')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Remove picture 2' }));
    expect(screen.getByText('1 of 2')).toBeTruthy();
    expect(screen.queryByTestId('ask-ezy-picture-error')).toBeNull();
    pick([pngFile('d.png')]);
    await screen.findByText('2 of 2');
    const box = screen.getByRole('textbox');
    await user.type(box, 'What made this trigger?{Enter}');
    expect(await screen.findByText('It handed over a discount.')).toBeTruthy();
    expect(askBodies()[0]).toMatchObject({
      question: 'What made this trigger?',
      pictures: [{ base64: pngBase64 }, { base64: pngBase64 }],
    });
    expect(
      within(screen.getByTestId('ask-ezy-question-pictures')).getAllByRole('button'),
    ).toHaveLength(2);
    expect(screen.queryByTestId('ask-ezy-pictures')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open picture 1' }));
    expect(await screen.findByRole('dialog', { name: 'Picture' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await user.type(screen.getByRole('textbox'), 'How often?{Enter}');
    await screen.findByText('Twice this week.');
    expect(askBodies()[1]!.pictures).toBeUndefined();
    expect(askBodies()[1]!.history[0]!.text).toBe(
      'What made this trigger?\n[2 picture(s) were attached to this question; not sent again]',
    );
  });

  it('sends a picture without words with the default question, from a paste', async () => {
    replies.push({ events: [answer({ text: 'A chat screen.' })] });
    const user = renderPanel();
    await user.click(screen.getByRole('button', { name: /ask ezy/i }));
    const box = await screen.findByRole('textbox');
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.paste(box, { clipboardData: { files: [pngFile()] } });
    await screen.findByText('1 of 2');
    expect(box.getAttribute('placeholder')).toMatch(/Ask about this picture/);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('A chat screen.');
    expect(askBodies()[0]!.question).toBe('What does this show?');
    expect(screen.getByText('What does this show?')).toBeTruthy();
  });

  it('adds a dropped picture and refuses a wrong type and a file that is too large', async () => {
    const user = renderPanel();
    await user.click(screen.getByRole('button', { name: /ask ezy/i }));
    await screen.findByRole('textbox');
    const form = screen.getByTestId('ask-ezy-picture-input').closest('form')!;
    fireEvent.dragOver(form, { dataTransfer: { types: ['Files'], files: [] } });
    expect(screen.getByText('Drop the picture to add it')).toBeTruthy();
    fireEvent.drop(form, { dataTransfer: { types: ['Files'], files: [pngFile()] } });
    await screen.findByText('1 of 2');
    expect(screen.queryByText('Drop the picture to add it')).toBeNull();
    pick([new File([new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0])], 'x.gif')]);
    expect(await screen.findByText(/not a picture Ezy can read/)).toBeTruthy();
    const big = pngFile('big.png');
    Object.defineProperty(big, 'size', { value: 21 * 1024 * 1024 });
    pick([big]);
    expect(await screen.findByText(/This picture is too large/)).toBeTruthy();
    expect(screen.getByText('1 of 2')).toBeTruthy();
  });

  it('says first when the AI connection cannot read pictures, with AI models for an admin', async () => {
    readsPictures = false;
    const user = renderPanel();
    await user.click(screen.getByRole('button', { name: /ask ezy/i }));
    const box = await screen.findByRole('textbox');
    await waitFor(() => expect(sent.some((x) => x.url === '/api/ask-ezy/status')).toBe(true));
    await user.click(screen.getByRole('button', { name: 'Add a picture' }));
    const note = await screen.findByTestId('ask-ezy-pictures-unavailable');
    expect(within(note).getByRole('link', { name: 'Open AI models' })).toBeTruthy();
    await user.click(within(note).getByRole('button', { name: 'OK' }));
    expect(screen.queryByTestId('ask-ezy-pictures-unavailable')).toBeNull();
    fireEvent.paste(box, { clipboardData: { files: [pngFile()] } });
    expect(await screen.findByTestId('ask-ezy-pictures-unavailable')).toBeTruthy();
    expect(screen.queryByTestId('ask-ezy-pictures')).toBeNull();
  });

  it('keeps 2 pictures from two quick pastes and frees the extra', async () => {
    const url = URL as unknown as Record<string, unknown>;
    const saved = { create: url.createObjectURL, revoke: url.revokeObjectURL };
    let n = 0;
    const revoked: string[] = [];
    url.createObjectURL = () => `blob:${++n}`;
    url.revokeObjectURL = (u: string) => revoked.push(u);
    try {
      const user = renderPanel();
      await user.click(screen.getByRole('button', { name: /ask ezy/i }));
      const box = await screen.findByRole('textbox');
      fireEvent.paste(box, { clipboardData: { files: [pngFile('a.png'), pngFile('b.png')] } });
      fireEvent.paste(box, { clipboardData: { files: [pngFile('c.png')] } });
      expect(await screen.findByText('You can add up to 2 pictures to one question.')).toBeTruthy();
      expect(screen.getByText('2 of 2')).toBeTruthy();
      expect(
        screen.getAllByRole('img').filter((i) => i.getAttribute('src')?.startsWith('blob:')),
      ).toHaveLength(2);
      expect(revoked).toEqual(['blob:3']);
    } finally {
      url.createObjectURL = saved.create;
      url.revokeObjectURL = saved.revoke;
    }
  });

  it('offers to ask without the picture when the server refuses it', async () => {
    auth.isAdmin = false;
    auth.user.role = 'agent';
    replies.push({ status: 409, json: { error: { code: 'pictures_unavailable', message: 'x' } } });
    replies.push({ events: [answer({ text: 'Answered in words.' })] });
    const user = renderPanel();
    await user.click(screen.getByRole('button', { name: /ask ezy/i }));
    await screen.findByRole('textbox');
    pick([pngFile()]);
    await screen.findByText('1 of 2');
    await user.type(screen.getByRole('textbox'), 'Why?{Enter}');
    const error = await screen.findByTestId('ask-ezy-error');
    expect(within(error).getByText(/Describe what you see in words/)).toBeTruthy();
    expect(within(error).queryByRole('link', { name: 'Open AI models' })).toBeNull();
    await user.click(within(error).getByRole('button', { name: 'Ask without the picture' }));
    await screen.findByText('Answered in words.');
    expect(askBodies()[1]).toMatchObject({ question: 'Why?' });
    expect(askBodies()[1]!.pictures).toBeUndefined();
    // Not sticky: pictures stay on for the next question.
    await user.click(screen.getByRole('button', { name: 'Add a picture' }));
    expect(screen.queryByTestId('ask-ezy-pictures-unavailable')).toBeNull();
    pick([pngFile()]);
    expect(await screen.findByText('1 of 2')).toBeTruthy();
  });

  it('explains a picture the server finds too large or unreadable', async () => {
    replies.push({ status: 413, json: { error: { code: 'picture_too_large', message: 'x' } } });
    replies.push({ status: 415, json: { error: { code: 'picture_type', message: 'x' } } });
    const user = renderPanel();
    await openAndAsk(user, 'One');
    expect(await screen.findByText('The picture is too large')).toBeTruthy();
    await user.type(screen.getByRole('textbox'), 'Two{Enter}');
    expect(await screen.findByText('Ezy can’t read this file')).toBeTruthy();
  });
});
