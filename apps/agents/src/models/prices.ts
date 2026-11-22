// Model prices, in US dollars per million tokens, read from each provider's own pricing page.
// Every price names its source and the day it was checked. A model that isn't here has no
// price: its runs report costCents as null, and only their time budget applies. Never guess a
// price; leave the model out instead. Keep the model lists in
// apps/api/src/model-providers/lib/model-catalog.ts in step with this file.

export interface Rates {
  input: number;
  output: number;
  /** Input tokens read from the provider's prompt cache. */
  cachedInput?: number;
}

export interface ModelPrice extends Rates {
  source: string;
  /** The day the price was read from `source`. */
  checked: string;
  /** Higher rates for a model call whose input is larger than `overInputTokens`. */
  longContext?: Rates & { overInputTokens: number };
  /** Price changes the source announces, by the day they start (YYYY-MM-DD, UTC). */
  changes?: Array<Rates & { from: string }>;
  note?: string;
}

const ANTHROPIC = 'https://platform.claude.com/docs/en/about-claude/pricing';
const OPENAI = 'https://developers.openai.com/api/docs/pricing';
const GOOGLE = 'https://aistudio.google.com/docs/pricing';
const MISTRAL = 'https://docs.mistral.ai/inference/pricing';
const CHECKED = '2026-11-21';

/** By `<provider>/<model id>`. */
export const PRICES: Record<string, ModelPrice> = {
  // Anthropic.
  'anthropic/claude-opus-5-5': { input: 4, output: 20, cachedInput: 0.2, source: ANTHROPIC, checked: CHECKED },
  'anthropic/claude-sonnet-5-5': { input: 2, output: 10, cachedInput: 0.1, source: ANTHROPIC, checked: CHECKED },
  'anthropic/claude-haiku-5-5': {
    input: 0.1,
    output: 0.5,
    cachedInput: 0.01,
    longContext: { overInputTokens: 100_000, input: 0.5, output: 2.5, cachedInput: 0.05 },
    source: ANTHROPIC,
    checked: CHECKED,
  },
  'anthropic/claude-fable-5-2': { input: 8, output: 40, cachedInput: 0.2, source: ANTHROPIC, checked: CHECKED },

  // OpenAI, Standard tier.
  'openai/gpt-6.2-sol': {
    input: 2,
    output: 10,
    cachedInput: 0.1,
    longContext: { overInputTokens: 272_000, input: 4, output: 15, cachedInput: 0.2 },
    source: OPENAI,
    checked: CHECKED,
  },
  'openai/gpt-6.2-astra': {
    input: 8,
    output: 40,
    cachedInput: 0.4,
    longContext: { overInputTokens: 272_000, input: 16, output: 60, cachedInput: 0.8 },
    source: OPENAI,
    checked: CHECKED,
  },
  'openai/gpt-6.1-sol': {
    input: 2,
    output: 10,
    cachedInput: 0.1,
    longContext: { overInputTokens: 272_000, input: 4, output: 15, cachedInput: 0.2 },
    source: OPENAI,
    checked: CHECKED,
  },
  'openai/gpt-6.1-terra': {
    input: 1,
    output: 5,
    cachedInput: 0.05,
    longContext: { overInputTokens: 272_000, input: 2, output: 7.5, cachedInput: 0.1 },
    source: OPENAI,
    checked: CHECKED,
  },
  'openai/gpt-6-luna': {
    input: 0.1,
    output: 0.5,
    cachedInput: 0.01,
    longContext: { overInputTokens: 272_000, input: 0.2, output: 0.75, cachedInput: 0.02 },
    source: OPENAI,
    checked: CHECKED,
  },
  'openai/gpt-6-sol': {
    input: 2,
    output: 10,
    cachedInput: 0.2,
    longContext: { overInputTokens: 272_000, input: 4, output: 15, cachedInput: 0.4 },
    source: OPENAI,
    checked: CHECKED,
  },

  // Google Gemini API, paid tier.
  'google/gemini-4-hydrogen': { input: 1.5, output: 7.5, cachedInput: 0.075, source: GOOGLE, checked: CHECKED },
  'google/gemini-4-carbon': {
    input: 2,
    output: 10,
    cachedInput: 0.1,
    changes: [{ from: '2026-12-01', input: 4, output: 20, cachedInput: 0.2 }],
    source: GOOGLE,
    checked: CHECKED,
  },
  'google/gemini-4-argon': {
    input: 2,
    output: 10,
    cachedInput: 0.1,
    changes: [{ from: '2026-12-01', input: 4, output: 20, cachedInput: 0.2 }],
    source: GOOGLE,
    checked: CHECKED,
  },
  'google/gemini-3.8-flash': {
    input: 0.75,
    output: 3.75,
    cachedInput: 0.075,
    changes: [{ from: '2027-01-01', input: 1.5, output: 7.5, cachedInput: 0.15 }],
    source: GOOGLE,
    checked: CHECKED,
  },

  // Mistral.
  'mistral/mistral-large-4': { input: 0.7, output: 2.1, cachedInput: 0.07, source: MISTRAL, checked: CHECKED },
  'mistral/mistral-small-2603': {
    input: 0.15,
    output: 0.6,
    cachedInput: 0.015,
    source: MISTRAL,
    checked: CHECKED,
    note: 'Listed on the pricing page as Mistral Small 4 (model page mistral-small-4-0-26-03).',
  },
};

/** The rates in force on `date` for a model call with `inputTokens` of input. Null: no price. */
export function ratesFor(provider: string, modelId: string, inputTokens: number, date = new Date()): Rates | null {
  const price = PRICES[`${provider}/${modelId}`];
  if (!price) return null;
  const day = date.toISOString().slice(0, 10);
  const change = (price.changes ?? []).filter((entry) => entry.from <= day).sort((a, b) => a.from.localeCompare(b.from)).at(-1);
  // A long-context tier is only known for the base price; after a change, use the changed base.
  if (!change && price.longContext && inputTokens > price.longContext.overInputTokens) return price.longContext;
  return change ?? price;
}
