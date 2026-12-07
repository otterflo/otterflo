// One model call, for planning (contracts/spend.md, "Sizing holds"): what helpers' slices and a
// routine's lanes need before they start. The model proxy cuts a call that doesn't fit down to its
// floor (4,096 output tokens) before it stops a run; this is that floor with an agent's usual first
// input, at the model's highest prices. Framework-free.
import { highestRates, type PriceOptions } from './model-rates.js';

/** The input an agent's call usually carries at the least: its system prompt, its tools and the task. */
export const FLOOR_INPUT_TOKENS = 32_000;
/** The least output the model proxy cuts a call to (`MIN_OUTPUT_TOKENS` in the model proxy). */
export const FLOOR_OUTPUT_TOKENS = 4_096;
/** Anthropic's hour-long prompt-cache write, the dearest way its input is billed: the proxy reserves input at it. */
const ANTHROPIC_INPUT_TIMES = 2;
/** The least anything that runs a model needs, also for a model without a price. */
export const MIN_CALL_CENTS = 10;

/**
 * What one model call on `model` may cost at the least, in whole cents (rounded up, at least
 * `MIN_CALL_CENTS`): `FLOOR_INPUT_TOKENS` of input, as if all written to Anthropic's prompt cache
 * for an hour, and `FLOOR_OUTPUT_TOKENS` of output, at its highest rates. A model without a price
 * needs `MIN_CALL_CENTS`.
 */
export function callFloorCents(model: { provider: string; id: string }, options: PriceOptions = {}, date: Date = new Date()): number {
  const rates = highestRates(model.provider, model.id, date, options);
  if (!rates) return MIN_CALL_CENTS;
  const inputTimes = model.provider === 'anthropic' ? ANTHROPIC_INPUT_TIMES : 1;
  const dollars = (FLOOR_INPUT_TOKENS * rates.input * inputTimes + FLOOR_OUTPUT_TOKENS * rates.output) / 1_000_000;
  return Math.max(MIN_CALL_CENTS, Math.ceil(dollars * 100 - 1e-9));
}
