import { afterEach, expect, it, vi } from 'vitest';
import pino from 'pino';
import { z } from 'zod';
import { tool } from 'ai';
import { Bus } from '../../bus.js';
import type { AppContext } from '../../context.js';
import type { ServerExtension } from '../../extensions.js';
import {
  AGENT_TOOLS_SETUP_MS,
  extensionAgentTools,
  type AgentToolsInput,
} from './extension-tools.js';

const log = pino({ level: 'silent' });
const ctxWith = (extensions: ServerExtension[]) =>
  ({ extensions, bus: new Bus(), log }) as unknown as AppContext;
const input = (): AgentToolsInput => ({
  agent: 'sales',
  chatJid: null,
  turn: 'try',
  chatKind: null,
  sender: null,
  signal: new AbortController().signal,
});

afterEach(() => {
  vi.useRealTimers();
});

it('skips an extension whose tools fail to load and keeps the others', async () => {
  const turn = await extensionAgentTools(
    ctxWith([
      {
        name: 'broken',
        agentTools: async () => {
          throw new Error('cannot connect');
        },
      },
      {
        name: 'fine',
        agentTools: async () => ({
          tools: { fine_tool: tool({ inputSchema: z.object({}), execute: async () => 'ok' }) },
        }),
      },
    ]),
    log,
    input(),
    { onFailure: () => {} },
  );
  expect(Object.keys(turn.tools)).toEqual(['fine_tool']);
});

it('leaves out an extension that is not ready in time and disposes it when it arrives', async () => {
  vi.useFakeTimers();
  const dispose = vi.fn(async () => {});
  let release!: () => void;
  const slow: ServerExtension = {
    name: 'slow',
    agentTools: () =>
      new Promise((resolve) => {
        release = () =>
          resolve({
            tools: { slow_tool: tool({ inputSchema: z.object({}), execute: async () => 'ok' }) },
            dispose,
          });
      }),
  };
  const pending = extensionAgentTools(ctxWith([slow]), log, input(), { onFailure: () => {} });
  await vi.advanceTimersByTimeAsync(AGENT_TOOLS_SETUP_MS);
  const turn = await pending;
  expect(Object.keys(turn.tools)).toEqual([]);
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(dispose).toHaveBeenCalledTimes(1);
});

it('labels a tool without info by its name and extension, and dedupes the look-up lines', async () => {
  const turn = await extensionAgentTools(
    ctxWith([
      {
        name: 'shop',
        agentTools: async () => ({
          tools: { find: tool({ inputSchema: z.object({}), execute: async () => 'ok' }) },
        }),
      },
    ]),
    log,
    input(),
    { onFailure: () => {} },
  );
  const execute = turn.tools.find!.execute as (i: object, o: object) => Promise<unknown>;
  await execute({}, { toolCallId: '1', messages: [] });
  await execute({}, { toolCallId: '2', messages: [] });
  expect(turn.used()).toEqual([{ title: 'find', sourceLabel: 'shop' }]);
  expect(turn.calls()).toHaveLength(2);
});

it('does not count a call that fails because the turn was cancelled', async () => {
  const controller = new AbortController();
  const onFailure = vi.fn();
  const turn = await extensionAgentTools(
    ctxWith([
      {
        name: 'shop',
        agentTools: async () => ({
          tools: {
            find: tool({
              inputSchema: z.object({}),
              execute: async (): Promise<string> => {
                controller.abort();
                throw new Error('aborted');
              },
            }),
          },
        }),
      },
    ]),
    log,
    { ...input(), signal: controller.signal },
    { onFailure },
  );
  const execute = turn.tools.find!.execute as (i: object, o: object) => Promise<unknown>;
  await expect(execute({}, { toolCallId: '1', messages: [] })).rejects.toThrow();
  expect(turn.failed()).toBe(false);
  expect(onFailure).not.toHaveBeenCalled();
});

it('marks a tool that changes data in its chat line and audits each call, ok or failed', async () => {
  const rows: unknown[][] = [];
  const db = { prepare: () => ({ run: (...args: unknown[]) => rows.push(args) }) };
  let fail = false;
  const portal: ServerExtension = {
    name: 'portal',
    agentTools: async () => ({
      tools: {
        find: tool({ inputSchema: z.object({}), execute: async () => 'ok' }),
        create_customer: tool({
          inputSchema: z.object({}),
          execute: async () => {
            if (fail) throw new Error('refused');
            return 'ok';
          },
        }),
      },
      info: {
        find: { title: 'Find a product', sourceLabel: 'Portal' },
        create_customer: { title: 'Create a customer', sourceLabel: 'Portal', change: true },
      },
    }),
  };
  const ctx = { extensions: [portal], bus: new Bus(), log, db } as unknown as AppContext;
  const turn = await extensionAgentTools(
    ctx,
    log,
    { ...input(), chatJid: 'group@g.us', turn: 'live', chatKind: 'group', agentId: 7 },
    { onFailure: () => {} },
  );
  const run = (name: string) =>
    (turn.tools[name]!.execute as (i: object, o: object) => Promise<unknown>)(
      {},
      { toolCallId: name, messages: [] },
    );
  await run('find');
  await run('create_customer');
  // The chat line of a change says so; a look-up line stays a look-up.
  expect(turn.used()).toEqual([
    { title: 'Find a product', sourceLabel: 'Portal' },
    { title: 'Create a customer', sourceLabel: 'Portal', change: true },
  ]);
  fail = true;
  await expect(run('create_customer')).rejects.toThrow('refused');
  // One audit row per change call (never for a look-up): ids and names only, with the result.
  const audited = rows.map((r) => ({ action: r[1], meta: JSON.parse(r[3] as string) }));
  expect(audited.map((a) => a.action)).toEqual(['ai.tool_change', 'ai.tool_change']);
  expect(audited[0]!.meta).toMatchObject({
    agentId: 7,
    chatJid: 'group@g.us',
    tool: 'create_customer',
    source: 'portal',
    ok: true,
  });
  expect(audited[1]!.meta.ok).toBe(false);
  expect(Object.keys(audited[0]!.meta).sort()).toEqual(
    ['agentId', 'chatJid', 'ms', 'ok', 'source', 'tool'].sort(),
  );
});

it('does not audit a change tool in a turn without a chat, and an audit failure never fails the tool', async () => {
  const rows: unknown[][] = [];
  let broken = false;
  const db = {
    prepare: () => ({
      run: (...args: unknown[]) => {
        if (broken) throw new Error('SQLITE_BUSY');
        rows.push(args);
      },
    }),
  };
  const portal: ServerExtension = {
    name: 'portal',
    agentTools: async () => ({
      tools: { create_customer: tool({ inputSchema: z.object({}), execute: async () => 'ok' }) },
      info: {
        create_customer: { title: 'Create a customer', sourceLabel: 'Portal', change: true },
      },
    }),
  };
  const ctx = { extensions: [portal], bus: new Bus(), log, db } as unknown as AppContext;
  const run = async (chatJid: string | null) => {
    let failed = 0;
    const turn = await extensionAgentTools(
      ctx,
      log,
      chatJid === null ? input() : { ...input(), chatJid, turn: 'live', chatKind: 'direct' },
      { onFailure: () => failed++ },
    );
    const execute = turn.tools.create_customer!.execute as (
      i: object,
      o: object,
    ) => Promise<unknown>;
    const output = await execute({}, { toolCallId: '1', messages: [] });
    return { output, failed, turnFailed: turn.failed(), used: turn.used() };
  };
  // Try it (no chat): the extension reports the tool as not run, so nothing is audited.
  expect((await run(null)).output).toBe('ok');
  expect(rows).toHaveLength(0);
  // The audit write fails: the change worked, so the tool is ok and keeps its chat line.
  broken = true;
  const result = await run('customer@s.whatsapp.net');
  expect(result).toMatchObject({ output: 'ok', failed: 0, turnFailed: false });
  expect(result.used).toEqual([
    { title: 'Create a customer', sourceLabel: 'Portal', change: true },
  ]);
  expect(rows).toHaveLength(0);
});
