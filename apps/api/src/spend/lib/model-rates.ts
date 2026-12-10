// What a model call costs (contracts/spend.md, "Model prices"; contracts/search.md, "Cost and
// limits"): Otterflo's price table, packages/model-prices/prices.json, which the runner and the model
// proxy crate read too, and the arithmetic they price with (crates/otterflo-model-proxy/src/prices.rs
// and pricing.rs). packages/model-prices/cases.json pins both sides: a change to one language's
// arithmetic fails the other's tests. Days are UTC: a price change starts at midnight UTC of its day.
// Framework-free.
import PRICES, { type ModelPrice, type Rates } from '@otterflo/model-prices';
import type { CustomPrice } from './prices.js';

export type { Rates } from '@otterflo/model-prices';

/** Input written to the prompt cache for five minutes costs this many times the input price. */
export const CACHE_WRITE_5M = PRICES.cacheWrites.fiveMinutes;
/** For an hour: the dearest way input is billed. */
export const CACHE_WRITE_1H = PRICES.cacheWrites.oneHour;

const BY_KEY = new Map(PRICES.models.map((entry) => [`${entry.provider}/${entry.id}`, entry]));

/** The table's price for a model, or null when it has none. */
export function modelPrice(provider: string, model: string): ModelPrice | null {
  return BY_KEY.get(`${provider}/${model}`) ?? null;
}

/** One web search on the provider's side, in US dollars; null: its searches have no price. */
export function webSearchDollars(provider: string): number | null {
  return PRICES.webSearches.dollars[provider] ?? null;
}

/**
 * How many times the input price a call's worst case reserves its input at: an hour's cache write,
 * the dearest, where the provider's API writes the prompt cache at a price (Anthropic's); the
 * input price elsewhere.
 */
export function worstCaseWrite(provider: string): number {
  return PRICES.cacheWrites.providers.includes(provider) ? CACHE_WRITE_1H : 1;
}

const dayOf = (date: Date) => date.toISOString().slice(0, 10);

/** The table's rates on `date` for a call with `inputTokens` of input, as the crate's `rates_for`. */
function tableRates(price: ModelPrice, inputTokens: number, date: Date): Rates {
  const day = dayOf(date);
  // Changes go oldest first: the latest that started on the day or before replaces the rates and the tier.
  const change = price.changes.findLast((one) => one.from <= day);
  const rates = change ? change.rates : price.rates;
  const tier = change ? change.longContext : price.longContext;
  return tier && inputTokens > tier.over ? tier.rates : rates;
}

const fine = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Rates from a price's numbers, or null when one isn't a price. Cached input left out is null: it costs the input price. */
function checked(input: unknown, output: unknown, cachedInput: unknown): Rates | null {
  const cached = cachedInput ?? null;
  if (!fine(input) || !fine(output) || (cached !== null && !fine(cached))) return null;
  return { input, output, cachedInput: cached };
}

/**
 * A custom price's rates for a call with `inputTokens` of input: its long-context tier's when the
 * input is over the tier's threshold. Null when one of its numbers, its tier's included, isn't a
 * price: a broken price is no price.
 */
export function customRates(price: CustomPrice | undefined, inputTokens: number): Rates | null {
  if (!price) return null;
  const base = checked(price.input, price.output, price.cachedInput);
  if (!base || !price.longContext) return base;
  const tier = price.longContext;
  const long = fine(tier.over) ? checked(tier.input, tier.output, tier.cachedInput) : null;
  if (!long) return null;
  return inputTokens > tier.over ? long : base;
}

export interface PriceOptions {
  /** The workspace's own prices (OpenAI-compatible models), or the operator's for included models. */
  custom?: readonly CustomPrice[];
  /** Otterflo Cloud's prices: they win over the table, as a cloud run pays the cloud's rates. */
  cloud?: readonly CustomPrice[];
}

/**
 * The rates for a call, as the crate's `rates_with`: the cloud's price first, then the table's, then
 * the workspace's (or the operator's) own price for a model the table doesn't have, whatever its
 * provider. The table wins over a workspace's price, so nobody prices a model below what its
 * provider charges. Null: no price.
 */
export function ratesFor(provider: string, model: string, inputTokens: number, date: Date, options: PriceOptions = {}): Rates | null {
  const cloud = customRates(options.cloud?.find((price) => price.model === model), inputTokens);
  if (cloud) return cloud;
  const table = modelPrice(provider, model);
  if (table) return tableRates(table, inputTokens, date);
  return customRates(options.custom?.find((price) => price.model === model), inputTokens);
}

/** The highest rates a call could be billed at on `date`, whatever its size: for its worst case. */
export function highestRates(provider: string, model: string, date: Date, options: PriceOptions = {}): Rates | null {
  const base = ratesFor(provider, model, 0, date, options);
  if (!base) return null;
  const long = ratesFor(provider, model, Number.MAX_SAFE_INTEGER, date, options) ?? base;
  const cached = base.cachedInput === null || long.cachedInput === null ? (base.cachedInput ?? long.cachedInput) : Math.max(base.cachedInput, long.cachedInput);
  return { input: Math.max(base.input, long.input), output: Math.max(base.output, long.output), cachedInput: cached };
}

/** One call's counts, as the crate's `StepUsage`. The ones left out are 0. */
export interface CallUsage {
  /** Every input token, cache reads and writes included. */
  inputTokens: number;
  outputTokens: number;
  /** Input tokens read from the prompt cache. */
  cachedInputTokens: number;
  /** Input tokens written to the prompt cache. */
  cacheWriteTokens?: number;
  /** Of those, the ones written for an hour. */
  cacheWrite1hTokens?: number;
  /** Web searches the provider ran for the call. */
  webSearches?: number;
}

const count = (value: number | undefined) => Math.max(0, value ?? 0);

/**
 * A call's cost in US cents at `rates`, as the crate's `cost_cents`: plain input, cache reads at the
 * cache's rate, cache writes at CACHE_WRITE_5M or CACHE_WRITE_1H times the input price, output, and
 * `searchDollars` for each web search. Null when the call ran searches that have no price.
 */
export function callCostCents(rates: Rates, usage: CallUsage, searchDollars: number | null): number | null {
  const input = count(usage.inputTokens);
  const cached = Math.min(count(usage.cachedInputTokens), input);
  const writes = Math.min(count(usage.cacheWriteTokens), input - cached);
  const longWrites = Math.min(count(usage.cacheWrite1hTokens), writes);
  const plain = input - cached - writes;
  const tokens =
    plain * rates.input +
    cached * (rates.cachedInput ?? rates.input) +
    (writes - longWrites) * rates.input * CACHE_WRITE_5M +
    longWrites * rates.input * CACHE_WRITE_1H +
    count(usage.outputTokens) * rates.output;
  const searches = count(usage.webSearches);
  if (searches > 0 && searchDollars === null) return null;
  return (tokens / 1_000_000 + searches * (searchDollars ?? 0)) * 100;
}

/**
 * A call's worst case in US cents at the model's highest `rates`, as the crate's `worst_case_cents`:
 * its input at `write` times the input price (worstCaseWrite, for a call that may write the prompt
 * cache; 1 for one that can't), all the output it may write, and `searchCents` for its searches.
 */
export function worstCaseCents(rates: Rates, write: number, worst: { inputTokens: number; outputTokens: number }, searchCents: number): number {
  return ((count(worst.inputTokens) * rates.input * write + count(worst.outputTokens) * rates.output) / 1_000_000) * 100 + searchCents;
}
