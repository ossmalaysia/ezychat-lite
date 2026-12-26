import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AgentPollsCard } from './AgentPollsCard';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), {
    status: code,
    headers: { 'content-type': 'application/json' },
  });

const status = (sendPolls: boolean) => ({
  agent: {
    id: 3,
    userId: 9,
    displayName: 'Mei',
    enabled: true,
    preset: 'sales',
    inboxId: 1,
    documentCount: 1,
    sendPolls,
    pollsAvailable: true,
  },
  settings: { displayName: 'Mei', enabled: true, mode: 'api', model: '', instructions: '' },
  documents: [],
});

function renderCard(enabled: boolean, { fail = false, available = true } = {}) {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method: init?.method ?? 'GET', body });
      if (fail) return json({ error: { code: 'internal', message: 'Boom' } }, 500);
      return json(status((body as { enabled: boolean }).enabled));
    }),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <AgentPollsCard agentId={3} name="Mei" enabled={enabled} available={available} />
    </QueryClientProvider>,
  );
  return { calls, qc };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const pollSwitch = () => screen.getByRole<HTMLButtonElement>('switch', { name: 'Send polls' });

describe('AgentPollsCard', () => {
  it('is off by default and shows no example', () => {
    renderCard(false);
    expect(pollSwitch().getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText('Mei sends no polls.')).toBeTruthy();
    expect(screen.queryByText('Example for the instructions:')).toBeNull();
  });

  it('saves the switch at once and caches the saved agent', async () => {
    const { calls, qc } = renderCard(false);
    await userEvent.click(pollSwitch());
    await waitFor(() =>
      expect(calls).toEqual([
        { url: '/api/ai/agents/3/polls', method: 'PUT', body: { enabled: true } },
      ]),
    );
    await waitFor(() =>
      expect(
        qc.getQueryData<{ agent: { sendPolls: boolean } }>(['ai-agent', 3])?.agent.sendPolls,
      ).toBe(true),
    );
  });

  it('says that the instructions decide, with an example, when on', () => {
    renderCard(true);
    expect(pollSwitch().getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/sends a poll when its instructions say so/)).toBeTruthy();
    expect(screen.getByText('Example for the instructions:')).toBeTruthy();
  });

  it('is off and greyed out on a number without polls, whatever was saved', () => {
    renderCard(true, { available: false });
    expect(pollSwitch().disabled).toBe(true);
    expect(pollSwitch().getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText('WhatsApp Business API numbers have no polls.')).toBeTruthy();
  });

  it('says when the switch could not be saved', async () => {
    renderCard(false, { fail: true });
    await userEvent.click(pollSwitch());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't save. Try again."));
  });
});
