// Proposed (whatsapp-polls), mock only: each agent's Polls switch, kept in this browser (localStorage) like the
// mock agents. Production: `ai_agents.send_polls` through PUT /api/ai/agents/:agentId/polls; off for every agent.
import { useSyncExternalStore } from 'react';

const KEY = 'mock.whatsapp-polls.agents';
let state: Record<string, boolean> = load();
const listeners = new Set<() => void>();

function load(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as Record<string, boolean>;
  } catch {
    // Private window or blocked storage: every agent starts switched off.
  }
  return {};
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAgentPolls(agentId: string): boolean {
  return useSyncExternalStore(subscribe, () => state)[agentId] ?? false;
}

export function setAgentPolls(agentId: string, enabled: boolean) {
  state = { ...state, [agentId]: enabled };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Storage blocked: keep the change for this page only.
  }
  for (const l of listeners) l();
}
