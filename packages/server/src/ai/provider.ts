import type { LanguageModel } from 'ai';
import {
  aiModelHasThinking,
  type AiDecision,
  type AiSettings,
  type EnrichmentExtraction,
} from '@ezychat/shared';
import { runCustomerExtraction } from './agent/extract-customer.js';
import { AgentTurnFailure, agentFailure, errorNameOf, openAiKeyModel } from './agent/models.js';
import { draftModelSettings, runDraft } from './agent/draft.js';
import { runRewrite } from './agent/rewrite.js';
import { AGENT_TURN_TIMEOUT_MS, runAgentTurn } from './agent/turn.js';
import { runAssist } from './agent/assist.js';
import { OPENAI_DEFAULT_MODEL } from './openai-models.js';
import { promptCacheKey } from './prompt.js';
import type { AiAssistCall, AiDraftOptions, AiPrompt, AiRewritePrompt } from './provider-types.js';

/** A task row's reasoning effort reaches only an OpenAI reasoning model (gpt-5 and later, o-series). */
const effortFor = (modelId: string, effort: AiPrompt['reasoningEffort']) =>
  aiModelHasThinking('api', modelId) ? effort : undefined;

/**
 * The model spends reasoning tokens from the output cap, also one that takes no level of ours (o1-mini, o1-preview,
 * the -pro models); the chat variants (gpt-5-chat-latest) do not reason.
 */
export const openAiModelReasons = (modelId: string) =>
  /^(gpt-([5-9]|\d\d)|o[1-9])/.test(modelId) && !/-chat/.test(modelId);

export function extractCustomerOpenAi(
  settings: AiSettings,
  apiKey: string | null,
  prompt: AiRewritePrompt,
  signal: AbortSignal,
): Promise<EnrichmentExtraction> {
  return withOpenAiKey(settings, apiKey, prompt.cacheId, signal, async (model, id, bounded) =>
    runCustomerExtraction({
      model,
      prompt,
      signal: bounded,
      reasons: openAiModelReasons(id),
    }),
  );
}

const aborted = () => new DOMException('AI reply cancelled', 'AbortError');

/** API key mode: one call on the public OpenAI Responses API, bounded to 60 s. */
async function withOpenAiKey<T>(
  settings: AiSettings,
  apiKey: string | null,
  cacheId: string | undefined,
  signal: AbortSignal,
  run: (model: LanguageModel, modelId: string, bounded: AbortSignal) => Promise<T>,
  timeoutMs = 60_000,
): Promise<T> {
  if (!apiKey) throw new Error('Add an OpenAI API key in the AI member settings.');
  signal.throwIfAborted();
  const modelId = settings.model || OPENAI_DEFAULT_MODEL;
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  try {
    const model = openAiKeyModel({
      apiKey,
      modelId,
      cacheKey: cacheId ? promptCacheKey(cacheId, modelId) : undefined,
    });
    return await run(model, modelId, bounded);
  } catch (error) {
    if (signal.aborted) throw aborted();
    if (bounded.aborted)
      throw new AgentTurnFailure('OpenAI answer timed out.', 'timeout', errorNameOf(error));
    throw agentFailure(
      error,
      'The AI returned an invalid answer.',
      'OpenAI could not answer. Check your API settings.',
    );
  }
}

/** API key mode: one agent turn (all steps share the 60 s bound). */
export function generateOpenAi(
  settings: AiSettings,
  apiKey: string | null,
  prompt: AiPrompt,
  signal: AbortSignal,
): Promise<AiDecision> {
  return withOpenAiKey(
    settings,
    apiKey,
    prompt.cacheId,
    signal,
    async (model, id, bounded) => {
      const turn = await runAgentTurn({
        model,
        prompt: { ...prompt, reasoningEffort: effortFor(id, prompt.reasoningEffort) },
        tools: prompt.tools,
        signal: bounded,
        onTiming: prompt.onTiming,
        reasons: openAiModelReasons(id),
      });
      return turn.decision;
    },
    AGENT_TURN_TIMEOUT_MS,
  );
}

/** API key mode: one reply-draft call (completions use the fast model). */
export function draftOpenAi<T>(
  settings: AiSettings,
  apiKey: string | null,
  prompt: AiRewritePrompt,
  options: AiDraftOptions<T>,
  signal: AbortSignal,
): Promise<{ output: T; model: string }> {
  return withOpenAiKey(
    draftModelSettings(settings, options.fast),
    apiKey,
    prompt.cacheId,
    signal,
    async (model, id, bounded) => ({
      output: await runDraft({
        ...options,
        model,
        prompt,
        signal: bounded,
        reasoningEffort: effortFor(id, prompt.reasoningEffort),
        reasons: openAiModelReasons(id),
      }),
      model: id,
    }),
  );
}

/** API key mode: Edit with AI's single rewrite call. */
export function rewriteOpenAi(
  settings: AiSettings,
  apiKey: string | null,
  prompt: AiRewritePrompt,
  signal: AbortSignal,
): Promise<{ text: string; model: string }> {
  return withOpenAiKey(settings, apiKey, prompt.cacheId, signal, async (model, id, bounded) => ({
    ...(await runRewrite({
      model,
      prompt: { ...prompt, reasoningEffort: effortFor(id, prompt.reasoningEffort) },
      signal: bounded,
      reasons: openAiModelReasons(id),
    })),
    model: id,
  }));
}

/** API key mode: one Ask Ezy turn (all steps share Ask Ezy's own bound, else 60 s). */
export function assistOpenAi(
  settings: AiSettings,
  apiKey: string | null,
  call: AiAssistCall,
  signal: AbortSignal,
) {
  return withOpenAiKey(
    settings,
    apiKey,
    call.cacheId,
    signal,
    async (model, id, bounded) => ({
      ...(await runAssist({
        ...call,
        reasoningEffort: effortFor(id, call.reasoningEffort),
        reasons: openAiModelReasons(id),
        model,
        signal: bounded,
      })),
      model: id,
    }),
    call.timeoutMs,
  );
}
