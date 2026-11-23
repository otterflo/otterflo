import type { Usage } from '../protocol.js';
import { CACHE_WRITE_1H, CACHE_WRITE_5M, ratesFor, WEB_SEARCH_DOLLARS } from './prices.js';

/**
 * One model call's counts: as Mastra reports them in `step-finish` (`output.usage`), or as the
 * model proxy reads them. `inputTokens` holds every input token, cache reads and writes included.
 */
export interface StepUsage {
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  /** Input tokens written to the prompt cache (Anthropic). */
  cacheWriteTokens?: number;
  /** Of those, the ones written for an hour. Unset: every write counts as one, the dearer price. */
  cacheWrite1hTokens?: number;
  /** Web searches the provider ran for the call. */
  webSearches?: number;
  raw?: { inputTokens?: { cacheRead?: number; cacheWrite?: number } };
}

const count = (value: unknown) => (Number.isFinite(value) && (value as number) > 0 ? Math.floor(value as number) : 0);

/** A step's cost in US cents, or null when the model (or its web search) has no price. */
export function stepCostCents(provider: string, modelId: string, usage: StepUsage, date = new Date()): number | null {
  const input = count(usage.inputTokens);
  const output = count(usage.outputTokens);
  const rates = ratesFor(provider, modelId, input, date);
  if (!rates) return null;
  const cached = Math.min(count(usage.cachedInputTokens ?? usage.raw?.inputTokens?.cacheRead), input);
  const writes = Math.min(count(usage.cacheWriteTokens ?? usage.raw?.inputTokens?.cacheWrite), input - cached);
  const longWrites = Math.min(usage.cacheWrite1hTokens === undefined ? writes : count(usage.cacheWrite1hTokens), writes);
  const tokens =
    (input - cached - writes) * rates.input +
    cached * (rates.cachedInput ?? rates.input) +
    (writes - longWrites) * rates.input * CACHE_WRITE_5M +
    longWrites * rates.input * CACHE_WRITE_1H +
    output * rates.output;
  const searches = count(usage.webSearches);
  const searchPrice = WEB_SEARCH_DOLLARS[provider];
  if (searches > 0 && searchPrice === undefined) return null;
  return (tokens / 1_000_000 + searches * (searchPrice ?? 0)) * 100;
}

/** Usage plus one step. Once any step has no price, the run's cost is unknown (null). */
export function addStep(total: Usage, provider: string, modelId: string, step: StepUsage, date = new Date()): Usage {
  const cost = stepCostCents(provider, modelId, step, date);
  return {
    inputTokens: total.inputTokens + count(step.inputTokens),
    outputTokens: total.outputTokens + count(step.outputTokens),
    costCents: total.costCents === null || cost === null ? null : total.costCents + cost,
  };
}

export function sumUsage(a: Usage, b: Usage | null): Usage {
  if (!b) return a;
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    costCents: a.costCents === null || b.costCents === null ? null : a.costCents + b.costCents,
  };
}

/** Rounded for reports: hundredths of a cent. */
export function roundUsage(usage: Usage): Usage {
  return { ...usage, costCents: usage.costCents === null ? null : Math.round(usage.costCents * 100) / 100 };
}
