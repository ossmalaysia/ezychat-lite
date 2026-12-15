// "Can manage AI agents" (docs/manage-ai-agents.md): the member's own AI agent pages at /ai-agents.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ManagedAgents } from './ManagedAgents';

const auth = vi.hoisted(() => ({
  user: { role: 'agent', canManageAi: true } as { role: string; canManageAi?: boolean },
  isAdmin: false,
  isLoading: false,
}));
vi.mock('../auth/AuthProvider', () => ({ useAuth: () => auth }));
// The agent page itself has its own tests; here only which page opens.
vi.mock('../admin/AiMemberPage', () => ({
  AiMemberPage: ({ manager }: { manager?: boolean }) => (
    <h1>{manager ? 'Agent page (member)' : 'Agent page (admin)'}</h1>
  ),
}));

const agent = (id: number, displayName: string, inboxId: number, enabled = false) => ({
  id,
  userId: 10 + id,
  displayName,
  enabled,
  preset: 'sales',
  inboxId,
  documentCount: 0,
  answerDirect: true,
  groupCount: 0,
});
let agents: ReturnType<typeof agent>[] = [];

function json(data: unknown) {
  return new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
}
function Location() {
  return <output data-testid="location">{useLocation().pathname}</output>;
}
function setup(path: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/ai/agents') return json({ agents, maxAgents: 3 });
      if (url === '/api/inboxes')
        return json({
          inboxes: [
            {
              id: 2,
              name: 'Key accounts',
              tone: 'primary',
              number: null,
              status: { state: 'open' },
              removed: false,
              aiAgentId: 5,
            },
          ],
          maxInboxes: 3,
          canAdd: false,
        });
      return new Response('{}', { status: 404 });
    }),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/ai-agents/*" element={<ManagedAgents />} />
          <Route path="/admin/members" element={<h1>Members</h1>} />
          <Route path="/" element={<h1>Chats</h1>} />
        </Routes>
        <Location />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  auth.user = { role: 'agent', canManageAi: true };
  auth.isAdmin = false;
  auth.isLoading = false;
  agents = [agent(5, 'Key accounts helper', 2, true)];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the member AI agent pages', () => {
  it('lists the agents of their inboxes, each opening its page', async () => {
    setup('/ai-agents');
    expect(await screen.findByRole('heading', { name: 'AI agents' })).toBeTruthy();
    const link = await screen.findByRole('link', { name: /Key accounts helper/ });
    expect(link.getAttribute('href')).toBe('/ai-agents/5');
    expect(screen.getByText('On')).toBeTruthy();
  });

  it('says when an admin has not added an agent to their inboxes yet', async () => {
    agents = [];
    setup('/ai-agents');
    expect(await screen.findByText('No AI agents yet')).toBeTruthy();
  });

  it('opens one agent in member mode, and sends a bad id back to the list', async () => {
    setup('/ai-agents/5');
    expect(await screen.findByRole('heading', { name: 'Agent page (member)' })).toBeTruthy();
    cleanup();
    setup('/ai-agents/abc');
    expect((await screen.findByTestId('location')).textContent).toBe('/ai-agents');
  });

  it('sends an admin to Members and anyone without the tick to the chats', async () => {
    auth.user = { role: 'admin' };
    auth.isAdmin = true;
    setup('/ai-agents/5');
    expect((await screen.findByTestId('location')).textContent).toBe('/admin/members');
    cleanup();
    auth.user = { role: 'agent' };
    auth.isAdmin = false;
    setup('/ai-agents');
    expect((await screen.findByTestId('location')).textContent).toBe('/');
  });
});
