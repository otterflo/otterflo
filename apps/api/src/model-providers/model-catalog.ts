// Model providers and the models people can pick for each. Framework-free with relative
// imports only, so entity files can use it. Prices live in the agent worker
// (apps/agents/src/models/prices.ts); keep the two lists in step.

export const MODEL_PROVIDERS = ['anthropic', 'openai', 'google', 'mistral', 'openai-compatible'] as const;
export type ModelProviderKind = (typeof MODEL_PROVIDERS)[number];

export const PROVIDER_LABELS: Record<ModelProviderKind, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  mistral: 'Mistral',
  'openai-compatible': 'OpenAI-compatible',
};

/** The models offered for each provider, the provider's default first. */
export const PROVIDER_MODELS: Record<ModelProviderKind, readonly string[]> = {
  anthropic: ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'],
  openai: ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6-luna'],
  google: ['gemini-4-hydrogen', 'gemini-4-carbon', 'gemini-4-argon', 'gemini-3.8-flash'],
  mistral: ['mistral-large-4', 'mistral-small-2603'],
  // Declared per provider when it is added (a local or self-hosted endpoint).
  'openai-compatible': [],
};

/** `baseUrl` is required for these providers, allowed for `openai`, and refused for the rest. */
export const BASE_URL_REQUIRED: readonly ModelProviderKind[] = ['openai-compatible'];
export const BASE_URL_ALLOWED: readonly ModelProviderKind[] = ['openai', 'openai-compatible'];

/** Providers that cannot work without a key. A local OpenAI-compatible server may need none. */
export const API_KEY_REQUIRED: readonly ModelProviderKind[] = ['anthropic', 'openai', 'google', 'mistral'];

/**
 * The model a run uses when nothing else names one: no default model in the agent settings and
 * no provider added. In development the worker serves it with ANTHROPIC_API_KEY from apps/agents/.env.
 */
export const FALLBACK_MODEL = { provider: 'anthropic', id: 'claude-sonnet-5-5' } as const;

export function isModelProvider(value: unknown): value is ModelProviderKind {
  return typeof value === 'string' && (MODEL_PROVIDERS as readonly string[]).includes(value);
}
