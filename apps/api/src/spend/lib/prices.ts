// Which models have a price (contracts/spend.md, "Model prices"): the ones in Otterflo's price
// table, packages/model-prices/prices.json (the runner prices with the same file), and the ones a
// run brings its own price for.
import PRICES from '@otterflo/model-prices';
import { ratesFor } from './model-rates.js';

/** The table's priced models, as `<provider>/<model id>`. */
export const PRICED_MODELS: ReadonlySet<string> = new Set(PRICES.models.map((model) => `${model.provider}/${model.id}`));

/** Providers whose models a workspace may price itself. */
export const PRICEABLE_PROVIDERS = ['openai-compatible'] as const;

/**
 * A price that isn't the table's, in US dollars per million tokens, as the run's context carries it
 * (`model.prices`): a workspace's own for an OpenAI-compatible model, the operator's for an included
 * model, or Otterflo Cloud's for its models, with the cloud's long-context tier where the model has one.
 */
export interface CustomPrice {
  model: string;
  input: number;
  output: number;
  /** Null (or left out): cached input costs the input price. */
  cachedInput: number | null;
  /** A call whose input is over `over` tokens counts at these rates, the whole call. Left out: none. */
  longContext?: { over: number; input: number; output: number; cachedInput: number | null };
}

/**
 * Whether a model has a price, as the runner's `has_price_with`: in the table, or a sound one among
 * `prices` (the run's own, whatever its provider: which prices reach a run is the API's choice, and
 * only OpenAI-compatible models take a workspace's own).
 */
export function hasPrice(provider: string, model: string, prices: readonly CustomPrice[] = []): boolean {
  return ratesFor(provider, model, 0, new Date(), { custom: prices }) !== null;
}
