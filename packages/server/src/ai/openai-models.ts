/**
 * The OpenAI models an API key uses (rules and decision log: docs/ai-models.md). Same list as EzyChat Cloud
 * (owner 2026-12-22): Terra by default, Luna for the quick tasks.
 */
export const OPENAI_MODELS = [
  'gpt-6.1-terra',
  'gpt-6.2-sol',
  'gpt-6-luna',
  'gpt-6.3-astra',
] as const;
/** An empty Model field. */
export const OPENAI_DEFAULT_MODEL = 'gpt-6.1-terra';
/** The connection's fast model. */
export const OPENAI_FAST_MODEL = 'gpt-6-luna';
/** What an empty Model field meant before GPT-6 became the default; those installs keep it until OpenAI shuts it down. */
export const OPENAI_OLD_DEFAULT_MODEL = 'gpt-4.1-mini';
/** Models an AI models row could name before; a saved one stays on the list, a new choice is not offered it. */
export const OPENAI_EARLIER_MODELS: readonly string[] = ['gpt-4.1-mini', 'gpt-4.1', 'gpt-5.5'];

const SOL = 'gpt-6.2-sol';
const TERRA = 'gpt-6.1-terra';
const LUNA = 'gpt-6-luna';
const OCT_23 = Date.UTC(2026, 9, 23);
const DEC_11 = Date.UTC(2026, 11, 11);
const JAN_14 = Date.UTC(2027, 0, 14);
const APR_1 = Date.UTC(2027, 3, 1);

/**
 * Text models with a shutdown date and the model of our list that takes over
 * (https://developers.openai.com/api/docs/deprecations, read 2026-12-26). For the October models OpenAI names the
 * GPT-5.6 family; we use the same size of our own list.
 */
const RETIRED: ReadonlyMap<string, { from: number; to: string }> = new Map([
  ['gpt-3.5-turbo', { from: OCT_23, to: TERRA }],
  ['gpt-4', { from: OCT_23, to: SOL }],
  ['gpt-4-turbo', { from: OCT_23, to: SOL }],
  ['gpt-4.1-nano', { from: OCT_23, to: LUNA }],
  ['o1', { from: OCT_23, to: SOL }],
  ['o3-mini', { from: OCT_23, to: SOL }],
  ['o4-mini', { from: OCT_23, to: TERRA }],
  ['gpt-5', { from: DEC_11, to: SOL }],
  ['gpt-5-mini', { from: DEC_11, to: TERRA }],
  ['gpt-5-nano', { from: DEC_11, to: LUNA }],
  ['gpt-5-pro', { from: DEC_11, to: SOL }],
  ['o3', { from: DEC_11, to: SOL }],
  ['o3-pro', { from: DEC_11, to: SOL }],
  ['gpt-4o', { from: JAN_14, to: LUNA }],
  ['gpt-4o-mini', { from: JAN_14, to: LUNA }],
  ['gpt-4.1', { from: JAN_14, to: LUNA }],
  ['gpt-4.1-mini', { from: JAN_14, to: LUNA }],
  ['gpt-5.1', { from: APR_1, to: SOL }],
  ['gpt-5.4-nano', { from: APR_1, to: LUNA }],
]);

/**
 * The model to call for a saved name: its replacement from the shutdown day on, else the same name. A dated snapshot
 * (`gpt-4.1-2025-04-14`, `gpt-4-0613`) and a fine-tuned model (`ft:gpt-4.1-mini:…`) follow their base model, as OpenAI does.
 */
export function currentOpenAiModel(model: string, now = Date.now()): string {
  const base = (model.startsWith('ft:') ? (model.split(':')[1] ?? '') : model).replace(
    /-(\d{4}-\d{2}-\d{2}|\d{4})$/,
    '',
  );
  const retired = RETIRED.get(base);
  return retired && now >= retired.from ? retired.to : model;
}
