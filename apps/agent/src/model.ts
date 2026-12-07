// The run's model, through the runner's model proxy (contracts/builtin-agent.md, "Run file").
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { withPromptCache } from './prompt-cache.js';
import type { RunModel } from './run-file.js';
import { clipText } from './text.js';

const LABELS: Record<string, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  mistral: 'Mistral',
  'openai-compatible': 'OpenAI-compatible',
};

export const providerLabel = (provider: string) => LABELS[provider] ?? provider;

/**
 * The language model for the run. Anthropic models speak Messages; every other provider speaks
 * Chat Completions to the proxy, which reaches the provider. The token is the run's proxy token,
 * never a provider key. Anthropic calls carry cache breakpoints; Chat Completions providers cache
 * on their own.
 */
export function modelFor(model: RunModel) {
  if (model.api === 'anthropic') return withPromptCache(createAnthropic({ baseURL: model.baseUrl, apiKey: model.apiKey })(model.id));
  return createOpenAICompatible({ name: model.provider, baseURL: model.baseUrl, apiKey: model.apiKey, includeUsage: true }).chatModel(model.id);
}

/** The message in a provider's or the proxy's error body: `{ error: { message } }` or `{ message }`. */
function bodyMessage(body: unknown): string | null {
  if (typeof body !== 'string' || !body.trim()) return null;
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } | string; message?: unknown };
    const message = typeof parsed.error === 'object' ? parsed.error?.message : (parsed.error ?? parsed.message);
    return typeof message === 'string' && message.trim() ? message : null;
  } catch {
    return null;
  }
}

/** A model call's error, said plainly. Never includes the token. */
export function describeModelError(error: unknown, model: Pick<RunModel, 'provider' | 'id'>): string {
  const label = providerLabel(model.provider);
  // The AI SDK wraps a call it retried; the last try says what went wrong.
  const cause = ((error as { lastError?: unknown } | null)?.lastError ?? error) as { statusCode?: unknown; responseBody?: unknown; message?: unknown } | null;
  const status = typeof cause?.statusCode === 'number' ? cause.statusCode : null;
  const message = bodyMessage(cause?.responseBody);
  const firstLine = (text: string) => clipText(text.split('\n')[0]!.trim(), 300);
  if (message) return `The call to ${label} failed: ${firstLine(message)}`;
  if (status === 401) return "The model proxy refused the run's token.";
  if (status === 404) return `${label} doesn't know the model ${model.id}.`;
  if (status === 429) return `${label} is limiting requests for this key. Try again later.`;
  if (status !== null && status >= 500) return `${label} had a problem (${status}). Try again later.`;
  const text = typeof cause?.message === 'string' && cause.message.trim() ? cause.message : error instanceof Error ? error.message : String(error);
  return `The call to ${label} failed: ${firstLine(text)}`;
}
