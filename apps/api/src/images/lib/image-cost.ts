// What an image call may cost at most, held before it goes, and what it cost, charged after
// (contracts/model-routing.md, "Images", "Spend"). Otterflo Cloud's gateway counts its calls the
// same way. Framework-free.
import type { ImageRates, ImageSize } from './image-models.js';

/** A prompt's input tokens are counted at most as its UTF-8 bytes divided by this, as a search answer's are. */
export const BYTES_PER_TOKEN = 3;
/**
 * What one reference image counts as, at most, in input tokens: twice the most Google documents
 * for an input image to Gemini 3 and 4 models (2,240 at `ultra_high`; 1,120 by default).
 */
export const REFERENCE_INPUT_TOKENS = 4480;

/** The limits of the model a call goes to. */
export interface ImageLimits {
  imageTokens: Record<ImageSize, number>;
  maxOutputTokens: number;
}

export interface ImageWorstCase {
  /** In US cents. */
  cents: number;
  inputTokens: number;
  imageTokens: number;
  /** Text and thinking the model may write besides the image: the rest of its output limit. */
  textTokens: number;
}

/**
 * A call's worst case: its prompt's bytes ÷ 3 and each reference at REFERENCE_INPUT_TOKENS as
 * input, the size's image tokens, and the rest of the model's output limit as text and thinking.
 */
export function imageWorstCase(rates: ImageRates, limits: ImageLimits, call: { promptBytes: number; references: number; size: ImageSize }): ImageWorstCase {
  const inputTokens = Math.ceil(Math.max(0, call.promptBytes) / BYTES_PER_TOKEN) + Math.max(0, call.references) * REFERENCE_INPUT_TOKENS;
  const imageTokens = limits.imageTokens[call.size];
  const textTokens = Math.max(0, limits.maxOutputTokens - imageTokens);
  const dollars = (inputTokens * rates.input + textTokens * rates.output + imageTokens * rates.image) / 1_000_000;
  return { cents: dollars * 100, inputTokens, imageTokens, textTokens };
}

/** What an answer's `usage` says it used. */
export interface ImageUsage {
  inputTokens: number;
  /** Text and thinking together. */
  textTokens: number;
  imageTokens: number;
}

/** A call's cost in US cents, from what it used. */
export function imageCostCents(rates: ImageRates, usage: ImageUsage): number {
  const dollars = (usage.inputTokens * rates.input + usage.textTokens * rates.output + usage.imageTokens * rates.image) / 1_000_000;
  return dollars * 100;
}

/**
 * What a call is charged: nothing when it never went out or the provider refused it (an error
 * status); its cost when its answer said what it used; else its worst case (an answer without
 * usage, or a call cut after it went out: Google finishes a call that isn't streamed).
 */
export function imageCharge(
  rates: ImageRates,
  outcome: { sent: boolean; refused: boolean; usage: ImageUsage | null; worstCents: number },
): { chargeCents: number; costCents: number | null } {
  if (!outcome.sent || outcome.refused) return { chargeCents: 0, costCents: null };
  if (!outcome.usage) return { chargeCents: outcome.worstCents, costCents: null };
  const cost = imageCostCents(rates, outcome.usage);
  return { chargeCents: cost, costCents: cost };
}
