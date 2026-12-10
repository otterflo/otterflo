import { readFileSync } from 'node:fs';
import PRICES from '@otterflo/model-prices';
import { describe, expect, it } from 'vitest';
import {
  CACHE_WRITE_1H,
  CACHE_WRITE_5M,
  type CallUsage,
  callCostCents,
  customRates,
  highestRates,
  modelPrice,
  type Rates,
  ratesFor,
  webSearchDollars,
  worstCaseCents,
  worstCaseWrite,
} from '../model-rates.js';
import { type CustomPrice, hasPrice } from '../prices.js';

interface PriceCase {
  name: string;
  provider: string;
  model: string;
  at: string;
  usage: Partial<CallUsage>;
  custom?: CustomPrice[];
  cloud?: CustomPrice[];
  rates: Rates | null;
  cents: number | null;
  highest: Rates | null;
  worstCents: number | null;
}

// The cases the model proxy crate's tests run too (crates/otterflo-model-proxy/src/prices.rs): the
// runner and this API price every call alike.
const cases = JSON.parse(readFileSync(new URL('../../../../../../packages/model-prices/cases.json', import.meta.url), 'utf8')) as { prices: PriceCase[] };

const near = (actual: number | null, expected: number | null) => {
  if (expected === null || actual === null) return expect(actual).toBe(expected);
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(expected)));
};

const sameRates = (actual: Rates | null, expected: Rates | null) => {
  if (expected === null || actual === null) return expect(actual).toBe(expected);
  near(actual.input, expected.input);
  near(actual.output, expected.output);
  near(actual.cachedInput, expected.cachedInput);
};

describe('what a call costs, as the shared cases say (packages/model-prices/cases.json)', () => {
  it('has the cases', () => {
    expect(cases.prices.length).toBeGreaterThan(20);
  });

  it.each(cases.prices.map((one) => [one.name, one] as const))('%s', (_, one) => {
    expect(one.at.endsWith('Z'), 'cases are in UTC').toBe(true);
    const at = new Date(one.at);
    const usage: CallUsage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, ...one.usage };
    const options = { custom: one.custom, cloud: one.cloud };

    const rates = ratesFor(one.provider, one.model, usage.inputTokens, at, options);
    sameRates(rates, one.rates);
    near(rates ? callCostCents(rates, usage, webSearchDollars(one.provider)) : null, one.cents);
    expect(hasPrice(one.provider, one.model, [...(one.cloud ?? []), ...(one.custom ?? [])])).toBe(rates !== null);

    const highest = highestRates(one.provider, one.model, at, options);
    sameRates(highest, one.highest);
    const searches = usage.webSearches ?? 0;
    const dollars = webSearchDollars(one.provider);
    const searchCents = searches === 0 ? 0 : dollars === null ? null : searches * dollars * 100;
    near(highest && searchCents !== null ? worstCaseCents(highest, worstCaseWrite(one.provider), usage, searchCents) : null, one.worstCents);
  });
});

describe('the price table (packages/model-prices/prices.json)', () => {
  it('is the file the runner reads, with its cache writes and searches', () => {
    expect(PRICES.models.length).toBeGreaterThanOrEqual(16);
    expect(modelPrice('anthropic', 'claude-haiku-5-5')?.longContext?.over).toBe(100_000);
    expect(modelPrice('openai-compatible', 'llama3.3:70b')).toBeNull();
    expect([CACHE_WRITE_5M, CACHE_WRITE_1H]).toEqual([1.25, 2]);
    expect(worstCaseWrite('anthropic')).toBe(CACHE_WRITE_1H);
    expect(worstCaseWrite('google')).toBe(1);
    expect(webSearchDollars('anthropic')).toBe(0.01);
    expect(webSearchDollars('openai')).toBeNull();
    // Frozen: nothing in the API changes a price by accident.
    expect(Object.isFrozen(PRICES.models[0]!.rates)).toBe(true);
  });

  it('gives every model rates that are prices, and its changes oldest first', () => {
    const prices = (rates: Rates) => [rates.input, rates.output, rates.cachedInput ?? 0].every((n) => Number.isFinite(n) && n >= 0);
    for (const model of PRICES.models) {
      expect(prices(model.rates), model.id).toBe(true);
      if (model.longContext) expect(prices(model.longContext.rates) && model.longContext.over > 0, model.id).toBe(true);
      const days = model.changes.map((change) => change.from);
      expect(days, model.id).toEqual([...new Set(days)].sort());
    }
  });
});

describe('a price a run brings', () => {
  it('applies its long-context tier past the threshold, and is no price when a number of it is broken', () => {
    const haiku = { model: 'claude-haiku-5-5', input: 0.1, output: 0.5, cachedInput: 0.01, longContext: { over: 100_000, input: 0.5, output: 2.5, cachedInput: 0.05 } };
    expect(customRates(haiku, 100_000)?.input).toBe(0.1);
    expect(customRates(haiku, 100_001)?.input).toBe(0.5);
    expect(customRates({ ...haiku, longContext: { ...haiku.longContext, over: Number.NaN } }, 0)).toBeNull();
    // A price from JSON that leaves cachedInput out: cached input at the input price.
    expect(customRates({ model: 'm', input: 1, output: 2 } as CustomPrice, 0)).toEqual({ input: 1, output: 2, cachedInput: null });
    expect(customRates({ model: 'm', input: Number.NaN, output: 1, cachedInput: null }, 0)).toBeNull();
  });
});
