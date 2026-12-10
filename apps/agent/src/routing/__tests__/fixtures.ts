// A run file's `routing` as the runner writes it, for the routing tests: two providers, every class.
import type { RouteCandidate, RouterRegistry, RoutedModel } from '../types.js';

export const PROXY = 'http://models.otterflo.internal:4310/v1';
export const TOKEN = 'ofp_test-token';

export const candidate = (provider: string, id: string, thinking: string, images = true): Record<string, unknown> => ({
  provider,
  id,
  api: provider === 'anthropic' ? 'anthropic' : 'openai',
  baseUrl: PROXY,
  apiKey: TOKEN,
  thinking,
  images,
});

const haiku = (thinking: string) => candidate('anthropic', 'claude-haiku-5-5', thinking);
const sonnet = (thinking: string) => candidate('anthropic', 'claude-sonnet-5-5', thinking);
const opus = (thinking: string) => candidate('anthropic', 'claude-opus-5-5', thinking);
const carbon = (thinking: string) => candidate('google', 'gemini-4-carbon', thinking);

/** The run file's `routing`, as JSON would give it. */
export function routingFile(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    classes: ['quick', 'writing', 'analysis', 'reasoning', 'design', 'vision'],
    table: {
      quick: { low: [haiku('low')], medium: [haiku('low')], high: [haiku('medium')], ultra: [opus('max')] },
      writing: { low: [haiku('low')], medium: [sonnet('medium'), carbon('medium')], high: [sonnet('high')], max: [opus('max')], ultra: [opus('max')] },
      analysis: { medium: [carbon('medium'), sonnet('medium')], high: [opus('high')], ultra: [opus('max')] },
      reasoning: { medium: [opus('medium')], high: [opus('high')], xhigh: [opus('xhigh')], ultra: [opus('max')] },
      design: { medium: [sonnet('medium')], ultra: [opus('max')] },
      vision: { medium: [sonnet('medium')], ultra: [opus('max')] },
    },
    default: sonnet('medium'),
    classifier: null,
    ...overrides,
  };
}

/** Pi's registry over the routed models, as the session registers them (providerIdOf). */
export function registry(extra: Partial<RouterRegistry> = {}): RouterRegistry & { found: string[] } {
  const known = new Set(['anthropic/claude-haiku-5-5', 'anthropic/claude-sonnet-5-5', 'anthropic/claude-opus-5-5', 'otterflo-google/gemini-4-carbon']);
  const found: string[] = [];
  return {
    found,
    find(provider: string, id: string): RoutedModel | undefined {
      const key = `${provider}/${id}`;
      if (!known.has(key)) return undefined;
      found.push(key);
      return { provider, id };
    },
    ...extra,
  };
}

export const user = (content: unknown) => ({ role: 'user', content });
export const assistant = (text: string) => ({ role: 'assistant', content: [{ type: 'text', text }] });

export type Candidate = RouteCandidate;
