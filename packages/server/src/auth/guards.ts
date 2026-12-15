import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import type { User } from '@ezychat/shared';
import type { AppContext } from '../context.js';
import { errors } from '../http/errors.js';
import { managesAiAgents, manageableAgent } from '../ai/agent-access.js';
import type { AuthService } from './service.js';

declare module 'fastify' {
  interface FastifyRequest {
    user?: User;
    sessionToken?: string;
  }
}

export const SESSION_COOKIE = 'sid';
export const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60;

/** Paths a user with must_change_password may still reach. */
const PASSWORD_CHANGE_ALLOWED = new Set([
  '/api/me',
  '/api/auth/change-password',
  '/api/auth/logout',
]);

export function setSessionCookie(reply: FastifyReply, token: string, secure: boolean): void {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SEC,
    secure,
  });
}

export function clearSessionCookie(reply: FastifyReply, secure: boolean): void {
  reply.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', path: '/', secure });
}

/** Returns the auth service; throws if initAuth has not run. */
export function getAuth(ctx: AppContext): AuthService {
  const svc = ctx.services.auth;
  if (!svc) throw new Error('auth service not initialized');
  return svc;
}
const authService = getAuth;

/** Resolves the session cookie into req.user (no enforcement). Returns the user or null. */
export function loadUser(ctx: AppContext, req: FastifyRequest): User | null {
  if (req.user) return req.user;
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return null;
  const user = authService(ctx).resolveSession(token);
  if (!user) return null;
  req.user = user;
  req.sessionToken = token;
  return user;
}

function enforceUser(ctx: AppContext, req: FastifyRequest): User {
  const user = loadUser(ctx, req);
  if (!user) throw errors.unauthorized();
  if (user.mustChangePassword) {
    const path = req.url.split('?')[0] ?? '';
    if (!PASSWORD_CHANGE_ALLOWED.has(path)) throw errors.forbidden('Password change required');
  }
  return user;
}

/** preHandler: requires a valid session cookie; 401 otherwise. */
export function requireUser(ctx: AppContext): preHandlerHookHandler {
  return async function requireUserHook(req) {
    enforceUser(ctx, req);
  };
}

/** preHandler: requires a valid session of an admin; 401/403 otherwise. */
export function requireAdmin(ctx: AppContext): preHandlerHookHandler {
  return async function requireAdminHook(req) {
    const user = enforceUser(ctx, req);
    if (user.role !== 'admin') throw errors.forbidden('Admin only');
  };
}

/** "METHOD /path" of the matched route, without the `/api` prefix (as the route files write it). */
export function routeKey(req: FastifyRequest): string {
  return `${req.method} ${(req.routeOptions.url ?? '').replace(/^\/api(?=\/)/, '')}`;
}

/**
 * preHandler for a file of AI agent routes (docs/manage-ai-agents.md): an admin passes every route; a
 * team member with "Can manage AI agents" passes only the routes in `memberRoutes` ("METHOD /path"),
 * and only for an `:agentId` they may manage (else 404, as for an unknown agent). Everyone else: 403.
 * A member route without `:agentId` scopes its own answer (the agent list).
 */
export function requireAgentManager(
  ctx: AppContext,
  memberRoutes: ReadonlySet<string>,
): preHandlerHookHandler {
  return async function requireAgentManagerHook(req) {
    const user = enforceUser(ctx, req);
    checkAgentManager(ctx, req, user, memberRoutes);
  };
}

/** The rule of `requireAgentManager` for a user read again (after an await, before saving). */
export function checkAgentManager(
  ctx: AppContext,
  req: FastifyRequest,
  user: User,
  memberRoutes: ReadonlySet<string>,
): void {
  if (user.role === 'admin') return;
  if (!managesAiAgents(user) || !memberRoutes.has(routeKey(req)))
    throw errors.forbidden('Admin only');
  const raw = (req.params as { agentId?: unknown } | undefined)?.agentId;
  if (raw === undefined) return;
  const agentId = Number(raw);
  // A malformed id is the route's own 400; a well-formed one must be an agent this member manages.
  if (Number.isInteger(agentId) && agentId > 0) manageableAgent(ctx, user, agentId);
}
