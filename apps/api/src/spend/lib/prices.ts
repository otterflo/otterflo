// Which models have a price (contracts/spend.md, "Model prices"). The runner prices calls with
// its own table, apps/runner/src/prices.rs; this list names the same models, and a unit test
// reads that file to keep the two in step.

/** The runner's priced models, as `<provider>/<model id>`. */
export const PRICED_MODELS: ReadonlySet<string> = new Set([
  'anthropic/claude-opus-5-5',
  'anthropic/claude-sonnet-5-5',
  'anthropic/claude-haiku-5-5',
  'anthropic/claude-fable-5-2',
  'openai/gpt-6.2-sol',
  'openai/gpt-6.2-astra',
  'openai/gpt-6.1-sol',
  'openai/gpt-6.1-terra',
  'openai/gpt-6-luna',
  'openai/gpt-6-sol',
  'google/gemini-4-hydrogen',
  'google/gemini-4-carbon',
  'google/gemini-4-argon',
  'google/gemini-3.8-flash',
  'mistral/mistral-large-4',
  'mistral/mistral-small-2603',
  // Auto's decision model (contracts/model-routing.md, "Classifier"): never a run's model.
  'typesafe/jev-1.14',
  'typesafe/jev-1.13',
  'typesafe/jev-latest',
]);

/** Providers whose models a workspace may price itself. */
export const PRICEABLE_PROVIDERS = ['openai-compatible'] as const;

/** A workspace's price for a model, in US dollars per million tokens, as the run's context carries it. */
export interface CustomPrice {
  model: string;
  input: number;
  output: number;
  cachedInput: number | null;
}

/** Whether a model has a price: in the runner's table, or set by the workspace. */
export function hasPrice(provider: string, model: string, custom: readonly Pick<CustomPrice, 'model'>[] = []): boolean {
  if (PRICED_MODELS.has(`${provider}/${model}`)) return true;
  return (PRICEABLE_PROVIDERS as readonly string[]).includes(provider) && custom.some((price) => price.model === model);
}
