import { generateText, Output, type LanguageModel } from 'ai';
import { EnrichmentExtraction } from '@ezychat/shared';
import type { AiRewritePrompt } from '../provider-types.js';
import { withReasoningHeadroom } from './draft.js';

/** One bounded, tool-free extraction call. The customer service guards every proposed write. */
export async function runCustomerExtraction(call: {
  model: LanguageModel;
  prompt: AiRewritePrompt;
  signal: AbortSignal;
  /** The model reasons: its reasoning tokens count against the output cap. */
  reasons?: boolean;
}): Promise<EnrichmentExtraction> {
  call.signal.throwIfAborted();
  const result = await generateText({
    model: call.model,
    instructions: call.prompt.instructions,
    messages: [{ role: 'user', content: [{ type: 'text', text: call.prompt.input }] }],
    output: Output.object({ schema: EnrichmentExtraction }),
    abortSignal: call.signal,
    maxRetries: 0,
    maxOutputTokens: withReasoningHeadroom(4_000, call.reasons, undefined),
  });
  call.signal.throwIfAborted();
  return EnrichmentExtraction.parse(result.output);
}
