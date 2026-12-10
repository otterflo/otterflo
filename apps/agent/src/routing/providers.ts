// The physical models Auto routes to, as Pi providers (contracts/model-routing.md, "In the
// agent"). Pi's router may only return models of its catalog whose provider has credentials, so
// the session registers these before the virtual model. Every one calls the run's model proxy
// with the run's token, under its own provider's id (`anthropic`, `google`…), as the session
// registers the run's own model:
// - Anthropic and OpenAI: Pi's own providers, redirected to the proxy. Their catalog (context
//   windows, output limits, thinking levels, compatibility) stays Pi's.
// - Google, Mistral and OpenAI-compatible: the proxy speaks OpenAI Chat Completions to them, so
//   each is registered on Pi's `openai-completions` API with the routed models and the facts below.
import type { RouteCandidate, RunRouting, ThinkingLevel } from './types.js';

/** Pi's own providers the proxy serves with their native APIs: redirected, not replaced. */
const NATIVE = new Set(['anthropic', 'openai']);

/** The Pi provider a candidate is registered under: its own provider's id. */
export function providerIdOf(candidate: Pick<RouteCandidate, 'provider'>): string {
  return candidate.provider;
}

/**
 * A literal for Pi's config values, which read a dollar sign as the start of an environment
 * variable and a leading exclamation mark as a command: each dollar sign is doubled, and a leading
 * exclamation mark gets a dollar sign before it. Proxy tokens have neither, but a key is never
 * left to chance.
 */
export function literalValue(value: string): string {
  const escaped = value.split('$').join('$$');
  return escaped.startsWith('!') ? `$${escaped}` : escaped;
}

/**
 * Context window and output limit of the models the proxy calls through Chat Completions, from
 * each provider's model pages (as Pi 1.7.0's catalog has them, read 2026-12-09). A model not here
 * gets Pi's defaults.
 */
const LIMITS: Record<string, { contextWindow: number; maxTokens: number }> = {
  'gemini-4-hydrogen': { contextWindow: 1_048_576, maxTokens: 65_536 },
  'gemini-4-carbon': { contextWindow: 1_048_576, maxTokens: 32_768 },
  'gemini-4-argon': { contextWindow: 1_048_576, maxTokens: 32_768 },
  'gemini-3.8-flash': { contextWindow: 1_048_576, maxTokens: 65_536 },
  'mistral-large-4': { contextWindow: 1_048_576, maxTokens: 262_144 },
  'mistral-small-2603': { contextWindow: 262_144, maxTokens: 256_000 },
};
const DEFAULT_LIMITS = { contextWindow: 128_000, maxTokens: 16_384 };

/** The levels Pi may send, mapped to themselves; every other level is hidden, so Pi clamps to these. */
const LEVELS: readonly ThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

/** A Pi provider registration: `pi.registerProvider(name, config)`. */
export interface ProviderRegistration {
  name: string;
  config: Record<string, unknown>;
}

/** Anthropic's SDK adds /v1 itself: the proxy's root. */
const root = (baseUrl: string) => baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');

/**
 * The thinking levels a model takes, as the API's table shows them: every level it is listed at,
 * in any class or effort. The API already clamped each to what the model takes
 * (contracts/model-routing.md, "Effort on each model family").
 */
function levelsOf(routing: RunRouting, provider: string, id: string): Set<ThinkingLevel> {
  const levels = new Set<ThinkingLevel>();
  const add = (candidate: RouteCandidate) => {
    if (candidate.provider === provider && candidate.id === id) levels.add(candidate.thinking);
  };
  add(routing.default);
  for (const efforts of Object.values(routing.table)) for (const list of Object.values(efforts ?? {})) list?.forEach(add);
  return levels;
}

/** Every model the routing table names, once, by Pi provider. */
function modelsByProvider(routing: RunRouting): Map<string, RouteCandidate[]> {
  const byProvider = new Map<string, RouteCandidate[]>();
  const add = (candidate: RouteCandidate) => {
    const list = byProvider.get(candidate.provider) ?? [];
    if (!list.some((known) => known.id === candidate.id)) list.push(candidate);
    byProvider.set(candidate.provider, list);
  };
  add(routing.default);
  for (const efforts of Object.values(routing.table)) for (const list of Object.values(efforts ?? {})) list?.forEach(add);
  return byProvider;
}

/**
 * The providers to register before Auto's virtual model, one per provider in the table. Each
 * carries the run's proxy token as its key: never log a registration.
 */
export function routingProviders(routing: RunRouting): ProviderRegistration[] {
  const registrations: ProviderRegistration[] = [];
  for (const [provider, models] of modelsByProvider(routing)) {
    const first = models[0]!;
    if (NATIVE.has(provider)) {
      // Anthropic's SDK adds /v1 itself.
      registrations.push({ name: provider, config: { baseUrl: provider === 'anthropic' ? root(first.baseUrl) : first.baseUrl, apiKey: literalValue(first.apiKey) } });
      continue;
    }
    registrations.push({
      name: providerIdOf(first),
      config: {
        name: `${provider} through Otterflo`,
        baseUrl: first.baseUrl,
        apiKey: literalValue(first.apiKey),
        api: 'openai-completions',
        // The proxy's URL tells Pi nothing about the provider behind it: say what the proxy takes.
        compat: { supportsStore: false, supportsDeveloperRole: false, supportsReasoningEffort: true, thinkingFormat: 'openai', maxTokensField: 'max_tokens' },
        models: models.map((model) => {
          const levels = levelsOf(routing, provider, model.id);
          const reasoning = [...levels].some((level) => level !== 'off');
          return {
            id: model.id,
            name: model.id,
            reasoning,
            ...(reasoning ? { thinkingLevelMap: Object.fromEntries(LEVELS.map((level) => [level, levels.has(level) && level !== 'off' ? level : null])) } : {}),
            input: model.images ? ['text', 'image'] : ['text'],
            // The proxy counts every call at the runner's prices; Pi's own count stays at zero.
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            ...(LIMITS[model.id] ?? DEFAULT_LIMITS),
          };
        }),
      },
    });
  }
  return registrations;
}

/**
 * The decision model's provider, redirected to the proxy (Pi's own `typesafe` provider keeps its
 * catalog), or null when the run has no decision model.
 */
export function classifierProvider(routing: RunRouting): ProviderRegistration | null {
  const classifier = routing.classifier;
  if (!classifier) return null;
  return { name: classifier.provider, config: { baseUrl: classifier.baseUrl, apiKey: literalValue(classifier.apiKey) } };
}
