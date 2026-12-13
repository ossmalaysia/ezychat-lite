import { createHash, randomBytes } from 'node:crypto';
import { MCP_UPLOAD_LINK_TTL_MS } from '@ezychat/shared';
import { HttpError, errors } from '../http/errors.js';
import { WindowLimiter } from '../http/window-limiter.js';
import { newUploadId } from '../uploads/store.js';

/**
 * One-time upload links (`create_upload_link`): an AI assistant signed in through OAuth never sees its
 * access token, so it cannot POST to /mcp/uploads itself. The tool gives a short-lived link whose
 * random secret is the whole authorization for ONE upload of that token: the person opens it in a
 * browser (or a script POSTs the file to it) and the file becomes the upload the tool named. Only the
 * SHA-256 of the secret is kept, in memory (a restart ends every link); the secret is never logged
 * (`ezc_upl_` is redacted in log-redaction.ts).
 */

/** The secret part of a link: `ezc_upl_` + 43 base64url characters (32 random bytes). */
export const LINK_SECRET = /^ezc_upl_[A-Za-z0-9_-]{43}$/;

export interface UploadLinkLimits {
  /** Links of one token still waiting for their file. */
  openPerToken: number;
  /** Links one token may create per hour. */
  perHour: { windowMs: number; max: number };
  /** Failed uploads (wrong type, too large, broken off) one link allows before it is closed. */
  attempts: number;
}

export const UPLOAD_LINK_LIMITS: Readonly<UploadLinkLimits> = {
  openPerToken: 5,
  perHour: { windowMs: 60 * 60_000, max: 20 },
  attempts: 5,
};

export interface UploadLink {
  tokenId: number;
  /** The upload the link fills. */
  uploadId: string;
  expiresAt: number;
  /** Largest file it takes, fixed when it was made; undefined = none known. */
  maxBytes: number | undefined;
  /** An upload through it is in progress. */
  busy: boolean;
  failures: number;
}

export interface UploadLinks {
  /** A new link of `tokenId`; 429 above the open or hourly limit. */
  create(
    tokenId: number,
    maxBytes: number | undefined,
  ): { secret: string; uploadId: string; expiresAt: number };
  /** The open link of a secret, or null (unknown, used, expired: all "not found"). */
  find(secret: string): UploadLink | null;
  /** Starts the one upload of a link; false while another upload through it runs. */
  begin(link: UploadLink): boolean;
  /** Ends an upload: a received file closes the link, a refused one allows a retry. */
  finish(link: UploadLink, received: boolean): void;
  /** True while `uploadId` is a link of `tokenId` still waiting for its file. */
  waiting(tokenId: number, uploadId: string): boolean;
}

const hashOf = (secret: string) => createHash('sha256').update(secret).digest('hex');

export function createUploadLinks(deps?: {
  now?: () => number;
  limits?: Partial<UploadLinkLimits>;
}): UploadLinks {
  const now = deps?.now ?? Date.now;
  const limits = { ...UPLOAD_LINK_LIMITS, ...deps?.limits };
  const perHour = new WindowLimiter({ ...limits.perHour, now });
  /** By the secret's hash. */
  const links = new Map<string, UploadLink>();

  const sweep = () => {
    const t = now();
    for (const [hash, l] of links) if (l.expiresAt <= t && !l.busy) links.delete(hash);
  };

  const open = (tokenId: number) => {
    const t = now();
    return [...links.values()].filter((l) => l.tokenId === tokenId && l.expiresAt > t);
  };

  return {
    create(tokenId, maxBytes) {
      sweep();
      if (open(tokenId).length >= limits.openPerToken)
        throw new HttpError(
          429,
          'upload_link_limit',
          `This token has ${limits.openPerToken} upload links waiting for a file; use them or wait 15 minutes.`,
        );
      const hit = perHour.hit(String(tokenId));
      if (!hit.allowed) throw errors.rateLimited(hit.retryAfterSec);
      const secret = `ezc_upl_${randomBytes(32).toString('base64url')}`;
      const link: UploadLink = {
        tokenId,
        uploadId: newUploadId(),
        expiresAt: now() + MCP_UPLOAD_LINK_TTL_MS,
        maxBytes,
        busy: false,
        failures: 0,
      };
      links.set(hashOf(secret), link);
      return { secret, uploadId: link.uploadId, expiresAt: link.expiresAt };
    },

    find(secret) {
      if (!LINK_SECRET.test(secret)) return null;
      const link = links.get(hashOf(secret));
      if (!link || link.expiresAt <= now()) return null;
      return link;
    },

    begin(link) {
      if (link.busy) return false;
      link.busy = true;
      return true;
    },

    finish(link, received) {
      link.busy = false;
      if (received || ++link.failures >= limits.attempts) {
        for (const [hash, l] of links) if (l === link) links.delete(hash);
      }
    },

    waiting(tokenId, uploadId) {
      return open(tokenId).some((l) => l.uploadId === uploadId);
    },
  };
}
