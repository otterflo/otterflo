// The run's model, through the runner's model proxy (contracts/builtin-agent.md, "Run file"), as Pi
// models: Anthropic models speak Messages, every other provider Chat Completions to the proxy,
// which reaches the provider. The key is the run's proxy token, never a provider key.
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { clipText } from '@otterflo/policy';
import type { Effort, RunModel } from './run-file.js';

const LABELS: Record<string, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  mistral: 'Mistral',
  'openai-compatible': 'OpenAI-compatible',
};

export const providerLabel = (provider: string) => LABELS[provider] ?? provider;

/** Pi's thinking levels. */
export type ThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/**
 * The thinking level for an effort, on the run's one model. `ultra` is the most the model offers.
 * Pi clamps the level to what the model supports (a model without reasoning thinks `off`). A run
 * file without `effort` (an API from before it) asks for no thinking, as the agent always did.
 */
export function thinkingFor(effort: Effort | null): ThinkingLevel {
  if (!effort) return 'off';
  return effort === 'ultra' ? 'max' : effort;
}

/** A model Pi calls through the proxy: what the runner wrote, plus the API it speaks there. */
export type ProxyModel = Pick<RunModel, 'provider' | 'id' | 'api' | 'baseUrl' | 'apiKey' | 'images'>;

/**
 * A literal for Pi's config values, which read `$NAME` as an environment variable and a leading
 * `!` as a command to run: `$$` is a `$`, and `$!` a `!`.
 */
export function literalConfigValue(value: string): string {
  const escaped = value.replace(/\$/g, '$$$$');
  return escaped.startsWith('!') ? `$${escaped}` : escaped;
}

/**
 * The proxy's address for Pi: Chat Completions under `<root>/v1`, as the run file has it, and
 * Anthropic Messages at the root, since Pi adds `/v1/messages` itself.
 */
export function proxyBaseUrl(model: Pick<RunModel, 'api' | 'baseUrl'>): string {
  const base = model.baseUrl.replace(/\/+$/, '');
  return model.api === 'anthropic' ? base.replace(/\/v1$/, '') : base;
}

type PiModel = NonNullable<ReturnType<ModelRuntime['getModel']>>;

/**
 * Pi's own catalog of each provider, by runtime, as it was before registerProxyModels first replaced
 * the provider: a later call (the router's candidates after the run's model) still finds each
 * model's limits and thinking there, not the models registered since.
 */
const catalogs = new WeakMap<ModelRuntime, Map<string, ReadonlyMap<string, PiModel>>>();

/** A provider's models in Pi's own catalog, read once per runtime, before anything replaces them. */
function catalogOf(runtime: ModelRuntime, provider: string): ReadonlyMap<string, PiModel> {
  let providers = catalogs.get(runtime);
  if (!providers) catalogs.set(runtime, (providers = new Map()));
  let models = providers.get(provider);
  if (!models) {
    models = new Map(runtime.getModels(provider).map((model) => [model.id, model as PiModel]));
    providers.set(provider, models);
  }
  return models;
}

/** What Pi's catalog knows of a model the proxy serves: its limits and how it thinks. */
function catalogFields(known: (PiModel & Record<string, unknown>) | undefined, api: string): Record<string, unknown> {
  if (!known) return { reasoning: false, contextWindow: 128_000, maxTokens: 16_384 };
  const fields: Record<string, unknown> = {
    reasoning: known.reasoning === true,
    contextWindow: known.contextWindow,
    maxTokens: known.maxTokens,
  };
  for (const key of ['thinkingLevelMap', 'promptCache', 'inputLimits']) if (known[key] !== undefined) fields[key] = known[key];
  // A compat setting is about one wire format: kept only when the proxy speaks the same one.
  if (known.api === api && known.compat) fields.compat = known.compat;
  return fields;
}

/**
 * Requests in the plain shape every provider behind the proxy takes: the system prompt only at the
 * start (never system messages mid-conversation, tool changes or effort-only messages there), and
 * the whole conversation each time (no message threads).
 */
const PLAIN_REQUESTS: Record<string, Record<string, boolean>> = {
  'anthropic-messages': { supportsMidConvoSystemMessages: false, supportsMidConvoToolChanges: false, supportsMidConvoEffort: false, supportsMessageThreads: false },
  'openai-completions': { supportsMidConvoSystemMessages: false, supportsMidConvoToolAdditions: false },
};

/**
 * Chat Completions fields every provider behind the proxy takes: `store` and `max_completion_tokens`
 * are OpenAI's own, so others get `max_tokens` and no `store`.
 */
function chatFields(model: ProxyModel): Record<string, unknown> {
  if (model.api !== 'openai') return {};
  const openai = model.provider === 'openai';
  return { supportsStore: openai, maxTokensField: openai ? 'max_completion_tokens' : 'max_tokens' };
}

/**
 * Registers the models the run may call with Pi, each provider once: its address is the proxy's,
 * its key the run's token. A provider's catalog is replaced by these models, so Pi never calls a
 * provider itself. Returns each model, in the order given.
 */
export function registerProxyModels(runtime: ModelRuntime, models: readonly ProxyModel[]): PiModel[] {
  const byProvider = new Map<string, ProxyModel[]>();
  for (const model of models) byProvider.set(model.provider, [...(byProvider.get(model.provider) ?? []).filter((other) => other.id !== model.id), model]);
  // Every provider's catalog before any registration below replaces one.
  const catalog = new Map([...byProvider.keys()].map((provider) => [provider, catalogOf(runtime, provider)]));
  for (const [provider, list] of byProvider) {
    const first = list[0]!;
    const api = first.api === 'anthropic' ? 'anthropic-messages' : 'openai-completions';
    runtime.registerProvider(provider, {
      name: providerLabel(provider),
      baseUrl: proxyBaseUrl(first),
      apiKey: literalConfigValue(first.apiKey),
      api,
      models: list.map((model) => ({
        id: model.id,
        name: model.id,
        api: model.api === 'anthropic' ? 'anthropic-messages' : 'openai-completions',
        baseUrl: proxyBaseUrl(model),
        // The proxy prices every call itself (contracts/spend.md).
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        ...(() => {
          const api = model.api === 'anthropic' ? 'anthropic-messages' : 'openai-completions';
          const fields = catalogFields(catalog.get(provider)!.get(model.id) as (PiModel & Record<string, unknown>) | undefined, api);
          return { ...fields, compat: { ...(fields.compat as Record<string, unknown> | undefined), ...PLAIN_REQUESTS[api], ...chatFields(model) } };
        })(),
        input: model.images ? ['text', 'image'] : ['text'],
      })),
    } as Parameters<ModelRuntime['registerProvider']>[1]);
  }
  return models.map((model) => {
    const found = runtime.getModel(model.provider, model.id);
    if (!found) throw new Error(`Pi has no model ${model.provider}/${model.id} after registering it.`);
    return found;
  });
}

/** The message in a provider's or the proxy's error body: `{ error: { message } }` or `{ message }`. */
function bodyMessage(body: string): string | null {
  const start = body.indexOf('{');
  if (start === -1) return null;
  try {
    const parsed = JSON.parse(body.slice(start)) as { error?: { message?: unknown } | string; message?: unknown };
    const message = typeof parsed.error === 'object' ? parsed.error?.message : (parsed.error ?? parsed.message);
    return typeof message === 'string' && message.trim() ? message : null;
  } catch {
    return null;
  }
}

/** Whether a failed call's message says the model refused to answer. */
export function isRefusal(message: string | undefined): boolean {
  return !!message && /refused to complete|finish_reason: content_filter|stopped with: sensitive/i.test(message);
}

/**
 * A model call's error (the failed message's `errorMessage`), said plainly. Never includes the
 * token: the proxy and providers don't send it back, and Pi's messages carry the status and body.
 */
export function describeModelError(error: unknown, model: Pick<RunModel, 'provider' | 'id'>): string {
  const label = providerLabel(model.provider);
  const text = typeof error === 'string' ? error : error instanceof Error ? error.message : String(error ?? '');
  const firstLine = (value: string) => clipText(value.split('\n')[0]!.trim(), 300);
  const message = bodyMessage(text);
  if (message) return `The call to ${label} failed: ${firstLine(message)}`;
  const status = /^(?:Error: )?(\d{3})\b/.exec(text.trim())?.[1];
  const code = status ? Number(status) : null;
  if (code === 401) return "The model proxy refused the run's token.";
  if (code === 404) return `${label} doesn't know the model ${model.id}.`;
  if (code === 429) return `${label} is limiting requests for this key. Try again later.`;
  if (code !== null && code >= 500) return `${label} had a problem (${code}). Try again later.`;
  return `The call to ${label} failed: ${firstLine(text.trim() || 'no answer')}`;
}
