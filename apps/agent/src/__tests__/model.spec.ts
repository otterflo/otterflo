import { InMemoryCredentialStore } from '@earendil-works/pi-ai';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vitest';
import { describeModelError, isRefusal, literalConfigValue, proxyBaseUrl, registerProxyModels, thinkingFor } from '../model.js';

const anthropic = { provider: 'anthropic', id: 'claude-sonnet-5-5' };

describe('model errors', () => {
  it("uses the proxy's or provider's own message when the answer has one", () => {
    const proxy = JSON.stringify({ type: 'error', error: { type: 'permission_error', code: 'budget', message: "This model call could cost up to $1.92, more than the $0.50 left of the run's spending limit of $0.50, so Otterflo stopped the run." } });
    expect(describeModelError(`403 ${proxy}`, anthropic)).toBe(
      "The call to Anthropic failed: This model call could cost up to $1.92, more than the $0.50 left of the run's spending limit of $0.50, so Otterflo stopped the run.",
    );
    expect(describeModelError(`400 ${JSON.stringify({ error: { message: 'Bad tool schema.\nDetails…' } })}`, { provider: 'mistral', id: 'm' })).toBe('The call to Mistral failed: Bad tool schema.');
    expect(describeModelError(new Error(`400 ${JSON.stringify({ message: 'Too long.' })}`), anthropic)).toBe('The call to Anthropic failed: Too long.');
  });

  it('goes by the status without a message', () => {
    expect(describeModelError('401 status code (no body)', anthropic)).toBe("The model proxy refused the run's token.");
    expect(describeModelError('404 not json', anthropic)).toBe("Anthropic doesn't know the model claude-sonnet-5-5.");
    expect(describeModelError('429', { provider: 'openai-compatible', id: 'm' })).toBe('OpenAI-compatible is limiting requests for this key. Try again later.');
    expect(describeModelError('503 Service Unavailable', { provider: 'google', id: 'm' })).toBe('Google had a problem (503). Try again later.');
    expect(describeModelError(new Error('Connection error.\n  at …'), anthropic)).toBe('The call to Anthropic failed: Connection error.');
  });

  it('tells a refusal from other failures', () => {
    expect(isRefusal('The model refused to complete the request')).toBe(true);
    expect(isRefusal('Provider finish_reason: content_filter')).toBe(true);
    expect(isRefusal('Provider stopped with: sensitive')).toBe(true);
    expect(isRefusal('403 budget')).toBe(false);
    expect(isRefusal(undefined)).toBe(false);
  });
});

describe('the run model on Pi', () => {
  it('maps effort to a thinking level, ultra to the most, and asks for none without effort', () => {
    expect(['low', 'medium', 'high', 'xhigh', 'max', 'ultra'].map((effort) => thinkingFor(effort as never))).toEqual(['low', 'medium', 'high', 'xhigh', 'max', 'max']);
    expect(thinkingFor(null)).toBe('off');
  });

  it("keeps a token literal in Pi's config values", () => {
    expect(literalConfigValue('ofp_plain')).toBe('ofp_plain');
    expect(literalConfigValue('ofp_$HOME')).toBe('ofp_$$HOME');
    expect(literalConfigValue('!rm -rf /')).toBe('$!rm -rf /');
  });

  it("gives Pi the proxy's address the way each API adds its path", () => {
    expect(proxyBaseUrl({ api: 'anthropic', baseUrl: 'http://models.otterflo.internal:4310/v1' })).toBe('http://models.otterflo.internal:4310');
    expect(proxyBaseUrl({ api: 'openai', baseUrl: 'http://models.otterflo.internal:4310/v1/' })).toBe('http://models.otterflo.internal:4310/v1');
  });

  it("keeps what Pi's catalog knows of a model registered after another of its provider, as the router's candidates are", async () => {
    const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, refreshOnCreate: false });
    const known = runtime.getModel('anthropic', 'claude-haiku-4-5')!;
    expect(known).toMatchObject({ reasoning: true, contextWindow: 200_000, maxTokens: 64_000 });
    const proxied = (id: string) => ({ provider: 'anthropic', id, api: 'anthropic' as const, baseUrl: 'http://proxy/v1', apiKey: 'ofp_x', images: true });
    // The run's model first, which replaces the provider's catalog; then the candidates.
    registerProxyModels(runtime, [proxied('claude-sonnet-5-5')]);
    const [sonnet, haiku] = registerProxyModels(runtime, [proxied('claude-sonnet-5-5'), proxied('claude-haiku-4-5')]);
    expect(haiku).toMatchObject({ id: 'claude-haiku-4-5', baseUrl: 'http://proxy', reasoning: true, contextWindow: 200_000, maxTokens: 64_000 });
    expect(sonnet).toMatchObject({ reasoning: true, contextWindow: 1_000_000, maxTokens: 128_000 });
    // A model Pi doesn't know gets the plain defaults, whenever it is registered.
    const [, unknown] = registerProxyModels(runtime, [proxied('claude-sonnet-5-5'), proxied('claude-next')]);
    expect(unknown).toMatchObject({ reasoning: false, contextWindow: 128_000, maxTokens: 16_384 });
  });

  it("registers the run's models through the proxy, with what Pi knows of them and plain requests", async () => {
    const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, refreshOnCreate: false });
    const [claude, local] = registerProxyModels(runtime, [
      { provider: 'anthropic', id: 'claude-sonnet-5-5', api: 'anthropic', baseUrl: 'http://proxy/v1', apiKey: 'ofp_x', images: true },
      { provider: 'openai-compatible', id: 'qwen-local', api: 'openai', baseUrl: 'http://proxy/v1', apiKey: 'ofp_x', images: false },
    ]);
    expect(claude).toMatchObject({ provider: 'anthropic', id: 'claude-sonnet-5-5', api: 'anthropic-messages', baseUrl: 'http://proxy', reasoning: true, input: ['text', 'image'] });
    expect(claude!.compat).toMatchObject({ supportsMidConvoSystemMessages: false, supportsMessageThreads: false });
    expect(claude!.cost).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    // A model Pi doesn't know: no reasoning, text only.
    expect(local).toMatchObject({ api: 'openai-completions', baseUrl: 'http://proxy/v1', reasoning: false, input: ['text'] });
    // Pi's own catalog for the provider is gone: it calls nothing but the proxy.
    expect(runtime.getModels('anthropic').map((model) => model.id)).toEqual(['claude-sonnet-5-5']);
    const auth = await runtime.getAuth(claude!);
    expect(JSON.stringify(auth)).toContain('ofp_x');
  });
});
