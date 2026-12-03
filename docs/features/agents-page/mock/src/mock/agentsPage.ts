// Proposed (agents-page), mock only: which demo list the Agents page and the Members page show, so every state
// can be reviewed without deleting the seeded demo. The address sets it too (`?agents=many|none|limit|saved`,
// `?people=you|team`), which the screenshot script uses. The app reads the real agents and members instead.
import { useSyncExternalStore } from 'react';
import { addDemoAgents, removeDemoAgents, type MockAgent } from './agents';

/** saved: the agents of this browser's demo; many: plus three more; limit: the same, at the limit; none: no agent. */
export type AgentsDemo = 'saved' | 'many' | 'limit' | 'none';
export type PeopleDemo = 'team' | 'you';
export const AGENTS_DEMOS: readonly AgentsDemo[] = ['saved', 'many', 'limit', 'none'];

const KEY = 'mock.agentsPage.v1';
const DAY = 24 * 60 * 60 * 1000;
const seedTime = Date.UTC(2026, 10, 2, 9, 0);

/** What an agent answers, as `AiAgentSummary.answerDirect` and `groupCount` give it in the app. */
export interface AgentReach {
  direct: boolean;
  groups: number;
}

const demoItem = (id: string, name: string, text: string) => ({
  id,
  kind: 'text' as const,
  name,
  text,
  size: text.length,
  internal: false,
  createdAt: seedTime,
});

/** Three more agents for the long list: one for groups only, one with a long name, one with no business context. */
export const DEMO_AGENTS: readonly MockAgent[] = [
  {
    id: 'demo-staff',
    name: 'Staff Helper',
    preset: 'custom',
    instructions: 'Answer staff questions about shifts and stock in the staff group.',
    handoffRules: '- A staff member asks for leave or a pay change',
    enabled: true,
    inboxId: 'main',
    createdAt: seedTime,
    items: [
      demoItem('demo-staff-1', 'Shift rules', 'Morning shift 7am–3pm. Evening shift 3pm–11pm.'),
    ],
  },
  {
    id: 'demo-long',
    name: 'Kopi Apong Wholesale and Corporate Catering Orders Assistant for Penang and Kedah',
    preset: 'sales',
    instructions: 'Answer wholesale and corporate catering questions.',
    handoffRules: '- The customer asks for a custom price',
    enabled: false,
    inboxId: 'catering',
    createdAt: seedTime + 5 * DAY,
    items: [
      demoItem('demo-long-1', 'Wholesale prices', 'Kopi O beans 1 kg RM38. Minimum order 10 kg.'),
    ],
  },
  {
    id: 'demo-claims',
    name: 'Claims',
    preset: 'custom',
    instructions: 'Record staff claims sent in the claims group.',
    handoffRules: '- A claim above RM500',
    enabled: false,
    inboxId: null,
    createdAt: seedTime + 9 * DAY,
    items: [],
  },
];

/** Demo agents: what they answer. Other agents read the groups stand-in (`mock/groups.ts`). */
export const DEMO_REACH: Readonly<Record<string, AgentReach>> = {
  'demo-staff': { direct: false, groups: 2 },
  'demo-long': { direct: true, groups: 1 },
  'demo-claims': { direct: false, groups: 0 },
};

/**
 * Open question 1 (design.md): where Agents is on a phone. settings: a row of the Settings list, 4 tabs as today;
 * tab: a 5th bottom tab (Chats, Reports, Ask Ezy, Agents, Settings) and no row in the Settings list.
 */
export type PhoneDemo = 'settings' | 'tab';

interface State {
  agents: AgentsDemo;
  people: PeopleDemo;
  phone: PhoneDemo;
}

const isAgentsDemo = (v: unknown): v is AgentsDemo =>
  typeof v === 'string' && (AGENTS_DEMOS as readonly string[]).includes(v);

function load(): State {
  let next: State = { agents: 'saved', people: 'team', phone: 'settings' };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<State> | null;
    if (raw) {
      next = {
        agents: isAgentsDemo(raw.agents) ? raw.agents : 'saved',
        people: raw.people === 'you' ? 'you' : 'team',
        phone: raw.phone === 'tab' ? 'tab' : 'settings',
      };
    }
    const params = new URLSearchParams(window.location.search);
    const agents = params.get('agents');
    const people = params.get('people');
    const phone = params.get('phone');
    if (isAgentsDemo(agents)) next = { ...next, agents };
    if (people === 'you' || people === 'team') next = { ...next, people };
    if (phone === 'tab' || phone === 'settings') next = { ...next, phone };
  } catch {
    /* storage unavailable: the default demo */
  }
  return next;
}

let state: State = load();
const listeners = new Set<() => void>();

function apply(next: State) {
  state = next;
  // The extra agents are real mock agents, so their pages open; they exist only in the long lists.
  if (next.agents === 'many' || next.agents === 'limit') addDemoAgents(DEMO_AGENTS);
  else removeDemoAgents(DEMO_AGENTS.map((a) => a.id));
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable: keep it for this page */
  }
  for (const l of listeners) l();
}
apply(state);

export const setAgentsDemo = (agents: AgentsDemo) => apply({ ...state, agents });
export const setPeopleDemo = (people: PeopleDemo) => apply({ ...state, people });
export const setPhoneDemo = (phone: PhoneDemo) => apply({ ...state, phone });

/** True in the "Agents tab" phone variant. */
export const useAgentsPhoneTab = () => useAgentsPageDemo().phone === 'tab';

export function useAgentsPageDemo(): State {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

/** The most agents this demo allows (the app: `maxAgents` from the server; Lite 1). */
export function demoMaxAgents(lite: boolean, demo: AgentsDemo, shown: number): number {
  if (lite) return 1;
  return demo === 'limit' ? shown : 10;
}
