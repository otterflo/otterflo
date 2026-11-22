import type { Usage } from '../protocol.js';
import { ratesFor } from './prices.js';

/** One model call's token counts, as Mastra reports them in `step-finish` (`output.usage`). */
export interface StepUsage {
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  raw?: { inputTokens?: { cacheRead?: number } };
}

const count = (value: unknown) => (Number.isFinite(value) && (value as number) > 0 ? Math.floor(value as number) : 0);

/** A step's cost in US cents, or null when the model has no price. */
export function stepCostCents(provider: string, modelId: string, usage: StepUsage, date = new Date()): number | null {
  const input = count(usage.inputTokens);
  const output = count(usage.outputTokens);
  const rates = ratesFor(provider, modelId, input, date);
  if (!rates) return null;
  const cached = Math.min(count(usage.cachedInputTokens ?? usage.raw?.inputTokens?.cacheRead), input);
  const dollars = ((input - cached) * rates.input + cached * (rates.cachedInput ?? rates.input) + output * rates.output) / 1_000_000;
  return dollars * 100;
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
