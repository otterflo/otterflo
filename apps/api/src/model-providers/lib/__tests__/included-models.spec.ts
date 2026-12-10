import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../../config/lib/env.js';
import { includedModelsFrom, includedPriced, isIncludedModel } from '../included-models.js';

const base = {
  API_PUBLIC_URL: 'http://localhost:4302',
  WEB_URL: 'http://localhost:4301',
  DATABASE_URL: 'postgres://user:pass@localhost:1/none',
  REDIS_URL: 'redis://localhost:1',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  STORAGE_INTERNAL_URL: 'http://localhost:4303',
  STORAGE_PUBLIC_URL: 'http://localhost:4303',
  STORAGE_SERVICE_TOKEN: 't',
};

describe('included models', () => {
  it('are off unless the operator sets them', () => {
    expect(includedModelsFrom(parseEnv(base))).toBeNull();
  });

  it('read the provider, key, models, fast model, prices and caps', () => {
    const included = includedModelsFrom(
      parseEnv({
        ...base,
        INCLUDED_MODELS_PROVIDER: 'openai-compatible',
        INCLUDED_MODELS_BASE_URL: 'http://models.internal:9999/v1/',
        INCLUDED_MODELS: 'scripted-model, scripted-big',
        INCLUDED_FAST_MODEL: 'scripted-fast',
        INCLUDED_PRICE_INPUT_USD_PER_MTOK: '1.5',
        INCLUDED_PRICE_OUTPUT_USD_PER_MTOK: '6',
        INCLUDED_MONTHLY_CENTS: '250',
      }),
    )!;
    expect(included).toMatchObject({
      provider: 'openai-compatible',
      apiKey: null,
      baseUrl: 'http://models.internal:9999/v1',
      models: ['scripted-model', 'scripted-big'],
      fastModel: 'scripted-fast',
      monthlyCents: 250,
      dailyCents: 10_000,
    });
    expect(included.prices.map((price) => [price.model, price.input, price.output])).toEqual([
      ['scripted-model', 1.5, 6],
      ['scripted-big', 1.5, 6],
      ['scripted-fast', 1.5, 6],
    ]);
    expect(isIncludedModel(included, { provider: 'openai-compatible', id: 'scripted-fast' })).toBe(true);
    expect(isIncludedModel(included, { provider: 'openai', id: 'scripted-model' })).toBe(false);
    expect(includedPriced(included, { provider: 'openai-compatible', id: 'scripted-big' })).toBe(true);
  });

  it('refuses settings that can’t work', () => {
    expect(() => parseEnv({ ...base, INCLUDED_MODELS_PROVIDER: 'anthropic' })).toThrow(/INCLUDED_MODELS/);
    expect(() => parseEnv({ ...base, INCLUDED_MODELS_PROVIDER: 'anthropic', INCLUDED_MODELS: 'claude-haiku-5-5' })).toThrow(/INCLUDED_MODELS_API_KEY/);
    expect(() => parseEnv({ ...base, INCLUDED_MODELS_PROVIDER: 'openai-compatible', INCLUDED_MODELS: 'm' })).toThrow(/INCLUDED_MODELS_BASE_URL/);
    expect(() => parseEnv({ ...base, INCLUDED_MODELS_PROVIDER: 'anthropic', INCLUDED_MODELS: 'claude-haiku-5-5', INCLUDED_MODELS_API_KEY: 'k', INCLUDED_MODELS_BASE_URL: 'http://x.example' })).toThrow(/INCLUDED_MODELS_BASE_URL/);
    // A priced model needs no price from the environment.
    const anthropic = includedModelsFrom(parseEnv({ ...base, INCLUDED_MODELS_PROVIDER: 'anthropic', INCLUDED_MODELS: 'claude-haiku-5-5', INCLUDED_MODELS_API_KEY: 'k' }))!;
    expect(includedPriced(anthropic, { provider: 'anthropic', id: 'claude-haiku-5-5' })).toBe(true);
  });

  it('makes images with the included Google key only for the image models the operator names (contracts/model-routing.md, "Images")', () => {
    const google = { ...base, INCLUDED_MODELS_PROVIDER: 'google', INCLUDED_MODELS: 'gemini-4-hydrogen', INCLUDED_MODELS_API_KEY: 'k' };
    expect(includedModelsFrom(parseEnv(google))!.imageModels).toEqual([]);
    expect(includedModelsFrom(parseEnv({ ...google, INCLUDED_IMAGE_MODELS: 'gemini-nano-banana-3, gemini-nano-banana-2.1' }))!.imageModels).toEqual(['gemini-nano-banana-3', 'gemini-nano-banana-2.1']);
    expect(() => parseEnv({ ...google, INCLUDED_IMAGE_MODELS: 'imagen-9' })).toThrow(/INCLUDED_IMAGE_MODELS takes gemini-nano-banana-3, gemini-nano-banana-2.1/);
    expect(() => parseEnv({ ...base, INCLUDED_MODELS_PROVIDER: 'anthropic', INCLUDED_MODELS: 'claude-haiku-5-5', INCLUDED_MODELS_API_KEY: 'k', INCLUDED_IMAGE_MODELS: 'gemini-nano-banana-3' })).toThrow(
      /INCLUDED_MODELS_PROVIDER=google/,
    );
  });
});
