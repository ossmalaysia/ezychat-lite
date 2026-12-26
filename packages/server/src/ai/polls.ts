import { tool, type ToolSet } from 'ai';
import { PollInput, pollDraft } from '@ezychat/shared';
import type { AppContext } from '../context.js';
import { capabilitiesOf } from '../inboxes/types.js';
import type { AgentRow } from './agents.js';

export const CREATE_POLL = 'create_poll';
/** Polls one turn may send. */
export const AI_POLLS_PER_TURN = 3;

/** Whether the number of an inbox can send WhatsApp polls now (linked phone: yes; Business API: no). */
export function inboxTakesPolls(ctx: AppContext, inboxId: number | null): boolean {
  if (inboxId === null) return false;
  try {
    return capabilitiesOf(ctx.inboxes.connections.adapter(inboxId)).polls === true;
  } catch {
    return false;
  }
}

/** The agent's Polls switch counts only on a number that has polls. */
export const agentSendsPolls = (ctx: AppContext, agent: AgentRow | null): boolean =>
  !!agent?.sendPolls && inboxTakesPolls(ctx, agent.inboxId);

/** The polls one turn asked for. Nothing is sent here: they go out with the turn's answer, or not at all. */
export interface TurnPolls {
  tools: ToolSet;
  polls(): PollInput[];
}

export const NO_TURN_POLLS: TurnPolls = { tools: {}, polls: () => [] };

/**
 * `create_poll` of one agent turn. The tool only collects (docs/polls.md): the caller sends the polls
 * after its own checks (still allowed to answer, no hand-over, no leak). `live` false: Try it or a
 * preview, where the poll is shown and never sent.
 */
export function turnPolls(options: { live: boolean; onCall?: (name: string) => void }): TurnPolls {
  const made: PollInput[] = [];
  return {
    polls: () => [...made],
    tools: {
      [CREATE_POLL]: tool({
        description:
          'Sends a WhatsApp poll to this chat, right after your message: people tap an answer and may ' +
          'change it later, and the votes show in the conversation. For when your instructions or the ' +
          'scheduled task ask for a poll or a vote. If the poll says it all, choose no_reply with an ' +
          'empty reply: the poll still goes out.',
        inputSchema: PollInput,
        execute: async (poll) => {
          options.onCall?.(CREATE_POLL);
          if (made.some((p) => p.question === poll.question))
            return 'Already made: do not repeat it.';
          if (made.length >= AI_POLLS_PER_TURN)
            return `Not made: at most ${AI_POLLS_PER_TURN} polls with one answer.`;
          made.push(poll);
          return options.live
            ? 'The poll goes out with your answer.'
            : 'This is a test or a draft: the poll is shown, not sent. Answer as if it goes out, and never say it was sent.';
        },
      }),
    },
  };
}

/** Everything a poll says, for the leak check. */
export const pollWords = (polls: readonly PollInput[]): string =>
  polls.map((poll) => [poll.question, ...poll.options].join('\n')).join('\n');

/** A draft answer with its polls as text (Try it, a scheduled preview). */
export const withPollDrafts = (text: string, polls: readonly PollInput[]): string =>
  [text.trim(), ...polls.map((poll) => pollDraft(poll))].filter(Boolean).join('\n\n');
