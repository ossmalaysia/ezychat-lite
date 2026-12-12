// create_upload_link and /mcp/upload-links/<secret>: a one-time link that lets an assistant signed in
// through OAuth (which never sees its token) have the person upload a file in a browser, then send it
// by uploadId. The real route, page and send through fake WhatsApp; the link store's limits as a unit.
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { MCP_UPLOAD_LINK_TTL_MS, TUNNEL_UPLOAD_LIMIT_BYTES } from '@ezychat/shared';
import { setMcpEnabled } from '../src/mcp/settings.js';
import { createUploadLinks, LINK_SECRET } from '../src/mcp/upload-links.js';
import { escapeHtml, uploadLinkPageHtml, wantsHtml } from '../src/mcp/upload-link-page.js';
import { redactSecretText } from '../src/log-redaction.js';
import { pdfFixture } from './ai-fixtures.js';
import { makeTestApp, type TestApp } from './helpers.js';
import { data, mcpClient, sendTokens, waitFor } from './mcp-helpers.js';
import { listedTools, sentRow } from './mcp-send-media-helpers.js';

const LID = '9401@lid';
const PDF = pdfFixture('Quotation 2026');
const BOUNDARY = '----ezychat-link-boundary';

let t: TestApp;
let sender: string;
let senderId: number;
let readOnly: string;
const mcp = mcpClient(() => t);
let n = 0;
const requestId = () => `link-test-${++n}-abcdef`;

const createLink = async (token = sender, headers: Record<string, string> = {}) => {
  if (Object.keys(headers).length === 0) {
    const r = await mcp.call('create_upload_link', {}, token);
    expect(r.isError).toBeFalsy();
    return data(r) as { uploadId: string; uploadUrl: string; expiresAt: number; maxBytes: number };
  }
  const res = await t.app.inject({
    method: 'POST',
    url: '/mcp',
    remoteAddress: '127.0.0.1',
    headers: {
      host: 'localhost',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
      ...headers,
    },
    payload: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'create_upload_link', arguments: {} },
    }),
  });
  return JSON.parse(res.json().result.content[0].text);
};

const pathOf = (url: string) => new URL(url).pathname;

const multipart = (file: Buffer, fileName: string) =>
  Buffer.concat([
    Buffer.from(
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\n` +
        'Content-Type: application/octet-stream\r\n\r\n',
    ),
    file,
    Buffer.from(`\r\n--${BOUNDARY}--\r\n`),
  ]);

/** What the browser does: a form POST of one file, asking for HTML back. No Authorization header. */
const formPost = (path: string, file: Buffer, fileName: string, remote = '127.0.0.1') =>
  t.app.inject({
    method: 'POST',
    url: path,
    remoteAddress: remote,
    headers: {
      host: 'localhost',
      origin: 'http://localhost',
      accept: 'text/html,application/xhtml+xml',
      'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
    },
    payload: multipart(file, fileName),
  });

const rawPost = (path: string, file: Buffer, name: string) =>
  t.app.inject({
    method: 'POST',
    url: path,
    remoteAddress: '127.0.0.1',
    headers: {
      host: 'localhost',
      'content-type': 'application/octet-stream',
      'x-file-name': name,
    },
    payload: file,
  });

const page = (path: string, remote = '127.0.0.1') =>
  t.app.inject({
    method: 'GET',
    url: path,
    remoteAddress: remote,
    headers: { host: 'localhost', accept: 'text/html' },
  });

beforeAll(async () => {
  t = await makeTestApp({ listen: true });
  ({ sender, senderId, readOnly } = sendTokens(t));
  t.wa.simulateIncoming({ chatJid: LID, body: 'Send me the quotation', senderName: 'Aina' });
  await waitFor(() => mcp.count('SELECT COUNT(*) AS n FROM chats WHERE wa_jid = ?', LID) === 1);
});
afterAll(() => t.close());

describe('create_upload_link', () => {
  it('is offered only to a token that may send', async () => {
    const names = async (token: string) =>
      (await listedTools(mcp.post, token)).map((tool: { name: string }) => tool.name);
    expect(await names(sender)).toContain('create_upload_link');
    expect(await names(readOnly)).not.toContain('create_upload_link');
  });

  it('gives a one-time link on the address the assistant used, an upload id and a lifetime', async () => {
    const before = Date.now();
    const link = await createLink();
    expect(link.uploadId).toMatch(/^upl_[a-f0-9]{32}$/);
    expect(link.uploadUrl).toMatch(
      /^http:\/\/localhost\/mcp\/upload-links\/ezc_upl_[A-Za-z0-9_-]{43}$/,
    );
    expect(link.expiresAt).toBeGreaterThanOrEqual(before + MCP_UPLOAD_LINK_TTL_MS);
    expect(link.expiresAt).toBeLessThanOrEqual(Date.now() + MCP_UPLOAD_LINK_TTL_MS);
    // the fake number's largest file (a linked phone's 2 GB documents) on this computer
    expect(link.maxBytes).toBeGreaterThan(TUNNEL_UPLOAD_LIMIT_BYTES);
  });

  it('through the tunnel: an https link that takes at most what the tunnel carries', async () => {
    const link = await createLink(sender, { 'cf-connecting-ip': '203.0.113.7' });
    expect(link.uploadUrl).toMatch(/^https:\/\/localhost\/mcp\/upload-links\/ezc_upl_/);
    expect(link.maxBytes).toBe(TUNNEL_UPLOAD_LIMIT_BYTES);
  });
});

describe('the link: browser page, upload and send', () => {
  it('shows the upload page without a token, with its own strict headers', async () => {
    const link = await createLink();
    const r = await page(pathOf(link.uploadUrl));
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toMatch(/^text\/html/);
    expect(r.headers['cache-control']).toBe('no-store');
    const csp = String(r.headers['content-security-policy']);
    expect(csp).toMatch(
      /^default-src 'none'; style-src 'nonce-[A-Za-z0-9+/=]+'; form-action 'self'/,
    );
    expect(csp).toContain("frame-ancestors 'none'");
    expect(r.body).toContain('<form method="post" enctype="multipart/form-data">');
    expect(r.body).not.toContain('<script');
    // a no-referrer policy makes a browser post the form with Origin: null, which the Origin check refuses
    expect(r.body).not.toContain('no-referrer');
    expect(r.headers['referrer-policy']).toBe('same-origin');
  });

  it('a send before the file arrives says it is not uploaded yet; after the upload it sends it', async () => {
    const link = await createLink();
    const early = await mcp.call(
      'send_file',
      { jid: LID, uploadId: link.uploadId, requestId: requestId() },
      sender,
    );
    expect(early.isError).toBe(true);
    expect(early.content[0]!.text).toMatch(/has not been uploaded yet/);

    const r = await formPost(pathOf(link.uploadUrl), PDF, 'Quote <Aina>.pdf');
    expect(r.statusCode).toBe(201);
    expect(r.headers['content-type']).toMatch(/^text\/html/);
    expect(r.body).toContain('File uploaded');
    // the file name is shown escaped, never as markup
    expect(r.body).toContain('Quote &lt;Aina&gt;.pdf');

    const id = requestId();
    const sent = await mcp.call(
      'send_file',
      { jid: LID, uploadId: link.uploadId, caption: 'Your quotation', requestId: id },
      sender,
    );
    expect(sent.isError).toBeFalsy();
    expect(sentRow(t, senderId, id)).toMatchObject({
      type: 'document',
      media_mime: 'application/pdf',
      media_name: 'Quote <Aina>.pdf',
      sent_via_token_id: senderId,
    });

    // one file per link: the used link no longer opens or takes a file
    const again = await page(pathOf(link.uploadUrl));
    expect(again.statusCode).toBe(404);
    expect(again.body).toContain('does not work any more');
    const script = await rawPost(pathOf(link.uploadUrl), PDF, 'again.pdf');
    expect(script.statusCode).toBe(404);
    expect(script.json().error.code).toBe('upload_link_gone');
  });

  it('a script may POST the raw file to the link with no Authorization header (JSON answer)', async () => {
    const link = await createLink();
    const r = await rawPost(pathOf(link.uploadUrl), PDF, 'Price list.pdf');
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({
      uploadId: link.uploadId,
      name: 'Price list.pdf',
      type: 'application/pdf',
      size: PDF.length,
    });
  });

  it('a refused file keeps the link open for another try, and the page says why', async () => {
    const link = await createLink();
    const bad = await formPost(pathOf(link.uploadUrl), Buffer.from('just text'), 'notes.txt');
    expect(bad.statusCode).toBe(415);
    expect(bad.body).toContain('The file was not uploaded');
    expect(bad.body).toContain('<form');
    const good = await rawPost(pathOf(link.uploadUrl), PDF, 'ok.pdf');
    expect(good.statusCode).toBe(201);
  });

  it('a wrong or made-up secret is "not valid any more", for a page and for a script', async () => {
    const madeUp = `/mcp/upload-links/ezc_upl_${'A'.repeat(43)}`;
    expect((await page(madeUp)).statusCode).toBe(404);
    expect((await page('/mcp/upload-links/nonsense')).statusCode).toBe(404);
    const script = await rawPost(madeUp, PDF, 'x.pdf');
    expect(script.json().error.code).toBe('upload_link_gone');
  });

  it('stops working when its token can no longer send, is revoked, or access is off or from the LAN', async () => {
    const tokens = t.ctx.services.apiTokens!;
    const admin = t.ctx.services.auth!.getUser(1)!;
    const made = tokens.create(admin.id, { name: 'tmp', expiresInDays: 90, canSend: true }, 'ip');
    const link = await createLink(made.secret);
    const path = pathOf(link.uploadUrl);

    setMcpEnabled(t.ctx, false);
    expect((await page(path)).statusCode).toBe(404);
    setMcpEnabled(t.ctx, true);
    const lan = await page(path, '192.168.1.30');
    expect(lan.statusCode).toBe(403);
    // a browser gets the refusal as the page, never raw JSON
    expect(lan.headers['content-type']).toMatch(/^text\/html/);
    expect(lan.body).toContain('The file was not uploaded');
    expect((await page(path)).statusCode).toBe(200);

    tokens.updatePermissions(
      made.token.id,
      admin.id,
      { canSend: false, canMessageNewNumbers: false },
      'ip',
    );
    expect((await page(path)).statusCode).toBe(404);
    tokens.updatePermissions(
      made.token.id,
      admin.id,
      { canSend: true, canMessageNewNumbers: false },
      'ip',
    );
    expect((await page(path)).statusCode).toBe(200);
    tokens.revoke(made.token.id, admin, 'ip');
    expect((await page(path)).statusCode).toBe(404);
  });

  it('a browser page of another site cannot post to it (Origin check)', async () => {
    const link = await createLink();
    const r = await t.app.inject({
      method: 'POST',
      url: pathOf(link.uploadUrl),
      remoteAddress: '127.0.0.1',
      headers: {
        host: 'localhost',
        origin: 'https://evil.example',
        'content-type': 'application/octet-stream',
      },
      payload: PDF,
    });
    expect(r.statusCode).toBe(403);
  });
});

describe('upload link store', () => {
  it('keeps only the hash, ends a link at its expiry, and limits open links and links an hour', () => {
    let clock = 1_000_000;
    const links = createUploadLinks({
      now: () => clock,
      limits: { openPerToken: 2, perHour: { windowMs: 3_600_000, max: 3 } },
    });
    const a = links.create(7, 100);
    expect(a.secret).toMatch(LINK_SECRET);
    expect(links.find(a.secret)).toMatchObject({ tokenId: 7, uploadId: a.uploadId, maxBytes: 100 });
    expect(links.waiting(7, a.uploadId)).toBe(true);
    expect(links.waiting(8, a.uploadId)).toBe(false);
    links.create(7, 100);
    expect(() => links.create(7, 100)).toThrow(/2 upload links waiting/);
    // another token is not affected
    expect(() => links.create(8, undefined)).not.toThrow();

    clock += MCP_UPLOAD_LINK_TTL_MS;
    expect(links.find(a.secret)).toBeNull();
    expect(links.waiting(7, a.uploadId)).toBe(false);
    // the expired ones no longer count as open, but the hour still counts what was made
    links.create(7, 100);
    expect(() => links.create(7, 100)).toThrow(/Too many attempts/);
  });

  it('allows one upload at a time, closes on a received file or after too many refusals', () => {
    const links = createUploadLinks({ limits: { attempts: 2 } });
    const a = links.create(1, undefined);
    const link = links.find(a.secret)!;
    expect(links.begin(link)).toBe(true);
    expect(links.begin(link)).toBe(false);
    links.finish(link, false);
    expect(links.find(a.secret)).not.toBeNull();
    expect(links.begin(link)).toBe(true);
    links.finish(link, false);
    expect(links.find(a.secret)).toBeNull();

    const b = links.create(1, undefined);
    const linkB = links.find(b.secret)!;
    links.begin(linkB);
    links.finish(linkB, true);
    expect(links.find(b.secret)).toBeNull();
    expect(links.find('ezc_upl_short')).toBeNull();
  });
});

describe('upload link page and logs', () => {
  it('escapes text and tells a browser from a script', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
    expect(uploadLinkPageHtml({ kind: 'refused', message: '<b>no</b>' }, 'n')).toContain(
      '&lt;b&gt;no&lt;/b&gt;',
    );
    expect(
      uploadLinkPageHtml({ kind: 'done', name: 'a.pdf', size: 3 * 1024 * 1024 }, 'n'),
    ).toContain('3.0 MB');
    expect(wantsHtml('text/html,*/*')).toBe(true);
    expect(wantsHtml('application/json')).toBe(false);
    expect(wantsHtml(undefined)).toBe(false);
  });

  it('never logs the secret of a link', () => {
    const url = `https://x.example/mcp/upload-links/ezc_upl_${'b'.repeat(43)}`;
    expect(redactSecretText(`GET ${url}`)).toBe(
      'GET https://x.example/mcp/upload-links/ezc_upl_[REDACTED]',
    );
  });
});
