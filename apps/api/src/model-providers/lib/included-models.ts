// Included models (contracts/agent-runs.md, "Model resolution and included models"): models the
// deployment's operator includes, in the environment, for workspaces without a model provider of
// their own. Framework-free.
import type { Env } from '../../config/lib/env.js';
import type { RunModel } from '../../runs/lib/run-types.js';
import type { CustomPrice } from '../../spend/lib/prices.js';
import { PRICED_MODELS } from '../../spend/lib/prices.js';
import type { ModelProviderKind } from './model-catalog.js';

/** The id of the model providers list's read-only Included row. */
export const INCLUDED_PROVIDER_ID = 'included';

export interface IncludedModels {
  provider: ModelProviderKind;
  /** Never stored, returned or logged; it reaches only server runners, in a run's context. */
  apiKey: string | null;
  baseUrl: string | null;
  /** The first is a new workspace's default model. */
  models: string[];
  fastModel: string | null;
  /** Prices for the included models the runner's table doesn't have. */
  prices: CustomPrice[];
  /** Image models the included Google key makes images with (INCLUDED_IMAGE_MODELS); none unless the operator says. */
  imageModels?: string[];
  monthlyCents: number;
  dailyCents: number;
}

/** The included models the environment sets, or null when none are. */
export function includedModelsFrom(env: Env): IncludedModels | null {
  if (!env.INCLUDED_MODELS_PROVIDER || !env.INCLUDED_MODELS.length) return null;
  const provider = env.INCLUDED_MODELS_PROVIDER;
  const models = [...new Set(env.INCLUDED_MODELS)];
  const fastModel = env.INCLUDED_FAST_MODEL?.trim() || null;
  const input = env.INCLUDED_PRICE_INPUT_USD_PER_MTOK;
  const output = env.INCLUDED_PRICE_OUTPUT_USD_PER_MTOK;
  const prices: CustomPrice[] =
    input === undefined || output === undefined
      ? []
      : [...new Set([...models, ...(fastModel ? [fastModel] : [])])]
          .filter((model) => !PRICED_MODELS.has(`${provider}/${model}`))
          .map((model) => ({ model, input, output, cachedInput: null }));
  return {
    provider,
    apiKey: env.INCLUDED_MODELS_API_KEY?.trim() || null,
    baseUrl: env.INCLUDED_MODELS_BASE_URL ?? null,
    models,
    fastModel,
    prices,
    imageModels: provider === 'google' ? [...new Set(env.INCLUDED_IMAGE_MODELS)] : [],
    monthlyCents: env.INCLUDED_MONTHLY_CENTS,
    dailyCents: env.INCLUDED_DAILY_CENTS,
  };
}

/** Whether a model is one of the included ones (its fast model included). */
export function isIncludedModel(included: IncludedModels | null, model: RunModel): boolean {
  if (!included || model.provider !== included.provider) return false;
  return included.models.includes(model.id) || included.fastModel === model.id;
}

/** Whether an included model has a price: in the runner's table, or the environment's. */
export function includedPriced(included: IncludedModels, model: RunModel): boolean {
  return PRICED_MODELS.has(`${model.provider}/${model.id}`) || included.prices.some((price) => price.model === model.id);
}
