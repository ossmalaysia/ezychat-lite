import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { PollInput } from '@ezychat/shared';
import type { FakeWaAdapter } from '@ezychat/wa';
import type { AppContext } from '../../../../packages/server/src/context.js';
import { requireUser } from '../../../../packages/server/src/auth/guards.js';
import { STAFF_GROUP } from './scheduled-tasks.js';

/**
 * Proposed (whatsapp-polls), mock only. Sending a poll and its votes use the app's real server routes
 * (`POST /api/chats/:jid/polls`, the `message:poll` socket event) on fake WhatsApp. This file only seeds demo
 * polls, lets the demo group members vote by themselves a few seconds after a poll is sent, and answers the
 * Ask Ezy cards of the scripted panel (`/api/mock/ask-ezy/changes/*`).
 */
const FARAH = '60123110021@s.whatsapp.net';
export const TEAM_POLL: PollInput = {
  question: 'Who can work tomorrow, 9am to 6pm?',
  options: ['Yes', 'No', 'Half day'],
  multiple: false,
};

const DINNER = [
  'Tuesday, after we close (around 10.30pm)',
  'Wednesday',
  'Thursday, but only if somebody can cover the evening shift at the Bayan Lepas outlet',
  'Sunday lunch',
] as const;

const fake = (ctx: AppContext) => ctx.wa as unknown as FakeWaAdapter;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const voters = STAFF_GROUP.members.map((m) => ({
  senderJid: `${m.phone}@s.whatsapp.net`,
  senderName: m.name,
}));

function vote(
  ctx: AppContext,
  chatJid: string,
  targetId: string,
  options: string[],
  voter: { senderJid: string; senderName: string },
): void {
  fake(ctx).simulatePollVote({ chatJid, targetId, options, ...voter });
}

/** Sends as `userId` and waits for WhatsApp's id. */
async function send(
  ctx: AppContext,
  jid: string,
  poll: PollInput,
  userId: number,
  clientId: string,
): Promise<string> {
  ctx.services.messages!.sendPoll(jid, { ...poll, clientId }, userId);
  for (let i = 0; i < 80; i++) {
    const sent = ctx.db.prepare('SELECT id FROM messages WHERE client_id = ?').get(clientId) as
      { id: string } | undefined;
    if (sent && !sent.id.startsWith('local-')) return sent.id;
    await wait(50);
  }
  throw new Error('The demo poll was not sent');
}

let seeding = true;

export async function seedPolls(ctx: AppContext, adminId: number): Promise<void> {
  const aiUser = (
    ctx.db.prepare("SELECT id FROM users WHERE kind = 'ai' ORDER BY id LIMIT 1").get() as {
      id: number;
    }
  ).id;
  const staff = STAFF_GROUP.jid;
  // The AI agent's scheduled poll, with three votes.
  // The queue sends an AI message only during that agent's own turn, so the demo sends it as the admin and signs it after.
  const daily = await send(ctx, staff, TEAM_POLL, adminId, 'sched-st-attendance-seed01');
  ctx.db.prepare('UPDATE messages SET sent_by_user_id = ? WHERE id = ?').run(aiUser, daily);
  vote(ctx, staff, daily, ['Yes'], voters[0]!);
  vote(ctx, staff, daily, ['Yes'], voters[1]!);
  vote(ctx, staff, daily, ['Half day'], voters[2]!);
  // A member's own poll: several answers allowed, long texts.
  const [tue, wed, thu, sun] = DINNER;
  const dinner = fake(ctx).simulateIncoming({
    chatJid: staff,
    ...voters[3]!,
    type: 'poll',
    body: 'Team dinner next week: which evenings can you make it? Choose every evening that works for you and your family.',
    poll: {
      selectable: 0,
      options: [tue, wed, thu, sun].map((name) => ({
        name,
        hash: createHash('sha256').update(name).digest('hex'),
      })),
    },
  });
  await wait(300);
  vote(ctx, staff, dinner.id, [tue, wed], voters[0]!);
  vote(ctx, staff, dinner.id, [wed], voters[1]!);
  vote(ctx, staff, dinner.id, [wed, thu], voters[3]!);
  // A teammate's poll in a direct chat; the customer has not voted yet.
  await send(
    ctx,
    FARAH,
    {
      question: 'Which catering set do you prefer?',
      options: ['Set A (RM12)', 'Set B (RM15)'],
      multiple: false,
    },
    adminId,
    'poll-seed-farah',
  );
  await wait(300);
  seeding = false;
}

export function registerPolls(app: FastifyInstance, ctx: AppContext): void {
  // The demo members vote by themselves after a poll goes out, one every 1.5 s (never while seeding).
  ctx.bus.on('message:status', (p) => {
    if (seeding || p.status !== 'sent' || !p.newId) return;
    const row = ctx.db
      .prepare("SELECT id, chat_jid, type FROM messages WHERE id = ? AND type = 'poll'")
      .get(p.newId) as { id: string; chat_jid: string } | undefined;
    if (!row) return;
    const message = ctx.services.messages!.listPolls(row.chat_jid, {
      messageId: row.id,
      limit: 1,
    })[0];
    const options = message?.poll?.options.map((o) => o.name);
    if (!options || message!.poll!.voters > 0) return;
    const people = row.chat_jid.endsWith('@g.us')
      ? voters
      : [{ senderJid: row.chat_jid, senderName: 'Customer' }];
    people.forEach((person, i) =>
      setTimeout(
        () => vote(ctx, row.chat_jid, row.id, [options[i === 2 ? 1 : 0]!], person),
        1500 * (i + 1),
      ).unref(),
    );
  });

  // Ask Ezy's poll card: Send poll sends it once in the person's name; a sent poll has no Undo.
  const cards = new Map<string, 'proposed' | 'applied' | 'discarded'>();
  const Params = z.object({
    id: z.string().max(64),
    action: z.enum(['apply', 'discard', 'undo']),
  });
  app.post(
    '/api/mock/ask-ezy/changes/:id/:action',
    { preHandler: requireUser(ctx) },
    async (req) => {
      const { id, action } = Params.parse(req.params);
      const now = cards.get(id) ?? 'proposed';
      const next = action === 'apply' ? 'applied' : action === 'discard' ? 'discarded' : 'proposed';
      if (id.startsWith('mock-poll-') && now !== 'applied' && next === 'applied')
        ctx.services.messages!.sendPoll(
          STAFF_GROUP.jid,
          { ...TEAM_POLL, clientId: `ask-ezy-${id}` },
          req.user!.id,
        );
      cards.set(id, next);
      return { id, status: next, ...(id.startsWith('mock-task-') ? { agentOn: true } : {}) };
    },
  );
}
