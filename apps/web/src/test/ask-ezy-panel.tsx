import { vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { AskEzyAnswer, AskEzyEvent } from '@ezychat/shared';
import { Button } from '@/components/ui/button';
import { AskEzyProvider, useAskEzy } from '@/askezy/AskEzyContext';
import { AskEzyPanel } from '@/askezy/AskEzyPanel';

/**
 * Shared set-up of the Ask Ezy card tests (`askezy/AskEzySetup.test.tsx`, `askezy/AskEzyGroupAgent.test.tsx`):
 * the panel in a page, a fake `fetch` that answers from a queue, and the helpers that open the panel and ask.
 * The `vi.mock` calls stay in each test file.
 */

const OPEN_LABEL = 'Ask Ezy';

/** Opens the panel, as the rail and tab button do (nav/AppNav.tsx). */
function OpenAskEzy() {
  const { openPanel } = useAskEzy();
  return <Button onClick={() => openPanel()}>{OPEN_LABEL}</Button>;
}

/** `beforeAll(stubBrowser)`: what jsdom lacks and the panel needs. */
export function stubBrowser(): void {
  Element.prototype.scrollIntoView ??= function () {};
  window.matchMedia ??= ((q: string) => ({
    matches: q.includes('min-width'),
    media: q,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
}

/** One answer of the fake server: a stream of events, or JSON with a status; `wait` holds it back. */
export type Reply = {
  status?: number;
  events?: AskEzyEvent[];
  json?: unknown;
  wait?: Promise<void>;
};

/** The answers the fake server gives next, in order. */
export const replies: Reply[] = [];
/** Every request the page made. */
export const sent: Array<{ url: string; body: unknown }> = [];

/** `beforeEach(stubAskEzyFetch)`: empties both lists and installs the fake `fetch`. */
export function stubAskEzyFetch(): void {
  replies.length = 0;
  sent.length = 0;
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
}

/** `afterEach(unmountPanel)`. */
export function unmountPanel(): void {
  cleanup();
  vi.unstubAllGlobals();
}

/** An `answer` event maker with the file's usual answer text. */
export const answerWith =
  (text: string) =>
  (a: Partial<AskEzyAnswer>): AskEzyEvent => ({
    type: 'answer',
    answer: { text, blocks: [], steps: [], followUps: [], ...a },
  });

/** Renders the page, opens the panel and waits for its box. */
export async function openPanel() {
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

/** Opens the panel and sends one question. */
export async function startQuestion(question: string) {
  const user = await openPanel();
  await user.type(screen.getByRole('textbox'), `${question}{Enter}`);
  return user;
}
