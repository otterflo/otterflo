// What a model call costs, for the calls the API makes itself (contracts/search.md, "Cost and
// limits"): the runner's price table (apps/runner/src/prices.rs) copied rate for rate, and its
// arithmetic. A unit test reads that file and checks every rate, tier and change here, so the
// two never drift. Framework-free.
import type { CustomPrice } from './prices.js';

/** US dollars per million tokens. */
export interface Rates {
  input: number;
  output: number;
  /** Input read from the provider's prompt cache; null: it costs the input price. */
  cachedInput: number | null;
}

export interface ModelRates {
  /** `<provider>/<model id>`. */
  key: string;
  rates: Rates;
  /** Higher rates for a call whose input is larger than the number. */
  longContext: [number, Rates] | null;
  /** Price changes, by the day they start (YYYY-MM-DD, UTC). */
  changes: Array<[string, Rates]>;
}

const rates = (input: number, output: number, cachedInput: number): Rates => ({ input, output, cachedInput });

/** The runner's table, in its order. */
export const MODEL_RATES: readonly ModelRates[] = [
  { key: 'anthropic/claude-opus-5-5', rates: rates(4.0, 20.0, 0.2), longContext: null, changes: [] },
  { key: 'anthropic/claude-sonnet-5-5', rates: rates(2.0, 10.0, 0.1), longContext: null, changes: [] },
  { key: 'anthropic/claude-haiku-5-5', rates: rates(0.1, 0.5, 0.01), longContext: [100_000, rates(0.5, 2.5, 0.05)], changes: [] },
  { key: 'anthropic/claude-fable-5-2', rates: rates(8.0, 40.0, 0.2), longContext: null, changes: [] },
  { key: 'openai/gpt-6.2-sol', rates: rates(2.0, 10.0, 0.1), longContext: [272_000, rates(4.0, 15.0, 0.2)], changes: [] },
  { key: 'openai/gpt-6.2-astra', rates: rates(8.0, 40.0, 0.4), longContext: [272_000, rates(16.0, 60.0, 0.8)], changes: [] },
  { key: 'openai/gpt-6.1-sol', rates: rates(2.0, 10.0, 0.1), longContext: [272_000, rates(4.0, 15.0, 0.2)], changes: [] },
  { key: 'openai/gpt-6.1-terra', rates: rates(1.0, 5.0, 0.05), longContext: [272_000, rates(2.0, 7.5, 0.1)], changes: [] },
  { key: 'openai/gpt-6-luna', rates: rates(0.1, 0.5, 0.01), longContext: [272_000, rates(0.2, 0.75, 0.02)], changes: [] },
  { key: 'openai/gpt-6-sol', rates: rates(2.0, 10.0, 0.2), longContext: [272_000, rates(4.0, 15.0, 0.4)], changes: [] },
  { key: 'google/gemini-4-hydrogen', rates: rates(1.5, 7.5, 0.075), longContext: null, changes: [] },
  { key: 'google/gemini-4-carbon', rates: rates(2.0, 10.0, 0.1), longContext: null, changes: [['2026-12-01', rates(4.0, 20.0, 0.2)]] },
  { key: 'google/gemini-4-argon', rates: rates(2.0, 10.0, 0.1), longContext: null, changes: [['2026-12-01', rates(4.0, 20.0, 0.2)]] },
  { key: 'google/gemini-3.8-flash', rates: rates(0.75, 3.75, 0.075), longContext: null, changes: [['2027-01-01', rates(1.5, 7.5, 0.15)]] },
  { key: 'mistral/mistral-large-4', rates: rates(0.7, 2.1, 0.07), longContext: null, changes: [] },
  { key: 'mistral/mistral-small-2603', rates: rates(0.15, 0.6, 0.015), longContext: null, changes: [] },
  // TypeSafe's Jev, Auto's decision model: input tokens only (https://typesafe.ai/pricing, read 2026-12-10).
  { key: 'typesafe/jev-1.14', rates: rates(0.042, 0.0, 0.042), longContext: null, changes: [] },
  { key: 'typesafe/jev-1.13', rates: rates(0.042, 0.0, 0.042), longContext: null, changes: [] },
  { key: 'typesafe/jev-latest', rates: rates(0.042, 0.0, 0.042), longContext: null, changes: [] },
];

const BY_KEY = new Map(MODEL_RATES.map((entry) => [entry.key, entry]));

const fine = (value: number | null | undefined) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** A custom price as rates, or null when one of its numbers isn't a price. */
function customRates(price: CustomPrice | undefined): Rates | null {
  if (!price || !fine(price.input) || !fine(price.output) || (price.cachedInput !== null && !fine(price.cachedInput))) return null;
  return { input: price.input, output: price.output, cachedInput: price.cachedInput };
}

/** The table's rates in force on `date` for a call with `inputTokens` of input, as `rates_for`. */
function tableRates(key: string, inputTokens: number, date: Date): Rates | null {
  const entry = BY_KEY.get(key);
  if (!entry) return null;
  const day = date.toISOString().slice(0, 10);
  const changed = entry.changes.filter(([from]) => from <= day).sort((a, b) => a[0].localeCompare(b[0]));
  if (changed.length) return changed.at(-1)![1];
  // A long-context tier is only known for the base price.
  if (entry.longContext && inputTokens > entry.longContext[0]) return entry.longContext[1];
  return entry.rates;
}

export interface PriceOptions {
  /** The workspace's own prices (OpenAI-compatible models), or the operator's for included models. */
  custom?: readonly CustomPrice[];
  /** Otterflo Cloud's prices: they win over the table, as a cloud run pays the cloud's rates. */
  cloud?: readonly CustomPrice[];
}

/**
 * The rates for a call, as the runner's `rates_with`: the cloud's price first, then the table,
 * then the workspace's (or the operator's) own price. Null: no price.
 */
export function ratesFor(provider: string, model: string, inputTokens: number, date: Date, options: PriceOptions = {}): Rates | null {
  const cloud = customRates(options.cloud?.find((price) => price.model === model));
  if (cloud) return cloud;
  return tableRates(`${provider}/${model}`, inputTokens, date) ?? customRates(options.custom?.find((price) => price.model === model));
}

/** The highest rates a call could be billed at on `date`, whatever its size: for its worst case. */
export function highestRates(provider: string, model: string, date: Date, options: PriceOptions = {}): Rates | null {
  const base = ratesFor(provider, model, 0, date, options);
  if (!base) return null;
  const long = ratesFor(provider, model, Number.MAX_SAFE_INTEGER, date, options) ?? base;
  const cached = base.cachedInput === null || long.cachedInput === null ? (base.cachedInput ?? long.cachedInput) : Math.max(base.cachedInput, long.cachedInput);
  return { input: Math.max(base.input, long.input), output: Math.max(base.output, long.output), cachedInput: cached };
}

/** One call's counts. */
export interface CallUsage {
  /** Every input token, cached ones included. */
  inputTokens: number;
  outputTokens: number;
  /** Input tokens read from the prompt cache. */
  cachedInputTokens: number;
}

/** A call's cost in US cents at `rates`, as the model proxy's `cost_cents` (no cache writes, no searches). */
export function callCostCents(rates: Rates, usage: CallUsage): number {
  const cached = Math.min(Math.max(usage.cachedInputTokens, 0), usage.inputTokens);
  const plain = usage.inputTokens - cached;
  const dollars = (plain * rates.input + cached * (rates.cachedInput ?? rates.input) + usage.outputTokens * rates.output) / 1_000_000;
  return dollars * 100;
}
