import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AiAgentDirectBody,
  AiAgentGroupChatsBody,
  AiAgentGroupsBody,
  AiGroupChatBody,
} from '@ezychat/shared';
import { requireAgentManager, requireUser } from '../auth/guards.js';
import { manageableAgent } from '../ai/agent-access.js';
import type { AppContext } from '../context.js';
import {
  agentGroups,
  groupChatStatus,
  setAgentDirect,
  setAgentGroupChats,
  setAgentGroups,
  setGroupChat,
} from '../ai/groups.js';
import { clientIp } from '../http/client-ip.js';
import { parse } from '../http/errors.js';
import { chatJidParam } from './chats.js';

const AgentParams = z.object({ agentId: z.coerce.number().int().positive() });

/**
 * AI agents in WhatsApp groups (docs/features/ai-groups/design.md): the agent's "Answer in groups"
 * switch with its inbox's groups, the groups given to it (`group-chats`) and its "Answer direct
 * chats" switch (admins), and one group's switch, agent and "Reads every message" (read: anyone who
 * may open the chat, 404 outside their inboxes; write: admins). Every write is audited.
 */
/** Writes a team member with "Can manage AI agents" may make, for agents of their own inboxes. */
const MEMBER_ROUTES: ReadonlySet<string> = new Set([
  'GET /ai/agents/:agentId/groups',
  'PUT /ai/agents/:agentId/groups',
  'PUT /ai/agents/:agentId/group-chats',
  'PUT /ai/agents/:agentId/direct',
  'PUT /chats/:jid/ai-group',
]);

export default async function aiGroupRoutes(app: FastifyInstance, ctx: AppContext) {
  app.addHook('preHandler', requireUser(ctx));
  const manager = { preHandler: requireAgentManager(ctx, MEMBER_ROUTES) };
  const actor = (req: FastifyRequest) => ({ userId: req.user!.id, ip: clientIp(req) });
  const agentId = (req: FastifyRequest) => parse(AgentParams, req.params).agentId;

  app.get('/ai/agents/:agentId/groups', manager, async (req) => agentGroups(ctx, agentId(req)));
  app.put('/ai/agents/:agentId/groups', manager, async (req) =>
    setAgentGroups(ctx, agentId(req), parse(AiAgentGroupsBody, req.body).enabled, actor(req)),
  );
  app.put('/ai/agents/:agentId/group-chats', manager, async (req) =>
    setAgentGroupChats(ctx, agentId(req), parse(AiAgentGroupChatsBody, req.body), actor(req)),
  );
  app.put('/ai/agents/:agentId/direct', manager, async (req) =>
    setAgentDirect(ctx, agentId(req), parse(AiAgentDirectBody, req.body).enabled, actor(req)),
  );
  app.get('/chats/:jid/ai-group', async (req) => groupChatStatus(ctx, chatJidParam(ctx, req)));
  app.put('/chats/:jid/ai-group', manager, async (req) => {
    // The group is one this person may open (404 otherwise); the agent named must be one they manage.
    const jid = chatJidParam(ctx, req);
    const body = parse(AiGroupChatBody, req.body);
    // (an admin's wrong agent keeps the service's own 400)
    if (req.user!.role !== 'admin' && body.agentId !== undefined)
      manageableAgent(ctx, req.user!, body.agentId);
    return setGroupChat(ctx, jid, body, actor(req));
  });
}
