import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AppContext } from '../context.js';
import { getApiTokens, parseBearer, type ApiPrincipal } from '../api-tokens/index.js';
import { audit } from '../db/audit.js';
import { clientIp, isDirectLoopback, isLocalOrTunnel } from '../http/client-ip.js';
import { rateLimitKey } from '../http/rate-limit-key.js';
import { HttpError, errors } from '../http/errors.js';
import { originHost } from '../http/origin.js';
import { WindowLimiter } from '../http/window-limiter.js';
import { ErrorCode, MCP_BODY_LIMIT_BYTES, TUNNEL_UPLOAD_LIMIT_BYTES } from '@ezychat/shared';
import { scopeIds, visibleInboxIds } from '../inboxes/access.js';
import { maxBytesOfInboxes } from '../inboxes/media-limits.js';
import { issuerFor } from './oauth.js';
import { sendUploadLinkPage, wantsHtml } from './upload-link-page.js';
import { createUploadLinks, type UploadLink } from './upload-links.js';
import { createInboxReadPort } from './inbox.js';
import { createAiSetupPort, scopeAiSetup } from './ai-setup.js';
import { createInboxSendPort } from './send.js';
import { createMessageFilePort } from './file.js';
import { createMcpServer } from './server.js';
import { resourceMetadataUrl } from './oauth-routes.js';
import { MCP_PATH, MCP_UPLOAD_LINK_PATH, isMcpEnabled } from './settings.js';
import { registerUploadRoute } from './upload-route.js';
import { createInboxManagePort } from './manage.js';
import { uploadStore } from '../uploads/store.js';
import { handleMcpRequest } from './transport.js';
import { clearMcpNotice } from '../lite-import/notice.js';

/**
 * Largest /mcp request body: a base64 file of up to about 6 MB plus the JSON-RPC envelope. Larger
 * files go through POST /mcp/uploads (streamed to disk) or a link.
 */
export const MCP_BODY_LIMIT = MCP_BODY_LIMIT_BYTES;

// resource_metadata tells an MCP client where to find the sign-in (RFC 9728, MCP authorization).
const unauthorized = (req: FastifyRequest) =>
  new HttpError(401, ErrorCode.UNAUTHORIZED, 'A valid access token is required', {
    'www-authenticate': `Bearer realm="ezychat", error="invalid_token", resource_metadata="${resourceMetadataUrl(req)}"`,
  });

/**
 * POST /mcp: MCP (Streamable HTTP, stateless JSON) for an admin's or (while members may connect) a team
 * member's AI assistant: reads, AI setup (admins only) and, only for a token with scope `inbox:send`,
 * replies into existing chats, and only with scope `inbox:manage` (admins), resolving and reopening chats;
 * a member's token reaches only the chats that member can open. Outside /api,
 * so the cookie CSRF hook does not apply; it accepts only a personal access token, never a cookie.
 * Order: off → 404 (invisible), LAN peer → 403, Origin check, IP limit, token, token limit.
 */
export async function registerMcp(app: FastifyInstance, ctx: AppContext): Promise<void> {
  await app.register(async (scope) => {
    const tokens = getApiTokens(ctx);
    const inbox = createInboxReadPort(ctx);
    const aiSetup = createAiSetupPort(ctx);
    // One per server: uploads waiting to be sent, and their per-token limits.
    const uploads = uploadStore(ctx);
    // One per server: one-time upload links for assistants that never see their token (OAuth).
    const links = createUploadLinks();
    // One per server: its per-token send limits must outlive each stateless request.
    const send = createInboxSendPort(ctx, { uploads, linkWaiting: links.waiting });
    // One per server too: per-token limits and remembered requestIds of resolve/reopen.
    const manage = createInboxManagePort(ctx);
    // Also one per server, for its per-token read limit.
    const files = createMessageFilePort(ctx);
    const log = ctx.log.child({ mod: 'mcp' });
    const ipLimiter = new WindowLimiter({ windowMs: 60_000, max: 120 });
    const failureLimiter = new WindowLimiter({ windowMs: 60_000, max: 10 });
    const tokenLimiter = new WindowLimiter({ windowMs: 60_000, max: 60 });
    // One audit row per IP and reason per minute: an unauthenticated caller cannot flood the log.
    const auditLimiter = new WindowLimiter({ windowMs: 60_000, max: 1 });

    const limit = (limiter: WindowLimiter, key: string) => {
      const r = limiter.hit(key);
      if (!r.allowed) throw errors.rateLimited(r.retryAfterSec);
    };

    /** Off → 404, LAN peer → 403, Origin, IP limit: every /mcp request, links included. */
    const checkReach = (req: FastifyRequest): { ip: string; ipKey: string } => {
      if (!isMcpEnabled(ctx)) throw errors.notFound(`Route ${req.method} ${MCP_PATH}`);
      if (!isLocalOrTunnel(req)) {
        throw errors.forbidden(
          'AI assistant access works only on this computer or through the tunnel',
        );
      }
      // MCP clients send no Origin; a browser page must be same-origin (DNS-rebinding defence).
      const origin = req.headers.origin;
      if (origin !== undefined && originHost(origin) !== (req.headers.host ?? '').toLowerCase()) {
        throw errors.badOrigin();
      }
      const ip = clientIp(req);
      // Limits count an IPv6 client by its /64 network; the audit row keeps the full address.
      const ipKey = rateLimitKey(ip);
      limit(ipLimiter, ipKey);
      return { ip, ipKey };
    };

    const authenticate = (req: FastifyRequest): ApiPrincipal => {
      const { ip, ipKey } = checkReach(req);
      const result = tokens.resolve(parseBearer(req.headers.authorization) ?? '');
      if (!result.ok) {
        limit(failureLimiter, ipKey);
        if (auditLimiter.hit(`${ipKey}|${result.reason}`).allowed) {
          audit(ctx.db, {
            userId: null,
            action: 'api_token.auth_failed',
            ip,
            meta: {
              reason: result.reason,
              ...(result.tokenId ? { tokenId: result.tokenId } : {}),
            },
          });
        }
        log.warn({ reason: result.reason, tokenId: result.tokenId }, 'mcp auth failed');
        throw unauthorized(req);
      }
      limit(tokenLimiter, `token:${result.principal.tokenId}`);
      return result.principal;
    };

    // onRequest runs before body parsing: a disabled endpoint, a LAN peer or a bad token never
    // reaches the parser, so they get 404/403/401 (not 400/413) and always pass the IP limiter.
    const principals = new WeakMap<FastifyRequest, ApiPrincipal>();
    const linkOfReq = new WeakMap<FastifyRequest, UploadLink>();
    const linkPrefix = `${MCP_UPLOAD_LINK_PATH}/`;
    scope.addHook('onRequest', async (req, reply) => {
      const path = req.url.split('?')[0] ?? '';
      if (!path.startsWith(linkPrefix)) {
        principals.set(req, authenticate(req));
        return;
      }
      // A one-time upload link: its secret replaces the token. An unknown, used or expired secret,
      // or a token that was revoked or may no longer send, reads as "not valid any more". A browser
      // gets every refusal as the page, a script as JSON.
      try {
        const { ipKey } = checkReach(req);
        const link = links.find(path.slice(linkPrefix.length));
        const principal = link ? tokens.principalFor(link.tokenId) : null;
        if (!link || !principal?.scopes.has('inbox:send')) {
          limit(failureLimiter, ipKey);
          throw new HttpError(
            404,
            'upload_link_gone',
            'This upload link does not work any more: it was used, it expired or it is wrong.',
          );
        }
        limit(tokenLimiter, `token:${principal.tokenId}`);
        principals.set(req, principal);
        linkOfReq.set(req, link);
      } catch (err) {
        if (!(err instanceof HttpError) || !wantsHtml(req.headers.accept)) throw err;
        return err.code === 'upload_link_gone'
          ? sendUploadLinkPage(reply, 404, { kind: 'gone' })
          : sendUploadLinkPage(reply, err.status, { kind: 'refused', message: err.message });
      }
    });

    /** The largest file a link of this principal takes: WhatsApp's limit, and the tunnel's. */
    const linkMaxBytes = (req: FastifyRequest, principal: ApiPrincipal): number | undefined => {
      const wa = maxBytesOfInboxes(ctx, scopeIds(ctx, visibleInboxIds(ctx, principal.user)));
      if (isDirectLoopback(req)) return wa;
      return Math.min(wa ?? Number.POSITIVE_INFINITY, TUNNEL_UPLOAD_LIMIT_BYTES);
    };

    // The send tools take up to about 6 MB as base64 (8 MB of JSON). The token is checked
    // in onRequest, before the body is read, so only a valid token can send a large body.
    scope.post(MCP_PATH, { bodyLimit: MCP_BODY_LIMIT }, async (req, reply) => {
      const principal = principals.get(req)!;
      // An AI assistant reached the new address after a Lite import: its "connect again" flag is done.
      if (clearMcpNotice(ctx.settings))
        log.info({ tokenId: principal.tokenId }, 'lite import mcp flag cleared');
      const server = createMcpServer({
        inbox,
        // A member with "Can manage AI agents" reaches only the agents of their inboxes.
        aiSetup: scopeAiSetup(ctx, aiSetup, principal.user),
        send,
        manage,
        files,
        uploadLinks: {
          create: () => {
            const maxBytes = linkMaxBytes(req, principal);
            const made = links.create(principal.tokenId, maxBytes);
            log.info({ tokenId: principal.tokenId, uploadId: made.uploadId }, 'mcp upload link');
            return {
              uploadId: made.uploadId,
              uploadUrl: `${issuerFor(req)}${linkPrefix}${made.secret}`,
              expiresAt: made.expiresAt,
              maxBytes: maxBytes ?? null,
            };
          },
        },
        principal,
        log,
        stillValid: () => tokens.stillValid(principal.tokenId),
        version: ctx.config.version,
        edition: ctx.edition,
      });
      const res = await handleMcpRequest(req, server);
      return reply
        .status(res.status)
        .headers(res.headers)
        .header('cache-control', 'no-store')
        .send(res.body);
    });

    await registerUploadRoute(
      scope,
      ctx,
      (req) => principals.get(req)!,
      uploads,
      (req) => linkOfReq.get(req),
      links,
    );

    // Stateless JSON mode has no SSE stream or session to open or delete.
    scope.route({
      method: ['GET', 'DELETE', 'PUT', 'PATCH'],
      url: MCP_PATH,
      handler: async (_req, reply) => {
        return reply
          .status(405)
          .header('allow', 'POST')
          .type('application/json')
          .send({
            jsonrpc: '2.0',
            error: { code: -32000, message: 'Method not allowed' },
            id: null,
          });
      },
    });
  });
}
