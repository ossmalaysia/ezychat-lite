// End-to-end simulation of a "Reads every message" group as a screenshot-intake agent uses it:
// the real server, fake WhatsApp, a scripted model (this file plays the model: it calls the tool
// for every image it is shown and answers) and a stub Studio `submit_screenshot` tool from an
// extension that dedupes by image SHA-256 like the real Studio. Each scenario checks that every
// member gets their own turn and reply and that every screenshot reaches the Studio exactly once.
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonSchema, tool, type ToolExecutionOptions, type ToolSet } from 'ai';
import { FakeWaAdapter } from '@ezychat/wa';
import { agentById } from '../src/ai/agents.js';
import { FILE_HANDLE_FIELD_MARKER } from '../src/ai/agent/turn-files.js';
import { setAgentGroups, setGroupChat } from '../src/ai/groups.js';
import { listenRows } from '../src/ai/group-listen.js';
import { GROUP_HANDOVER_REPLY } from '../src/ai/prompt.js';
import type { AiPrompt, AiProvider } from '../src/ai/provider-types.js';
import { AI_GROUP_LISTEN_WINDOW_MS, createAiService } from '../src/ai/service.js';
import type { AppContext } from '../src/context.js';
import type { ServerExtension } from '../src/extensions.js';
import { createMessageService } from '../src/messages/service.js';
import { getChats, getMessages } from '../src/wa-bridge/index.js';
import { makeTestApp, type TestApp } from './helpers.js';

const G = '120363000000009@g.us';
const OWN = '60000000000@s.whatsapp.net';
const HOSTS = {
  fatin: { jid: '60111000001@s.whatsapp.net', name: 'Fatin' },
  aisyah: { jid: '60111000002@s.whatsapp.net', name: 'Aisyah' },
  mira: { jid: '60111000003@s.whatsapp.net', name: 'Mira' },
} as const;
type Host = keyof typeof HOSTS;
const MINUTE = 60_000;

/** A distinct PNG per screenshot, so the Studio's SHA-256 dedupe tells them apart. */
const png = (label: string) =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from(label),
  ]);
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

// ── the stub Studio ────────────────────────────────────────────────────────────────────────────
interface Studio {
  /** One row per accepted screenshot (first time its SHA-256 was seen). */
  posted: Array<{ sha: string; asker: string | null | undefined }>;
  /** Every call, accepted or not. */
  calls: Array<{ handle: string; result: string }>;
  /** Next calls that throw (a time-out as the connector sees it); `reached` = the Studio saved it first. */
  failNext: Array<{ reached: boolean }>;
}
let studio: Studio;

const studioExtension: ServerExtension = {
  name: 'studio',
  async agentTools(_ctx, input) {
    return {
      tools: {
        submit_screenshot: tool({
          description: 'Submit one LIVE dashboard screenshot to KAKI DECO Studio.',
          inputSchema: jsonSchema<{ image: string }>({
            type: 'object',
            properties: { image: { type: 'string', description: FILE_HANDLE_FIELD_MARKER } },
            required: ['image'],
          }),
          execute: async ({ image }) => {
            const file = input.files?.resolve(image);
            if (!file || !file.ok) {
              studio.calls.push({ handle: image, result: 'refused' });
              return { ok: false, error: file?.text ?? 'no file' };
            }
            const hash = sha(file.bytes);
            const fail = studio.failNext.shift();
            const seen = studio.posted.some((p) => p.sha === hash);
            if (!seen && (!fail || fail.reached))
              studio.posted.push({ sha: hash, asker: input.asker });
            if (fail) {
              studio.calls.push({ handle: image, result: 'timeout' });
              throw new Error('Studio did not answer in 10 s');
            }
            studio.calls.push({ handle: image, result: seen ? 'already_received' : 'posted' });
            return { ok: true, status: seen ? 'already_received' : 'posted' };
          },
        }),
      },
      info: {
        submit_screenshot: { title: 'Submit screenshot', sourceLabel: 'Studio', change: true },
      },
    };
  },
  hasAgentLookups: () => true,
};

// ── the scripted model (me) ─────────────────────────────────────────────────────────────────────
interface Turn {
  asking: string | null;
  handles: string[];
  results: string[];
  late: boolean;
}
let turns: Turn[];
/** Next model calls that fail before any tool runs (provider down). */
let modelFailures: number;

const provider: AiProvider = {
  generate: vi.fn(async (_s: unknown, _k: unknown, prompt: AiPrompt, signal: AbortSignal) => {
    if (modelFailures > 0) {
      modelFailures--;
      throw Object.assign(new Error('upstream 503'), { status: 503 });
    }
    const group = (
      JSON.parse(prompt.input) as {
        currentSituation: { group?: { askingMember?: string; late?: string } };
      }
    ).currentSituation.group;
    const submit = (prompt.tools as ToolSet | undefined)?.submit_screenshot;
    const handles = String(submit?.description ?? '').match(/file_\d+/g) ?? [];
    const turn: Turn = {
      asking: group?.askingMember ?? null,
      handles,
      results: [],
      late: !!group?.late,
    };
    turns.push(turn);
    for (const handle of handles) {
      try {
        const out = (await submit!.execute!({ image: handle }, {
          toolCallId: handle,
          messages: [],
          context: undefined,
        } as ToolExecutionOptions<unknown>)) as { ok: boolean; status?: string };
        turn.results.push(out.ok ? out.status! : 'refused');
      } catch {
        turn.results.push('error');
      }
      // Like the AI SDK: a failed look-up aborts the turn's signal and the model call ends with it.
      if (signal.aborted) throw signal.reason ?? new Error('aborted');
    }
    return {
      reply: `${turn.asking ?? '?'}: ${handles.length} screenshot diterima`,
      action: 'answer',
    };
  }) as AiProvider['generate'],
  connection: () => ({ state: 'connected', loginUrl: null, error: null }),
  login: vi.fn(),
  logout: vi.fn(),
  shutdown: vi.fn(async () => {}),
};

// ── app ──────────────────────────────────────────────────────────────────────────────────────────
let t: TestApp;
let dataDir: string;
let seq = 0;
const actor = { userId: 1, ip: null };

afterEach(async () => {
  await t?.close();
  vi.useRealTimers();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

async function boot(first: boolean) {
  t = await makeTestApp({
    wa: new FakeWaAdapter({ me: { jid: OWN, name: 'Kaki Deco' } }),
    config: { dataDir, maxAgents: 3 },
    extensions: [studioExtension],
    beforeBuild: async (ctx: AppContext) => {
      await ctx.services.ai!.shutdown();
      ctx.services.messages!.shutdown();
      ctx.services.messages = createMessageService(ctx, {
        now: () => Date.now(),
        queue: { spacingMs: 0 },
      });
      ctx.services.ai = createAiService(ctx, { provider, isOnline: () => true });
    },
  });
  if (!first) return;
  t.ctx.services.auth!.createUser({
    username: 'admin',
    displayName: 'Admin',
    role: 'admin',
    password: 'password123',
    mustChangePassword: false,
  });
  const ai = t.ctx.services.ai!;
  ai.saveConnection({ mode: 'api', model: '', apiKey: 'test-api-key-123' }, actor);
  ai.saveMember({ displayName: 'Aina', enabled: false, instructions: '' }, actor);
  ai.addText(null, { name: 'Context', text: 'Front desk.' }, actor);
  ai.saveMember({ displayName: 'Aina', enabled: true, instructions: '' }, actor);
  const created = ai.createAgent(
    {
      displayName: 'GMV screenshot intake',
      enabled: false,
      preset: 'custom',
      instructions: 'Submit every LIVE screenshot.',
      inboxId: null,
    },
    actor,
  );
  ai.addText(created.agent.id, { name: 'Intake', text: 'Submit each screenshot.' }, actor);
  ai.saveAgent(
    created.agent.id,
    {
      displayName: 'GMV screenshot intake',
      enabled: true,
      preset: 'custom',
      instructions: 'Submit every LIVE screenshot.',
    },
    actor,
  );
  setAgentGroups(t.ctx, created.agent.id, true, actor);
  getChats(t.ctx).upsertFromWa({ jid: G, type: 'group', name: 'fatin_live' });
  setGroupChat(
    t.ctx,
    G,
    { enabled: true, agentId: agentById(t.ctx.db, created.agent.id)!.id, listen: true },
    actor,
  );
}

async function start() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  dataDir = mkdtempSync(join(tmpdir(), 'listen-sim-'));
  studio = { posted: [], calls: [], failNext: [] };
  turns = [];
  modelFailures = 0;
  await boot(true);
}

/** One screenshot (optionally with a caption) from a host; returns its message id and SHA-256. */
async function shot(host: Host, label: string, o: { caption?: string; ageMs?: number } = {}) {
  const id = `wa-${++seq}`;
  const bytes = png(label);
  await getMessages(t.ctx).ingest(
    {
      id,
      chatJid: G,
      body: o.caption ?? '',
      type: 'image',
      fromMe: false,
      senderJid: HOSTS[host].jid,
      senderName: HOSTS[host].name,
      timestamp: Date.now() - (o.ageMs ?? 0),
      quotedId: null,
      media: { mime: 'image/png', fileName: null, download: async () => bytes },
    },
    'live',
  );
  return { id, sha: sha(bytes) };
}

const replies = () =>
  t.ctx.db
    .prepare(
      `SELECT body, quoted_id AS quoted FROM messages WHERE chat_jid = ? AND from_me = 1 ORDER BY timestamp, id`,
    )
    .all(G) as Array<{ body: string; quoted: string | null }>;
const postedShas = () => studio.posted.map((p) => p.sha).sort();
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const quiet = () => wait(AI_GROUP_LISTEN_WINDOW_MS + 200);

describe('listening group, scripted model, stub Studio', { timeout: 60_000 }, () => {
  it('burst from three hosts inside 8 s: one turn and one reply each, every shot posted once', async () => {
    await start();
    const a1 = await shot('fatin', 'fatin-1');
    await wait(1000);
    const b1 = await shot('aisyah', 'aisyah-1');
    await wait(1000);
    const a2 = await shot('fatin', 'fatin-2');
    const c1 = await shot('mira', 'mira-1', { caption: 'LIVE tadi' });
    await wait(500);
    const b2 = await shot('aisyah', 'aisyah-2');
    await quiet();
    await wait(1000);

    expect(turns.map((x) => x.asking).sort()).toEqual(['Aisyah', 'Fatin', 'Mira']);
    // each turn saw only its own host's photos and every call was accepted
    expect(turns.map((x) => [x.asking, x.handles.length])).toEqual(
      expect.arrayContaining([
        ['Fatin', 2],
        ['Aisyah', 2],
        ['Mira', 1],
      ]),
    );
    expect(studio.calls.every((c) => c.result === 'posted')).toBe(true);
    expect(postedShas()).toEqual([a1, a2, b1, b2, c1].map((s) => s.sha).sort());
    // the write acted for the member being answered
    expect(new Set(studio.posted.map((p) => p.asker))).toEqual(
      new Set([HOSTS.fatin.jid, HOSTS.aisyah.jid, HOSTS.mira.jid]),
    );
    const r = replies();
    expect(r).toHaveLength(3);
    // each reply quotes that host's newest message
    expect(r.map((x) => x.quoted).sort()).toEqual([a2.id, b2.id, c1.id].sort());
    expect(listenRows(t.ctx.db, G)).toEqual([]);
  });

  it('one host sends 5 shots (3 per turn): two turns, all 5 posted once', async () => {
    await start();
    const shots = [];
    for (let i = 0; i < 5; i++) shots.push(await shot('fatin', `burst-${i}`));
    await quiet();
    await wait(1000);
    expect(turns.map((x) => x.handles.length)).toEqual([3, 2]);
    expect(postedShas()).toEqual(shots.map((s) => s.sha).sort());
    expect(replies()).toHaveLength(2);
    expect(listenRows(t.ctx.db, G)).toEqual([]);
  });

  it('Studio time-out after it saved the shot: retried in 1 min, dedupe keeps one record', async () => {
    await start();
    studio.failNext.push({ reached: true });
    const s = await shot('fatin', 'timeout-1');
    await quiet();
    expect(turns).toHaveLength(1);
    expect(replies()).toHaveLength(0); // no reply and no hand-over yet: it will be tried again
    expect(listenRows(t.ctx.db, G)).toHaveLength(1);
    await wait(MINUTE + 1000);
    expect(turns).toHaveLength(2);
    expect(studio.calls.map((c) => c.result)).toEqual(['timeout', 'already_received']);
    expect(postedShas()).toEqual([s.sha]);
    expect(replies().map((x) => x.body)).toEqual(['Fatin: 1 screenshot diterima']);
    expect(listenRows(t.ctx.db, G)).toEqual([]);
  });

  it('Studio time-out before it saved: retried, posted once; three failures hand over', async () => {
    await start();
    studio.failNext.push({ reached: false });
    const s = await shot('fatin', 'timeout-2');
    await quiet();
    await wait(MINUTE + 1000);
    expect(studio.calls.map((c) => c.result)).toEqual(['timeout', 'posted']);
    expect(postedShas()).toEqual([s.sha]);

    // a Studio that stays down: tries at 0, +1 min, +5 min, then one hand-over line
    studio.failNext.push({ reached: false }, { reached: false }, { reached: false });
    const down = await shot('aisyah', 'down-1');
    await quiet();
    await wait(MINUTE + 1000);
    await wait(5 * MINUTE + 1000);
    expect(studio.calls.slice(2).map((c) => c.result)).toEqual(['timeout', 'timeout', 'timeout']);
    const last = replies().at(-1)!;
    expect(last).toEqual({ body: GROUP_HANDOVER_REPLY, quoted: down.id });
    expect(postedShas()).toEqual([s.sha]);
    expect(listenRows(t.ctx.db, G)).toEqual([]);
  });

  it('model down twice: tried again after 1 and 5 min, then answered once', async () => {
    await start();
    modelFailures = 2;
    const s = await shot('mira', 'model-1');
    await quiet();
    await wait(MINUTE + 1000);
    expect(turns).toHaveLength(0);
    await wait(5 * MINUTE + 1000);
    expect(turns).toHaveLength(1);
    expect(postedShas()).toEqual([s.sha]);
    expect(replies().map((x) => x.body)).toEqual(['Mira: 1 screenshot diterima']);
  });

  it('restart with a backlog: nothing lost, nothing posted twice', async () => {
    await start();
    const a = await shot('fatin', 'restart-a');
    const b = await shot('aisyah', 'restart-b');
    await wait(3000); // the app stops before the 8 s quiet window ends
    expect(turns).toHaveLength(0);
    await t.close();
    await boot(false);
    await wait(1000);
    await quiet();
    expect(turns.map((x) => x.asking).sort()).toEqual(['Aisyah', 'Fatin']);
    expect(postedShas()).toEqual([a.sha, b.sha].sort());
    expect(replies()).toHaveLength(2);
    expect(listenRows(t.ctx.db, G)).toEqual([]);
  });

  it('a shot from 2 h ago is answered as late; one from yesterday gets the hand-over line only', async () => {
    await start();
    const late = await shot('fatin', 'late-1', { ageMs: 2 * 60 * MINUTE });
    await quiet();
    expect(turns).toEqual([expect.objectContaining({ asking: 'Fatin', late: true })]);
    expect(postedShas()).toEqual([late.sha]);

    const old = await shot('aisyah', 'old-1', { ageMs: 25 * 60 * MINUTE });
    await quiet();
    expect(turns).toHaveLength(1); // no model call, nothing submitted for the old one
    expect(replies().at(-1)).toEqual({ body: GROUP_HANDOVER_REPLY, quoted: old.id });
    expect(postedShas()).toEqual([late.sha]);
  });
});
