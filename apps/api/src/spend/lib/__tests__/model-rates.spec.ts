import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { callCostCents, highestRates, MODEL_RATES, type ModelRates, type Rates, ratesFor } from '../model-rates.js';
import { PRICED_MODELS } from '../prices.js';

const RATES = /rates\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/;
const toRates = (match: RegExpMatchArray): Rates => ({ input: Number(match[1]), output: Number(match[2]), cachedInput: Number(match[3]) });

/** The runner's table, read from its source: every entry's key, rates, long-context tier and changes. */
function runnerTable(): ModelRates[] {
  const source = readFileSync(new URL('../../../../../runner/src/prices.rs', import.meta.url), 'utf8');
  const table = source.slice(source.indexOf('pub const PRICES'), source.indexOf('];', source.indexOf('pub const PRICES')));
  return table
    .split('ModelPrice {')
    .slice(1)
    .map((entry) => {
      const key = /key: "([^"]+)"/.exec(entry)![1]!;
      const base = toRates(entry.match(new RegExp(`rates: ${RATES.source}`))!);
      const long = new RegExp(`long_context: Some\\(\\((\\d[\\d_]*), ${RATES.source}\\)\\)`).exec(entry);
      const changes = [...entry.matchAll(new RegExp(`\\("(\\d{4}-\\d{2}-\\d{2})", ${RATES.source}\\)`, 'g'))].map(
        (match): [string, Rates] => [match[1]!, { input: Number(match[2]), output: Number(match[3]), cachedInput: Number(match[4]) }],
      );
      return {
        key,
        rates: base,
        longContext: long ? [Number(long[1]!.replace(/_/g, '')), { input: Number(long[2]), output: Number(long[3]), cachedInput: Number(long[4]) }] : null,
        changes,
      };
    });
}

describe('the API’s copy of the runner’s price table', () => {
  it('has every rate, long-context tier and change of apps/runner/src/prices.rs', () => {
    const table = runnerTable();
    expect(table.length).toBeGreaterThan(10);
    expect(MODEL_RATES).toEqual(table);
    expect(MODEL_RATES.map((entry) => entry.key).sort()).toEqual([...PRICED_MODELS].sort());
  });
});

describe('model rates', () => {
  const day = new Date('2026-11-22T12:00:00Z');

  it('prices calls as the runner does: tiers, changes, cached input', () => {
    // claude-sonnet-5-5: $2 in, $10 out, $0.10 cached in, per million tokens.
    const sonnet = ratesFor('anthropic', 'claude-sonnet-5-5', 1_000_000, day)!;
    expect(callCostCents(sonnet, { inputTokens: 1_000_000, outputTokens: 100_000, cachedInputTokens: 0 })).toBeCloseTo(300);
    expect(callCostCents(sonnet, { inputTokens: 1_000_000, outputTokens: 0, cachedInputTokens: 1_000_000 })).toBeCloseTo(10);
    // Haiku's long-context tier past 100,000 tokens of input.
    expect(ratesFor('anthropic', 'claude-haiku-5-5', 100_000, day)?.input).toBe(0.1);
    expect(ratesFor('anthropic', 'claude-haiku-5-5', 100_001, day)?.input).toBe(0.5);
    // A change in force from its day.
    expect(ratesFor('google', 'gemini-4-carbon', 10, new Date('2026-11-30T23:59:59Z'))?.input).toBe(2);
    expect(ratesFor('google', 'gemini-4-carbon', 10, new Date('2026-12-01T00:00:00Z'))?.input).toBe(4);
  });

  it('takes the cloud’s price first, the table next, then the workspace’s own', () => {
    const custom = [{ model: 'llama3.3:70b', input: 0.5, output: 1, cachedInput: null }];
    expect(ratesFor('openai-compatible', 'llama3.3:70b', 0, day, { custom })).toEqual({ input: 0.5, output: 1, cachedInput: null });
    expect(ratesFor('openai-compatible', 'qwen3:32b', 0, day, { custom })).toBeNull();
    // A workspace can't price a model the table prices below the table.
    expect(ratesFor('anthropic', 'claude-opus-5-5', 0, day, { custom: [{ model: 'claude-opus-5-5', input: 0, output: 0, cachedInput: null }] })?.input).toBe(4);
    // Otterflo Cloud's rates win over the table.
    expect(ratesFor('anthropic', 'claude-opus-5-5', 0, day, { cloud: [{ model: 'claude-opus-5-5', input: 5, output: 25, cachedInput: 0.5 }] })?.input).toBe(5);
    // A price that isn't a number is no price.
    expect(ratesFor('openai-compatible', 'x', 0, day, { custom: [{ model: 'x', input: Number.NaN, output: 1, cachedInput: null }] })).toBeNull();
  });

  it('reserves at the highest rates a call could be billed at', () => {
    expect(highestRates('anthropic', 'claude-haiku-5-5', day)).toEqual({ input: 0.5, output: 2.5, cachedInput: 0.05 });
    expect(highestRates('anthropic', 'claude-opus-5-5', day)).toEqual({ input: 4, output: 20, cachedInput: 0.2 });
    expect(highestRates('openai-compatible', 'unpriced', day)).toBeNull();
  });
});
