// Model providers and the models people can pick for each. Framework-free, with relative imports
// and the price table's plain JavaScript only, so entity files can use it. Prices, and which models
// see images, are in Otterflo's price table (packages/model-prices/prices.json); a test checks
// every model offered here has a price.
import PRICES from '@otterflo/model-prices';

export const MODEL_PROVIDERS = ['anthropic', 'openai', 'google', 'mistral', 'openai-compatible'] as const;
export type ModelProviderKind = (typeof MODEL_PROVIDERS)[number];

/**
 * Speech providers (contracts/product-api.md, "Dictation"): a workspace adds their key the way it
 * adds a model provider's, and they transcribe dictation only, never serving a run's model. A
 * workspace with only these has no model provider of its own.
 */
export const SPEECH_PROVIDERS = ['elevenlabs', 'assemblyai', 'deepgram'] as const;
export type SpeechProviderKind = (typeof SPEECH_PROVIDERS)[number];

export const SPEECH_PROVIDER_LABELS: Record<SpeechProviderKind, string> = {
  elevenlabs: 'ElevenLabs',
  assemblyai: 'AssemblyAI',
  deepgram: 'Deepgram',
};

/** Every kind a `model_providers` row may be: model providers and speech providers. */
export const PROVIDER_KINDS = [...MODEL_PROVIDERS, ...SPEECH_PROVIDERS] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

export const isSpeechProvider = (provider: string): provider is SpeechProviderKind => (SPEECH_PROVIDERS as readonly string[]).includes(provider);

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

/**
 * Each provider's small, quick model: what an agent's small-model calls use unless the agent
 * settings name a fast model (`fastModel`). A provider without one uses the run's model.
 */
export const SMALL_MODELS: Partial<Record<ModelProviderKind, string>> = {
  anthropic: 'claude-haiku-5-5',
  openai: 'gpt-6-luna',
  google: 'gemini-3.8-flash',
  mistral: 'mistral-small-2603',
};

/** Display names of the catalog's models. Other models (openai-compatible) show their id. */
const MODEL_NAMES: Record<string, string> = {
  'claude-sonnet-5-5': 'Claude Sonnet 5.5',
  'claude-opus-5-5': 'Claude Opus 5.5',
  'claude-haiku-5-5': 'Claude Haiku 5.5',
  'claude-fable-5-2': 'Claude Fable 5.2',
  'gpt-6.2-sol': 'GPT-6.2 Sol',
  'gpt-6.2-astra': 'GPT-6.2 Astra',
  'gpt-6.1-terra': 'GPT-6.1 Terra',
  'gpt-6-luna': 'GPT-6 Luna',
  'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
  'gemini-4-carbon': 'Gemini 4 Carbon',
  'gemini-4-argon': 'Gemini 4 Argon',
  'gemini-3.8-flash': 'Gemini 3.8 Flash',
  'mistral-large-4': 'Mistral Large 4',
  'mistral-small-2603': 'Mistral Small 4',
};

export function modelName(id: string): string {
  return MODEL_NAMES[id] ?? id;
}

/** `baseUrl` is required for these providers, allowed for `openai`, and refused for the rest. */
export const BASE_URL_REQUIRED: readonly ModelProviderKind[] = ['openai-compatible'];
export const BASE_URL_ALLOWED: readonly ModelProviderKind[] = ['openai', 'openai-compatible'];

/** Providers that cannot work without a key. A local OpenAI-compatible server may need none. */
export const API_KEY_REQUIRED: readonly ModelProviderKind[] = ['anthropic', 'openai', 'google', 'mistral'];

/**
 * The model a run uses when nothing else names one: no default model in the agent settings and
 * no provider added. In development the runner serves it with ANTHROPIC_API_KEY from apps/runner/.env.
 */
export const FALLBACK_MODEL = { provider: 'anthropic', id: 'claude-sonnet-5-5' } as const;

/**
 * The models that see images, as `<provider>/<model>` (contracts/agent-runs.md, "Images in a run"):
 * the price table's `images` (packages/model-prices/prices.json), which the runner reads too. An
 * OpenAI-compatible model doesn't, until a workspace can say so.
 */
export const IMAGE_MODELS: ReadonlySet<string> = new Set(PRICES.models.filter((model) => model.images).map((model) => `${model.provider}/${model.id}`));

/**
 * Whether a run's model sees images. A run on its person's own plan (model id `default`) uses
 * Claude Code or Codex, whose models all do.
 */
export function seesImages(model: { provider: string; id: string }): boolean {
  if (model.id === 'default') return model.provider === 'anthropic' || model.provider === 'openai';
  return IMAGE_MODELS.has(`${model.provider}/${model.id}`);
}

export function isModelProvider(value: unknown): value is ModelProviderKind {
  return typeof value === 'string' && (MODEL_PROVIDERS as readonly string[]).includes(value);
}
