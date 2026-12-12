import { randomBytes } from 'node:crypto';
import type { FastifyReply } from 'fastify';

/**
 * The page behind a one-time upload link (`GET`, and the answer of the browser's form `POST`). No
 * script, nothing from another origin: a form that posts the file back to the same link. Its own CSP
 * (only its nonce-tagged style, form posts to itself), never cached, never framed.
 */

export type UploadLinkPageState =
  | { kind: 'form' }
  | { kind: 'done'; name: string; size: number }
  | { kind: 'refused'; message: string }
  | { kind: 'gone' };

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

const size = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf,.docx,video/mp4';

const FORM = `<form method="post" enctype="multipart/form-data">
  <input type="file" name="file" accept="${ACCEPT}" required>
  <button type="submit">Upload</button>
</form>
<p class="muted">JPEG, PNG or WebP images, PDF or Word (.docx) files and MP4 videos. The link works once and for 15 minutes.</p>`;

function body(state: UploadLinkPageState): { title: string; html: string } {
  switch (state.kind) {
    case 'form':
      return {
        title: 'Upload a file',
        html: `<h1>Upload a file for your AI assistant</h1>
<p>Pick the file. Your AI assistant can then send it in WhatsApp.</p>
${FORM}`,
      };
    case 'done':
      return {
        title: 'File uploaded',
        html: `<h1>File uploaded</h1>
<p><strong>${escapeHtml(state.name)}</strong> (${size(state.size)}) is ready.</p>
<p>Go back to your AI assistant and tell it that the file is uploaded. You can close this page.</p>`,
      };
    case 'refused':
      return {
        title: 'Upload refused',
        html: `<h1>The file was not uploaded</h1>
<p class="error">${escapeHtml(state.message)}</p>
${FORM}`,
      };
    case 'gone':
      return {
        title: 'Link not valid',
        html: `<h1>This upload link does not work any more</h1>
<p>It was already used, it expired (links work for 15 minutes) or it is wrong. Ask your AI assistant for a new upload link.</p>`,
      };
  }
}

export function uploadLinkPageHtml(state: UploadLinkPageState, nonce: string): string {
  const { title, html } = body(state);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex">
<title>${title} · EzyChat</title>
<style nonce="${nonce}">
  :root { color-scheme: light dark; --bg: #f7f7f5; --card: #fff; --text: #1d1d1b; --muted: #66665f; --primary: #1f7a5a; --error: #b3261e; --border: #e2e2dc; }
  @media (prefers-color-scheme: dark) { :root { --bg: #161615; --card: #20201e; --text: #ececea; --muted: #a3a39b; --primary: #4fbf94; --error: #f2b8b5; --border: #34342f; } }
  body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, sans-serif; }
  main { max-width: 480px; margin: 48px auto; padding: 24px 16px; background: var(--card); border: 1px solid var(--border); border-radius: 12px; }
  h1 { font-size: 20px; margin: 0 0 12px; }
  form { display: flex; flex-direction: column; gap: 12px; margin: 16px 0 8px; }
  button { min-height: 44px; border: 0; border-radius: 8px; background: var(--primary); color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
  input[type=file] { min-height: 44px; }
  .muted { color: var(--muted); font-size: 14px; }
  .error { color: var(--error); }
  @media (max-width: 520px) { main { margin: 0; border-radius: 0; border-width: 0 0 1px; } }
</style>
</head>
<body><main>
${html}
</main></body>
</html>`;
}

/** Sends the page with its own strict headers. */
export function sendUploadLinkPage(
  reply: FastifyReply,
  status: number,
  state: UploadLinkPageState,
): FastifyReply {
  const nonce = randomBytes(16).toString('base64');
  return reply
    .status(status)
    .header(
      'content-security-policy',
      `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
    )
    .header('cache-control', 'no-store')
    .type('text/html; charset=utf-8')
    .send(uploadLinkPageHtml(state, nonce));
}

/** A browser form or page load (it asks for HTML), not a script. */
export const wantsHtml = (accept: string | undefined) => (accept ?? '').includes('text/html');
