// Proposed (ask-ezy-group-agent), mock only: Ask Ezy sets up an AI agent for one WhatsApp group. This file is the
// stand-in for the server: the scripted conversation (one question per missing detail), the held proposal
// (30 minutes), and Apply / Undo with their refusals. No model is called and nothing leaves this browser.
// Production: tool `propose_group_agent` on the setup turn, block `group_agent_proposal`, and
// `POST /api/ask-ezy/changes/:id/:action` (design.md, "Server and contract").
import { useSyncExternalStore } from 'react';
import type { AskEzyAnswer, AskEzyStep } from '@ezychat/shared';
import { addItem, createAgent, deleteAgent, type MockAgent } from './agents';

export type GroupAgentScenario =
  'normal' | 'limit' | 'lite_first' | 'expired' | 'group_taken' | 'undo_changed' | 'slow';

export const GROUP_AGENT_SCENARIOS: readonly GroupAgentScenario[] = [
  'normal',
  'slow',
  'limit',
  'lite_first',
  'expired',
  'group_taken',
  'undo_changed',
];

/** The proposed block (design.md §7): filled by the server from the held proposal, never by the model. */
export interface GroupAgentCard {
  type: 'group_agent_proposal';
  id: string;
  status: 'proposed' | 'applied' | 'discarded';
  name: string;
  /** The role text exactly as the admin wrote it. */
  instructions: string;
  handoffRules: string | null;
  /** Business context text items to add: name, first lines, size. */
  items: Array<{ name: string; preview: string; characters: number }>;
  inboxName: string;
  inboxNumber: string | null;
  groupName: string;
  groupMembers: number | null;
  /** "Reads every message". */
  listen: boolean;
  /** False where the edition keeps its only agent (Lite): no Undo. */
  removable: boolean;
}

/** What the agent page shows for an agent made this way (production: `ai_agents` + `ai_group_chats`). */
export interface GroupSetup {
  inboxId: string;
  answerDirect: boolean;
  answerGroups: boolean;
  groups: Array<{
    jid: string;
    name: string;
    size: number | null;
    listen: boolean;
    real: boolean;
  }>;
  /** Mock only: the Lite view with no agent yet shows this agent as its only one. */
  liteFirst: boolean;
}

interface DemoGroup {
  jid: string;
  name: string;
  size: number | null;
  inboxId: string;
  /** The AI agent that already has this group. */
  agent: string | null;
  real: boolean;
}

interface Facts {
  admin: boolean;
  lite: boolean;
  agents: Array<Pick<MockAgent, 'id' | 'name' | 'enabled' | 'instructions' | 'handoffRules'>>;
  maxAgents: number;
  inboxes: Array<{ id: string; name: string; number: string; groups: boolean }>;
  groups: DemoGroup[];
}

interface Held {
  card: GroupAgentCard;
  inboxId: string;
  group: DemoGroup;
  itemTexts: Array<{ name: string; text: string }>;
  createdAt: number;
  agentId?: string;
  snapshot?: string;
}

export interface CardState {
  status: GroupAgentCard['status'];
  busy: boolean;
  error: string | null;
  /** Undo ran: the card is a proposal again. */
  undone: boolean;
  agentId?: string;
}

interface Flow {
  active: boolean;
  inboxId: string | null;
  group: DemoGroup | null;
  instructions: string | null;
  handoffRules: string | null;
  items: Array<{ name: string; text: string }>;
  name: string | null;
  listen: boolean;
  lastCard: string | null;
  /** The limit refusal offered the existing agents: the next message picks one. */
  offered: boolean;
  /** Ezy asked for another name: the next message is the name. */
  askedName: boolean;
}

const SCENARIO_KEY = 'mock.askEzyGroupAgent.scenario.v1';
const SETUP_KEY = 'mock.askEzyGroupAgent.setups.v1';
const HELD_MS = 30 * 60 * 1000;
const GENERIC_NAME =
  /^(?:the\s+)?(?:new\s+)?(?:ai\s+)?(?:agent|assistant|bot|helper|ai|group agent)$/i;

/** Demo groups of the second number (the first number's groups come from the mock server). */
const CATERING_GROUPS: DemoGroup[] = [
  {
    jid: '120363025559001@g.us',
    name: 'Catering kitchen team',
    size: 8,
    inboxId: 'catering',
    agent: null,
    real: false,
  },
  {
    jid: '120363025559002@g.us',
    name: 'Wedding orders 2027',
    size: 5,
    inboxId: 'catering',
    agent: null,
    real: false,
  },
];

const emptyFlow = (): Flow => ({
  active: false,
  inboxId: null,
  group: null,
  instructions: null,
  handoffRules: null,
  items: [],
  name: null,
  listen: true,
  lastCard: null,
  offered: false,
  askedName: false,
});

let facts: Facts = { admin: false, lite: false, agents: [], maxAgents: 1, inboxes: [], groups: [] };
let flow = emptyFlow();
const held = new Map<string, Held>();
const cardStates = new Map<string, CardState>();
let setups: Record<string, GroupSetup> = read(SETUP_KEY, {});
let scenario: GroupAgentScenario = read(SCENARIO_KEY, 'normal');
const listeners = new Set<() => void>();
let version = 0;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw) as T;
  } catch {
    // Private window or blocked storage: start from the default.
  }
  return fallback;
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage blocked: keep the change for this page only.
  }
}
function changed() {
  version += 1;
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const useVersion = () => useSyncExternalStore(subscribe, () => version);

/** The panel tells the stand-in what the "server" knows (agents, numbers, groups, edition). */
export function setGroupAgentFacts(next: Omit<Facts, 'groups'> & { groups: DemoGroup[] }) {
  facts = next;
}
export const demoGroupsOf = (
  rows: Array<{ jid: string; name: string; size: number | null }>,
  firstInboxId: string | null,
  firstAgent: string | null,
): DemoGroup[] => [
  ...rows.map((g) => ({
    jid: g.jid,
    name: g.name,
    size: g.size,
    inboxId: firstInboxId ?? 'main',
    // Demo rule: Kopi Lovers Club already has the agent of the first number.
    agent: g.name === 'Kopi Lovers Club' ? firstAgent : null,
    real: true,
  })),
  ...CATERING_GROUPS,
];

export function useGroupAgentScenario(): GroupAgentScenario {
  useVersion();
  return scenario;
}
export function setGroupAgentScenario(next: GroupAgentScenario) {
  scenario = next;
  write(SCENARIO_KEY, next);
  changed();
}

export function useGroupSetup(agentId: string | undefined): GroupSetup | undefined {
  useVersion();
  return agentId ? setups[agentId] : undefined;
}
export function useGroupSetups(): Record<string, GroupSetup> {
  useVersion();
  return setups;
}
export function updateGroupSetup(agentId: string, patch: Partial<GroupSetup>) {
  const current = setups[agentId];
  if (!current) return;
  setups = { ...setups, [agentId]: { ...current, ...patch } };
  write(SETUP_KEY, setups);
  changed();
}

export function useCardState(card: GroupAgentCard): CardState {
  useVersion();
  return (
    cardStates.get(card.id) ?? { status: card.status, busy: false, error: null, undone: false }
  );
}
function setCard(id: string, patch: Partial<CardState>) {
  const current = cardStates.get(id) ?? {
    status: 'proposed' as const,
    busy: false,
    error: null,
    undone: false,
  };
  cardStates.set(id, { ...current, ...patch });
  changed();
}

const lite = () => facts.lite || scenario === 'lite_first';
/** Agents that count against the limit ("Lite, no AI agent yet" pretends there is none). */
const agentCount = () => (scenario === 'lite_first' ? 0 : facts.agents.length);
const maxAgents = () => (lite() ? 1 : facts.maxAgents);
const limitReached = () => scenario === 'limit' || agentCount() >= maxAgents();
/** The existing sentence style of `ask-ezy/setup.ts#limitText`. */
const limitSentence = () =>
  lite()
    ? "EzyChat Lite has one AI agent, so I can't add a new one."
    : `This EzyChat allows ${maxAgents()} AI agents and all are in use, so I can't add a new one.`;

const inboxOf = (id: string | null) => facts.inboxes.find((i) => i.id === id);
const groupInboxes = () => (lite() ? facts.inboxes.slice(0, 1) : facts.inboxes);
const inboxChoice = (i: Facts['inboxes'][number]) => `${i.name} (${i.number})`;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const mentions = (text: string, name: string) => text.toLowerCase().includes(name.toLowerCase());
const count = (text: string) => [...text].length;

const JOBS = [
  "Answer resellers' questions from our price list",
  'Record the claims that members post',
];

function fingerprint(
  agent: Pick<MockAgent, 'name' | 'instructions' | 'handoffRules'>,
  s: GroupSetup,
) {
  return JSON.stringify([agent.name, agent.instructions, agent.handoffRules, s]);
}

/** "Reseller Group Penang – …" → "Reseller helper": named from the group, never a generic name. */
function suggestName(group: DemoGroup, taken: string[]): string {
  const first = group.name.split(/[\s–-]+/)[0] ?? 'Group';
  const options = [`${first} helper`, `${first} desk`, `${first} group agent`];
  return options.find((n) => !taken.some((t) => same(t, n))) ?? `${first} helper 2`;
}

function question(
  text: string,
  choices: string[],
  steps: AskEzyStep[],
  note?: string,
  tone: 'warning' | 'error' = 'warning',
): AskEzyAnswer {
  return {
    text,
    blocks: [
      { type: 'question', text, choices: choices.slice(0, 4), ...(note ? { note, tone } : {}) },
    ],
    steps,
    followUps: [],
  } as AskEzyAnswer;
}

/** Reads "Instructions:", "Hand-off rules:" and "Knowledge – <name>:" parts of a long first message. */
function readSections(text: string) {
  const heading =
    /^(instructions|role|hand-?(?:off|over) rules|knowledge|business context)\b(?:\s*[–:-]\s*([^:\n]{1,80}))?:?[ \t]*$/i;
  let current: { kind: string; name: string; lines: string[] } | null = null;
  const parts: Array<{ kind: string; name: string; lines: string[] }> = [];
  for (const line of text.split('\n')) {
    const m = heading.exec(line.trim());
    if (m) {
      current = { kind: m[1]!.toLowerCase(), name: (m[2] ?? '').trim(), lines: [] };
      parts.push(current);
    } else current?.lines.push(line);
  }
  const body = (p: { lines: string[] }) => p.lines.join('\n').trim();
  for (const p of parts) {
    if (!body(p)) continue;
    if (p.kind === 'instructions' || p.kind === 'role') flow.instructions = body(p);
    else if (p.kind.startsWith('hand')) flow.handoffRules = body(p);
    else flow.items.push({ name: p.name || 'Group knowledge', text: body(p) });
  }
}

function readFacts(text: string) {
  for (const inbox of facts.inboxes)
    if (!flow.inboxId && mentions(text, inbox.name)) flow.inboxId = inbox.id;
  for (const group of facts.groups) {
    const short = group.name.split(' – ')[0]!;
    if (!flow.group && mentions(text, short)) {
      flow.group = group;
      flow.inboxId ??= group.inboxId;
    }
  }
  const named = /\b(?:call|name)(?:d)?\s+(?:it|the agent)\s+["“]?([^"”.\n]{2,40})["”]?/i.exec(text);
  if (named) flow.name = named[1]!.trim();
  readSections(text);
}

function proposal(): AskEzyAnswer {
  const inbox = inboxOf(flow.inboxId)!;
  const group = flow.group!;
  const taken = facts.agents.map((a) => a.name);
  const name = flow.name ?? suggestName(group, scenario === 'lite_first' ? [] : taken);
  flow.name = name;
  // A newer card replaces the one before it in this conversation.
  if (flow.lastCard && (cardStates.get(flow.lastCard)?.status ?? 'proposed') === 'proposed')
    setCard(flow.lastCard, { status: 'discarded' });
  const id = `ga_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const card: GroupAgentCard = {
    type: 'group_agent_proposal',
    id,
    status: 'proposed',
    name,
    instructions: flow.instructions!,
    handoffRules: flow.handoffRules,
    items: flow.items.map((i) => ({
      name: i.name,
      preview: i.text.split('\n').slice(0, 2).join('\n').slice(0, 160),
      characters: count(i.text),
    })),
    inboxName: inbox.name,
    inboxNumber: inbox.number || null,
    groupName: group.name,
    groupMembers: group.size,
    listen: flow.listen,
    removable: !lite(),
  };
  held.set(id, {
    card,
    inboxId: inbox.id,
    group,
    itemTexts: [...flow.items],
    createdAt: Date.now(),
  });
  flow.lastCard = id;
  return {
    text: `Here is the new agent for ${group.name.split(' – ')[0]}. Nothing is saved until you press Apply.`,
    blocks: [card],
    steps: [
      { key: 'list_ai_agents' },
      { key: 'list_chats', count: 1 },
      { key: 'propose_group_agent' },
    ],
    followUps: [flow.listen ? 'Answer only when tagged or quoted' : 'Read every message'],
  } as unknown as AskEzyAnswer;
}

function nextStep(note?: string): AskEzyAnswer {
  const steps: AskEzyStep[] = [{ key: 'list_ai_agents' }];
  const inboxes = groupInboxes();
  if (!flow.inboxId && inboxes.length === 1) flow.inboxId = inboxes[0]!.id;
  if (!flow.inboxId)
    return question(
      'Which WhatsApp number is the group on?',
      inboxes.filter((i) => i.groups).map(inboxChoice),
      steps,
      note,
    );
  const inbox = inboxOf(flow.inboxId)!;
  // At most 4 choices: the demo puts the reseller group and the group that already has an agent first.
  const rank = (g: DemoGroup) => (/^Reseller/.test(g.name) ? 0 : g.agent ? 1 : 2);
  const groups = facts.groups
    .filter((g) => g.inboxId === inbox.id)
    .sort((a, b) => rank(a) - rank(b));
  if (!flow.group)
    return question(
      'Which group should the agent work in? Pick one, or type its name.',
      groups.filter((g) => !note || !g.agent).map((g) => g.name),
      [...steps, { key: 'list_chats', count: groups.length }],
      note,
    );
  if (!flow.instructions)
    return question(
      'What should the agent do in this group? Pick one, or write it in your own words.',
      JOBS,
      steps,
      note,
    );
  return proposal();
}

/** Picks a group from the admin's words, or says why not (already has an agent, other number, unknown). */
function chooseGroup(text: string): string | undefined {
  const inbox = inboxOf(flow.inboxId)!;
  const hit = facts.groups.find(
    (g) => same(g.name, text) || mentions(text, g.name.split(' – ')[0]!),
  );
  if (!hit) return `I can't find a group with that name on ${inbox.name}.`;
  if (hit.inboxId !== inbox.id) {
    const other = inboxOf(hit.inboxId);
    return `${hit.name} is on ${other?.name ?? 'another number'}, not on ${inbox.name}. Pick a group of ${inbox.name}, or start over for ${other?.name ?? 'the other number'}.`;
  }
  if (hit.agent)
    return `${hit.name} already has the AI agent ${hit.agent}. A group can have one AI agent.`;
  flow.group = hit;
  return undefined;
}

function rename(text: string): AskEzyAnswer | null {
  const m = /^\s*(?:call|name)\s+(?:it|the agent)\s+["“]?(.+?)["”]?\s*$/i.exec(text);
  if (!m && !flow.askedName) return null;
  const name = (m ? m[1]! : text).trim().slice(0, 64);
  flow.askedName = false;
  const dup = facts.agents.find((a) => same(a.name, name));
  if (dup || GENERIC_NAME.test(name)) {
    flow.askedName = true;
    const taken = facts.agents.map((a) => a.name);
    const first = flow.group!.name.split(/[\s–-]+/)[0]!;
    return question(
      'What should the agent be called?',
      [suggestName(flow.group!, taken), `${first} desk`],
      [{ key: 'list_ai_agents' }],
      dup
        ? `“${name}” is already the name of an AI agent. Choose another name.`
        : `“${name}” does not say what the agent does. Name it from its job, for example “Reseller helper”.`,
    );
  }
  flow.name = name;
  return proposal();
}

const START = /\bgroups?\b/i;
const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });

function turn(text: string): AskEzyAnswer | null {
  if (!flow.active) {
    if (!(START.test(text) && /\bagents?\b/i.test(text))) return null;
    if (!facts.admin)
      return {
        text: 'Only an admin can set up an AI agent. Ask your admin to open Ask Ezy and set it up.',
        blocks: [],
        steps: [],
        followUps: [],
      };
    flow = { ...emptyFlow(), active: true };
    if (limitReached()) {
      flow.offered = true;
      return question(
        'Use an AI agent you already have?',
        facts.agents.slice(0, lite() ? 1 : 4).map((a) => a.name),
        [{ key: 'list_ai_agents' }],
        limitSentence(),
      );
    }
    readFacts(text);
    if (flow.group?.agent) {
      const note = `${flow.group.name} already has the AI agent ${flow.group.agent}. A group can have one AI agent.`;
      flow.group = null;
      return nextStep(note);
    }
    return nextStep();
  }
  if (flow.offered) {
    const agent = facts.agents.find((a) => same(a.name, text));
    flow = emptyFlow();
    return {
      text: agent
        ? `To let ${agent.name} work in a group, open ${agent.name}'s page, then Groups → Add groups. I can't change the groups of an existing agent from here.`
        : 'Open Admin → Members, pick the agent, then Groups → Add groups.',
      blocks: [],
      steps: [],
      followUps: [],
    };
  }
  if (!flow.inboxId) {
    const inbox = facts.inboxes.find((i) => same(inboxChoice(i), text) || mentions(text, i.name));
    if (!inbox) return nextStep('I need one of your WhatsApp numbers.');
    if (!inbox.groups)
      return nextStep(
        `${inbox.name} is a Business API number. It has no WhatsApp groups, so pick another number.`,
      );
    flow.inboxId = inbox.id;
    return nextStep();
  }
  if (!flow.group) return nextStep(chooseGroup(text));
  if (!flow.instructions) {
    flow.instructions = text;
    return nextStep();
  }
  if (/only when tagged|tagged or quoted/i.test(text)) {
    flow.listen = false;
    return proposal();
  }
  if (/read every message/i.test(text)) {
    flow.listen = true;
    return proposal();
  }
  return rename(text);
}

/**
 * One Ask Ezy turn of the group-agent flow, or null when the question is not part of it (the normal stand-in
 * answers then). Same shape as the app's stream: steps first, then the answer.
 */
export async function groupAgentTurn(
  input: { question: string; history: unknown[] },
  onStep: (step: AskEzyStep) => void,
  signal: AbortSignal,
): Promise<AskEzyAnswer | null> {
  if (input.history.length === 0) flow = emptyFlow();
  const answer = turn(input.question.trim());
  if (!answer) return null;
  for (const step of answer.steps) {
    onStep(step);
    await pause(scenario === 'slow' ? 1500 : 280, signal);
  }
  return answer;
}

export function resetGroupAgentFlow() {
  flow = emptyFlow();
}

/** `POST /api/ask-ezy/changes/:id/apply`: creates the agent switched off, its texts, items and group link. */
export async function applyGroupAgent(id: string): Promise<void> {
  const h = held.get(id);
  setCard(id, { busy: true, error: null, undone: false });
  await new Promise((r) => setTimeout(r, scenario === 'slow' ? 4000 : 600));
  const refuse = (error: string) => setCard(id, { busy: false, error });
  if (!h || scenario === 'expired' || Date.now() - h.createdAt > HELD_MS)
    return refuse('This suggestion expired. Ask Ezy again for a fresh one.');
  if (limitReached()) return refuse(limitSentence());
  if (scenario === 'group_taken')
    return refuse(
      `${h.group.name} now has another AI agent. A group can have one AI agent. Ask Ezy again to pick another group.`,
    );
  if (scenario !== 'lite_first' && facts.agents.some((a) => same(a.name, h.card.name)))
    return refuse(`“${h.card.name}” is now the name of another AI agent. Ask Ezy again.`);
  // The agent starts switched off, with "Answer direct chats" off; Ezy never turns it on.
  const agent = createAgent('custom', {
    name: h.card.name,
    instructions: h.card.instructions,
    handoffRules: h.card.handoffRules ?? '',
    inboxId: null,
  });
  for (const item of h.itemTexts)
    addItem(agent.id, {
      kind: 'text',
      name: item.name,
      text: item.text,
      size: new TextEncoder().encode(item.text).length,
      internal: false,
    });
  const setup: GroupSetup = {
    inboxId: h.inboxId,
    answerDirect: false,
    answerGroups: true,
    groups: [
      {
        jid: h.group.jid,
        name: h.group.name,
        size: h.group.size,
        listen: h.card.listen,
        real: h.group.real,
      },
    ],
    liteFirst: scenario === 'lite_first',
  };
  setups = { ...setups, [agent.id]: setup };
  write(SETUP_KEY, setups);
  h.agentId = agent.id;
  h.snapshot = fingerprint(agent, setup);
  setCard(id, { status: 'applied', busy: false, error: null, agentId: agent.id });
}

/** Undo: only while the agent is off and unchanged since Apply (same rules as a new agent today). */
export async function undoGroupAgent(id: string, agents: MockAgent[]): Promise<void> {
  const h = held.get(id);
  setCard(id, { busy: true, error: null });
  await new Promise((r) => setTimeout(r, 400));
  const refuse = (error: string) => setCard(id, { busy: false, error });
  const agent = agents.find((a) => a.id === h?.agentId);
  const setup = agent ? setups[agent.id] : undefined;
  if (!h || !agent || !setup) return refuse('The new agent was removed already.');
  if (!h.card.removable)
    return refuse(
      'This edition keeps its only AI agent: it stays, switched off. Change it on its page.',
    );
  if (agent.enabled)
    return refuse('The agent is on. Turn it off on its page first, or change it there.');
  if (
    scenario === 'undo_changed' ||
    fingerprint(agent, setup) !== h.snapshot ||
    agent.items.length !== h.itemTexts.length
  )
    return refuse('The agent changed after it was created. Change or delete it on its page.');
  deleteAgent(agent.id);
  const { [agent.id]: _removed, ...rest } = setups;
  setups = rest;
  write(SETUP_KEY, setups);
  h.agentId = undefined;
  h.createdAt = Date.now();
  setCard(id, { status: 'proposed', busy: false, error: null, undone: true, agentId: undefined });
}

export function discardGroupAgent(id: string) {
  setCard(id, { status: 'discarded', error: null, busy: false, undone: false });
}
export function showGroupAgentAgain(id: string) {
  setCard(id, { status: 'proposed', error: null, busy: false });
}

/** Back to the seeded demo (the Mock only strip's Reset): made agents stay in the agent store's own reset. */
export function resetGroupAgentSetups() {
  setups = {};
  write(SETUP_KEY, setups);
  held.clear();
  cardStates.clear();
  flow = emptyFlow();
  changed();
}
