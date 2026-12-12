import type { Readable } from 'node:stream';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ApiPrincipal } from '../api-tokens/index.js';
import type { AppContext } from '../context.js';
import { HttpError, errors } from '../http/errors.js';
import { scopeIds, visibleInboxIds } from '../inboxes/access.js';
import { maxBytesOfInboxes } from '../inboxes/media-limits.js';
import type { UploadStore } from '../uploads/store.js';
import { MCP_UPLOAD_LINK_PATH, MCP_UPLOADS_PATH } from './settings.js';
import { sendUploadLinkPage, wantsHtml } from './upload-link-page.js';
import type { UploadLink, UploadLinks } from './upload-links.js';

/** The request's Content-Length, when it sent a usable one. */
export function declaredLength(req: FastifyRequest): number | undefined {
  const length = Number(req.headers['content-length']);
  return Number.isFinite(length) && length >= 0 ? length : undefined;
}

/** The file of an upload request: the raw body (name in X-File-Name) or one multipart `file` part. */
async function uploadedFile(
  req: FastifyRequest,
  maxBytes: number | undefined,
): Promise<{ body: Readable; name: string | undefined; declared: number | undefined }> {
  if (req.isMultipart()) {
    const fileSize = maxBytes === undefined ? Number.POSITIVE_INFINITY : maxBytes + 1;
    const part = await req.file({ limits: { fileSize, files: 1, fields: 4, parts: 5 } });
    if (part?.fieldname !== 'file') {
      part?.file.resume();
      throw errors.validation('Send the file as the multipart part named "file".');
    }
    // The multipart framing makes Content-Length a little larger than the file: not checked early.
    return { body: part.file, name: part.filename, declared: undefined };
  }
  const body = req.body as Readable | undefined;
  if (typeof body?.pipe !== 'function') throw errors.validation('The file is empty.');
  const header = req.headers['x-file-name'];
  return {
    body,
    name: Array.isArray(header) ? header[0] : header,
    declared: declaredLength(req),
  };
}

/**
 * POST /mcp/uploads: a file for send_image / send_file / send_video (design
 * docs/features/mcp-file-upload/design.md). Registered inside the /mcp scope, so its `onRequest`
 * (off → 404, LAN → 403, Origin, IP limit, token, token limit) runs first, before any byte of the
 * body is read; then only a token that may send. The body is never parsed or held in memory: it is
 * streamed to a private file. There is no size cap of our own: the largest file any of the token
 * owner's WhatsApp numbers takes, and the free disk space.
 */
export async function registerUploadRoute(
  scope: FastifyInstance,
  ctx: AppContext,
  principalOf: (req: FastifyRequest) => ApiPrincipal,
  uploads: UploadStore,
  linkOf: (req: FastifyRequest) => UploadLink | undefined,
  links: UploadLinks,
): Promise<void> {
  await scope.register(async (up) => {
    up.removeContentTypeParser(['application/json', 'text/plain']);
    up.addContentTypeParser('*', (_req, payload, done) => done(null, payload));
    // A refused upload may not have been read: close the connection rather than drain the rest.
    up.addHook('onSend', (_req, reply, payload, done) => {
      if (reply.statusCode >= 400) reply.header('connection', 'close');
      done(null, payload);
    });
    up.post(
      MCP_UPLOADS_PATH,
      {
        onRequest: (req, _reply, done) => {
          if (!principalOf(req).scopes.has('inbox:send'))
            return done(
              errors.forbidden('This access token cannot send messages, so it cannot upload'),
            );
          done();
        },
      },
      async (req, reply) => {
        const principal = principalOf(req);
        const maxBytes = maxBytesOfInboxes(
          ctx,
          scopeIds(ctx, visibleInboxIds(ctx, principal.user)),
        );
        const file = await uploadedFile(req, maxBytes);
        const uploaded = await uploads.receive(principal.tokenId, file.body, {
          name: file.name,
          declaredLength: file.declared,
          maxBytes,
        });
        return reply.status(201).header('cache-control', 'no-store').send(uploaded);
      },
    );

    // One-time upload links (create_upload_link): the /mcp onRequest found the link and its token
    // (still valid, may send) before this runs; nothing of the body is read before that.
    up.get(`${MCP_UPLOAD_LINK_PATH}/:secret`, async (req, reply) => {
      if (!linkOf(req)) throw errors.notFound('Upload link');
      return sendUploadLinkPage(reply, 200, { kind: 'form' });
    });
    up.post(`${MCP_UPLOAD_LINK_PATH}/:secret`, async (req, reply) => {
      const link = linkOf(req);
      // only a request the /mcp hook matched to a link (never a differently spelled path)
      if (!link) throw errors.notFound('Upload link');
      const html = wantsHtml(req.headers.accept);
      if (!links.begin(link)) {
        const message = 'Another upload through this link is running. Wait for it to end.';
        req.raw.resume();
        if (html) return sendUploadLinkPage(reply, 409, { kind: 'refused', message });
        throw new HttpError(409, 'upload_link_busy', message);
      }
      let received = false;
      try {
        const file = await uploadedFile(req, link.maxBytes);
        const uploaded = await uploads.receive(link.tokenId, file.body, {
          name: file.name,
          declaredLength: file.declared,
          maxBytes: link.maxBytes,
          id: link.uploadId,
        });
        received = true;
        if (html) return sendUploadLinkPage(reply, 201, { kind: 'done', ...uploaded });
        return reply.status(201).header('cache-control', 'no-store').send(uploaded);
      } catch (err) {
        if (html && err instanceof HttpError)
          return sendUploadLinkPage(reply, err.status, { kind: 'refused', message: err.message });
        throw err;
      } finally {
        links.finish(link, received);
      }
    });
  });
}
