import { describe, expect, it } from 'vitest';
import { setupRouting } from '../index.js';
import { parseRouting } from '../parse.js';
import { classifierProvider, literalValue, providerIdOf, routingProviders } from '../providers.js';
import { ULTRA_CHECK_LINE } from '../effort.js';
import { PROXY, TOKEN, candidate, routingFile } from './fixtures.js';

describe('the providers Auto routes to', () => {
  it('passes keys to Pi as literals', () => {
    expect(literalValue('ofp_abc-DEF_123')).toBe('ofp_abc-DEF_123');
    // Pi reads a dollar sign as an environment variable and a leading exclamation mark as a command.
    expect(literalValue('a$b')).toBe('a$$b');
    expect(literalValue('!rm')).toBe('$!rm');
  });

  it('redirects Pi’s own Anthropic and OpenAI providers to the proxy', () => {
    expect(providerIdOf({ provider: 'anthropic' })).toBe('anthropic');
    expect(providerIdOf({ provider: 'openai' })).toBe('openai');
    expect(providerIdOf({ provider: 'mistral' })).toBe('mistral');
    const routing = parseRouting(
      routingFile({ table: { writing: { medium: [candidate('openai', 'gpt-6.2-sol', 'medium')] } } }),
    )!;
    const [anthropic, openai] = routingProviders(routing);
    // Anthropic's SDK adds /v1 itself.
    expect(anthropic).toEqual({ name: 'anthropic', config: { baseUrl: 'http://models.otterflo.internal:4310', apiKey: TOKEN } });
    expect(openai).toEqual({ name: 'openai', config: { baseUrl: PROXY, apiKey: TOKEN } });
  });

  it('registers Google and Mistral models on Chat Completions, with the levels the table uses', () => {
    const routing = parseRouting(
      routingFile({
        table: {
          writing: { low: [candidate('google', 'gemini-4-carbon', 'low')], high: [candidate('google', 'gemini-4-carbon', 'high'), candidate('mistral', 'mistral-small-2603', 'high', false)] },
        },
      }),
    )!;
    const google = routingProviders(routing).find((registration) => registration.name === 'google')!;
    expect(google.config).toMatchObject({ baseUrl: PROXY, apiKey: TOKEN, api: 'openai-completions', compat: { supportsReasoningEffort: true, thinkingFormat: 'openai' } });
    expect(google.config.models).toEqual([
      {
        id: 'gemini-4-carbon',
        name: 'gemini-4-carbon',
        reasoning: true,
        thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: null },
        input: ['text', 'image'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 1_048_576,
        maxTokens: 32_768,
      },
    ]);
    const mistral = routingProviders(routing).find((registration) => registration.name === 'mistral')!;
    expect(mistral.config.models).toEqual([expect.objectContaining({ id: 'mistral-small-2603', input: ['text'], contextWindow: 262_144, maxTokens: 256_000 })]);
  });

  it('gives a model it has no limits for Pi’s defaults, and no thinking when it only runs at off', () => {
    const routing = parseRouting(routingFile({ table: { quick: { low: [candidate('openai-compatible', 'llama-local', 'off', false)] } } }))!;
    const local = routingProviders(routing).find((registration) => registration.name === 'openai-compatible')!;
    expect(local.config.models).toEqual([expect.objectContaining({ id: 'llama-local', reasoning: false, contextWindow: 128_000, maxTokens: 16_384 })]);
    expect((local.config.models as Array<Record<string, unknown>>)[0]).not.toHaveProperty('thinkingLevelMap');
  });

  it('redirects the decision model’s provider when the run has one', () => {
    expect(classifierProvider(parseRouting(routingFile())!)).toBeNull();
    const routing = parseRouting(routingFile({ classifier: { provider: 'typesafe', id: 'jev-latest', api: 'typesafe-system-one', baseUrl: PROXY, apiKey: TOKEN } }))!;
    expect(classifierProvider(routing)).toEqual({ name: 'typesafe', config: { baseUrl: PROXY, apiKey: TOKEN } });
  });
});

describe('the session’s one call', () => {
  it('without routing: the run’s model at the effort’s thinking level', () => {
    expect(setupRouting({})).toEqual({ effort: 'medium', thinkingLevel: 'medium', systemPromptLines: [], auto: null, providers: [] });
    expect(setupRouting({ effort: 'xhigh', routing: null })).toMatchObject({ effort: 'xhigh', thinkingLevel: 'xhigh', auto: null });
  });

  it('on Ultra: the deepest thinking and the line that checks the result', () => {
    expect(setupRouting({ effort: 'ultra' })).toMatchObject({ thinkingLevel: 'max', systemPromptLines: [ULTRA_CHECK_LINE] });
  });

  it('with routing: Auto and every provider to register first', () => {
    const setup = setupRouting({ effort: 'high', routing: routingFile({ classifier: { provider: 'typesafe', id: 'jev-latest', api: 'typesafe-system-one', baseUrl: PROXY, apiKey: TOKEN } }) });
    expect(setup.auto).toMatchObject({ provider: 'otterflo', id: 'auto', thinkingLevels: ['high'] });
    expect(setup.providers.map((registration) => registration.name)).toEqual(['anthropic', 'google', 'typesafe']);
  });
});
