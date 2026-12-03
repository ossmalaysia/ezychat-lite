import {
  generateText,
  Output,
  stepCountIs,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
} from 'ai';
import { z } from 'zod';
import { AI_MODEL_HANDOFF_REASONS, AiDecision, AiDecisionAction } from '@ezychat/shared';
import { withReasoningHeadroom } from './draft.js';
import {
  AI_IMAGE_DETAIL,
  pdfTextLayer,
  type AgentTurnTiming,
  type AiPdfInput,
  type AiPrompt,
} from '../provider-types.js';
import { toWhatsAppText } from '../whatsapp-format.js';
import { isMalformedAnswer } from './models.js';

/**
 * At most this many model calls per customer turn (tool calls + the final decision). 8 like Ask Ezy
 * (owner decision 2026-12-03): one request through a connector can need a look-up, two or three
 * changes and a check (customer, deal, quotation), which did not fit 4. The last step gets no tools,
 * so a turn that used every step still ends with a decision instead of `NoOutputGeneratedError`.
 */
export const AGENT_MAX_STEPS = 8;

/**
 * The whole agent turn's time bound (every model call and tool call of one reply). 120 s, was 60 s
 * with 4 steps: a measured 6-step connector turn took 42 s, so 8 steps do not fit 60 s. A turn cut
 * by the bound hands the chat over although its tools may already have changed data.
 */
export const AGENT_TURN_TIMEOUT_MS = 120_000;

/** The structured decision, strict-schema friendly (every field present; null when unused). */
const DecisionOutput = z.object({
  reply: z.string(),
  action: AiDecisionAction,
  handoffReason: z.enum(AI_MODEL_HANDOFF_REASONS).nullable(),
});

/** The decision's own output cap (a reasoning model gets `REASONING_HEADROOM` on top). */
export const AGENT_TURN_MAX_OUTPUT_TOKENS = 2000;

export interface AgentTurn {
  model: LanguageModel;
  prompt: Pick<AiPrompt, 'instructions' | 'input' | 'images' | 'pdfs' | 'reasoningEffort'>;
  /**
   * How this provider mode takes the prompt's PDFs: `file` (default; OpenAI API key and Claude) or
   * `text` (the ChatGPT sign-in backend gets only their text layer).
   */
  pdfInput?: AiPdfInput;
  /** Read tools already bound to this chat by the server (see `agent/tools.ts`); none is fine. */
  tools?: ToolSet;
  signal: AbortSignal;
  /** Receives the turn's timing once it has a decision (never called for a failed turn). */
  onTiming?: (timing: AgentTurnTiming) => void;
  /** The model reasons: its reasoning tokens count against the output cap, so the cap gets headroom. */
  reasons?: boolean;
}

export interface AgentTurnResult {
  decision: AiDecision;
  /** Tool names in call order, for the decision log (never their inputs or outputs). */
  toolCalls: string[];
  steps: number;
  /** 1 when the first answer was malformed and the turn was asked once more, else 0. */
  retries: number;
}

/** What a failed attempt already did: its model and tool messages, so no tool runs a second time. */
interface TurnMemory {
  messages: ModelMessage[];
  toolCalls: string[];
  steps: number;
}

/** Sent when the decision is asked again after tools ran (never shown to anyone). */
const DECIDE_AGAIN =
  'Your last answer did not have the required format. Do not call a tool. Return the decision now.';

/**
 * One customer turn on the AI SDK agent loop: the model may call tools, then must return the
 * decision. The server still decides what happens with it (model proposes, code decides).
 * A malformed or missing decision is asked for once more within the same time bound; a service
 * error (HTTP status), a timeout or an abort is never retried (it hands the chat to the team).
 * When tools already ran, only the decision is asked again, with their results: a tool that
 * changes data (create a customer, draft a quotation) never runs twice for one turn.
 */
export async function runAgentTurn(turn: AgentTurn): Promise<AgentTurnResult> {
  const memory: TurnMemory = { messages: [], toolCalls: [], steps: 0 };
  try {
    return await attemptTurn(turn, 0, memory);
  } catch (error) {
    if (turn.signal.aborted || !isMalformedAnswer(error)) throw error;
    return memory.toolCalls.length ? decideAgain(turn, memory) : attemptTurn(turn, 1);
  }
}

/**
 * The user message: the input JSON, then the images, then the PDFs as files (`file`) or as one
 * text part with their text layer (`text`). Without images and PDFs it is the input text alone.
 */
export function userContent(prompt: AgentTurn['prompt'], pdfInput: AiPdfInput) {
  return [
    { type: 'text' as const, text: prompt.input },
    ...(prompt.images ?? []).map((image) => ({
      type: 'image' as const,
      image: image.base64,
      mediaType: image.mime,
      providerOptions: { openai: { imageDetail: AI_IMAGE_DETAIL } },
    })),
    ...pdfParts(prompt.pdfs ?? [], pdfInput),
  ];
}

/** PDFs as file parts, or one text part with their text layer (none without text). */
function pdfParts(pdfs: NonNullable<AiPrompt['pdfs']>, pdfInput: AiPdfInput) {
  if (pdfInput === 'file') {
    return pdfs.map((pdf) => ({
      type: 'file' as const,
      data: pdf.base64,
      mediaType: 'application/pdf',
      filename: pdf.name,
    }));
  }
  const text = pdfTextLayer(pdfs);
  return text ? [{ type: 'text' as const, text }] : [];
}

async function attemptTurn(
  turn: AgentTurn,
  retries: number,
  memory?: TurnMemory,
): Promise<AgentTurnResult> {
  turn.signal.throwIfAborted();
  const started = Date.now();
  let last = started;
  const stepMs: number[] = [];
  const result = await generateText({
    model: turn.model,
    instructions: turn.prompt.instructions,
    messages: [
      {
        role: 'user',
        content: userContent(turn.prompt, turn.pdfInput ?? 'file'),
      },
    ],
    tools: turn.tools ?? {},
    stopWhen: stepCountIs(AGENT_MAX_STEPS),
    // The last step may not call a tool: a tool call there leaves no decision, and the chat would be
    // handed over although the tools before it did their work.
    prepareStep: ({ stepNumber }) =>
      stepNumber === AGENT_MAX_STEPS - 1 ? { toolChoice: 'none' as const } : undefined,
    output: Output.object({ schema: DecisionOutput }),
    abortSignal: turn.signal,
    // No transport retries: a failed call costs the business's usage and delays the reply; the
    // service hands the chat to the team instead (only a malformed answer is asked again, above).
    maxRetries: 0,
    maxOutputTokens: withReasoningHeadroom(
      AGENT_TURN_MAX_OUTPUT_TOKENS,
      turn.reasons,
      turn.prompt.reasoningEffort,
    ),
    ...(turn.prompt.reasoningEffort
      ? { providerOptions: { openai: { reasoningEffort: turn.prompt.reasoningEffort } } }
      : {}),
    onStepFinish: (step) => {
      const now = Date.now();
      stepMs.push(now - last);
      last = now;
      if (memory) {
        memory.messages.push(...step.response.messages.slice(memory.messages.length));
        memory.toolCalls.push(...step.toolCalls.map((call) => call.toolName));
        memory.steps++;
      }
    },
  });
  turn.signal.throwIfAborted();
  // Replies go to WhatsApp: Markdown the model wrote anyway (e.g. **bold**) becomes WhatsApp format.
  const parsed = AiDecision.parse(result.output);
  const decision = { ...parsed, reply: toWhatsAppText(parsed.reply) };
  try {
    turn.onTiming?.({ ms: Date.now() - started, stepMs, steps: result.steps.length, retries });
  } catch {
    // Timing is only for the log; it never changes the reply.
  }
  return {
    decision,
    toolCalls: result.steps.flatMap((step) => step.toolCalls.map((call) => call.toolName)),
    steps: result.steps.length,
    retries,
  };
}

/** The decision alone, asked again after an attempt whose tools ran: their results, no tool call. */
async function decideAgain(turn: AgentTurn, memory: TurnMemory): Promise<AgentTurnResult> {
  turn.signal.throwIfAborted();
  const started = Date.now();
  const result = await generateText({
    model: turn.model,
    instructions: turn.prompt.instructions,
    messages: [
      { role: 'user', content: userContent(turn.prompt, turn.pdfInput ?? 'file') },
      ...memory.messages,
      { role: 'user', content: DECIDE_AGAIN },
    ],
    // The tools stay declared (their calls and results are in the messages) but cannot be called.
    tools: turn.tools ?? {},
    toolChoice: 'none',
    stopWhen: stepCountIs(1),
    output: Output.object({ schema: DecisionOutput }),
    abortSignal: turn.signal,
    maxRetries: 0,
    maxOutputTokens: withReasoningHeadroom(
      AGENT_TURN_MAX_OUTPUT_TOKENS,
      turn.reasons,
      turn.prompt.reasoningEffort,
    ),
    ...(turn.prompt.reasoningEffort
      ? { providerOptions: { openai: { reasoningEffort: turn.prompt.reasoningEffort } } }
      : {}),
  });
  turn.signal.throwIfAborted();
  const parsed = AiDecision.parse(result.output);
  const ms = Date.now() - started;
  try {
    turn.onTiming?.({ ms, stepMs: [ms], steps: memory.steps + 1, retries: 1 });
  } catch {
    // Timing is only for the log; it never changes the reply.
  }
  return {
    decision: { ...parsed, reply: toWhatsAppText(parsed.reply) },
    toolCalls: memory.toolCalls,
    steps: memory.steps + 1,
    retries: 1,
  };
}
