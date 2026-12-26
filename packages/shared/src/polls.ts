import { z } from 'zod';

/**
 * WhatsApp polls (docs/polls.md). A poll is a question with 2 to 12 answers; a person may choose one or
 * any number. One rule set for the app, an AI agent, a scheduled task, MCP and Ask Ezy. The limits are
 * WhatsApp's own.
 */
export const POLL_LIMITS = { options: 12, question: 255, option: 100 } as const;

export const PollInput = z.object({
  question: z.string().trim().min(1).max(POLL_LIMITS.question),
  options: z
    .array(z.string().trim().min(1).max(POLL_LIMITS.option))
    .min(2)
    .max(POLL_LIMITS.options)
    .refine((options) => new Set(options).size === options.length, {
      message: 'Each answer of a poll must be different',
    }),
  /** A person may choose several answers; false = exactly one. */
  multiple: z.boolean().default(false),
});
export type PollInput = z.infer<typeof PollInput>;

/** POST /chats/:jid/polls */
export const SendPollBody = PollInput.extend({
  clientId: z.string().min(1).max(64),
  quotedId: z.string().max(256).optional(),
});
export type SendPollBody = z.infer<typeof SendPollBody>;

/** Someone who chose an answer. `fromMe` = the linked number (its phone). */
export const PollVoter = z.object({
  jid: z.string().nullable(),
  name: z.string().nullable(),
  fromMe: z.boolean(),
});
export type PollVoter = z.infer<typeof PollVoter>;

/** A poll with its votes now; the question is the message's `body`. */
export const MessagePoll = z.object({
  multiple: z.boolean(),
  /** People who have chosen at least one answer. */
  voters: z.number().int().nonnegative(),
  options: z.array(z.object({ name: z.string(), voters: z.array(PollVoter) })),
});
export type MessagePoll = z.infer<typeof MessagePoll>;

/** Socket `message:poll`: a poll of the chat got a vote, a changed vote or lost one. */
export const MessagePollPayload = z.object({
  chatJid: z.string(),
  messageId: z.string(),
  poll: MessagePoll,
});
export type MessagePollPayload = z.infer<typeof MessagePollPayload>;

/** A poll with its result, for AI apps and Ask Ezy. */
export interface PollResult {
  question: string;
  multiple: boolean;
  voters: number;
  options: { answer: string; votes: number; voters: string[] }[];
}

/**
 * `group`: people are named as in the chat (never by number); a direct chat's voter is the customer,
 * and the linked number is always the team.
 */
export function pollResult(question: string, poll: MessagePoll, group: boolean): PollResult {
  return {
    question,
    multiple: poll.multiple,
    voters: poll.voters,
    options: poll.options.map((option) => ({
      answer: option.name,
      votes: option.voters.length,
      voters: option.voters.map((v) => {
        if (v.fromMe) return 'team';
        return group ? v.name?.trim() || 'a group member' : 'customer';
      }),
    })),
  };
}

/** What the AI agent reads for a poll: "[poll, choose one: Coming 2 (Ali, Siti), Not coming 0] Saturday?". */
export function pollText(question: string, poll: MessagePoll, group: boolean): string {
  const clean = (value: string, max: number) =>
    value
      .replace(/[\n[\],()]/g, ' ')
      .slice(0, max)
      .trim();
  const options = pollResult(question, poll, group).options.map((o) => {
    const names = o.voters.slice(0, 100).map((name) => clean(name, 40));
    return `${clean(o.answer, POLL_LIMITS.option)} ${o.votes}${names.length ? ` (${names.join(', ')})` : ''}`;
  });
  return `[poll, ${poll.multiple ? 'choose any' : 'choose one'}: ${options.join(', ')}] ${question}`;
}

/** A poll as plain text, where nothing is sent (Try it, a scheduled preview). */
export const pollDraft = (poll: PollInput): string =>
  [`📊 ${poll.question}`, ...poll.options.map((option) => `• ${option}`)].join('\n');
