import type { User } from '@ezychat/shared';
import type { AppContext } from '../context.js';
import { HttpError } from '../http/errors.js';
import { canOpen, scopeFor } from '../inboxes/access.js';
import { agentById, type AgentRow } from './agents.js';

/**
 * Who may manage which AI agent (docs/manage-ai-agents.md). The only rule: an admin manages every agent;
 * a team member with "Can manage AI agents" manages an agent only while its inbox is one they may open
 * (`scopeFor`, read on every call, so a changed inbox access or tick counts on the next request). An agent
 * with no inbox, and every other agent, does not exist for such a member: the same 404 as an unknown one.
 */
type AccessCtx = Pick<AppContext, 'db' | 'inboxes'>;
type Manager = Pick<User, 'id' | 'role' | 'kind' | 'canManageAi'>;

/** An admin, or a team member with the tick (who still manages only their inboxes' agents). */
export function managesAiAgents(user: Manager): boolean {
  return user.role === 'admin' || (user.kind !== 'ai' && user.canManageAi === true);
}

export function canManageAgent(
  ctx: AccessCtx,
  user: Manager,
  agent: Pick<AgentRow, 'inboxId'>,
): boolean {
  if (user.role === 'admin') return true;
  if (!managesAiAgents(user) || agent.inboxId === null) return false;
  return canOpen(scopeFor(ctx, user), agent.inboxId);
}

const notFound = () => new HttpError(404, 'agent_not_found', 'AI agent not found');

/** The agent when this user may manage it; else 404 `agent_not_found`, as for an unknown agent. */
export function manageableAgent(ctx: AccessCtx, user: Manager, agentId: number): AgentRow {
  const agent = agentById(ctx.db, agentId);
  if (!agent || !canManageAgent(ctx, user, agent)) throw notFound();
  return agent;
}
