import PRICES from '@otterflo/model-prices';
import { describe, expect, it } from 'vitest';
import { IMAGE_MODELS, PROVIDER_MODELS, seesImages } from '../model-catalog.js';

describe('which models see images', () => {
  it('names the models the price table says see images, as the runner reads it', () => {
    expect([...IMAGE_MODELS].sort()).toEqual(
      PRICES.models
        .filter((model) => model.images)
        .map((model) => `${model.provider}/${model.id}`)
        .sort(),
    );
    expect(IMAGE_MODELS.size).toBeGreaterThan(10);
  });

  it('says so for every catalog model, a run on its person’s own plan, and no OpenAI-compatible model', () => {
    for (const provider of ['anthropic', 'openai', 'google', 'mistral'] as const) {
      for (const id of PROVIDER_MODELS[provider]) expect(seesImages({ provider, id }), `${provider}/${id}`).toBe(true);
    }
    expect(seesImages({ provider: 'anthropic', id: 'default' })).toBe(true);
    expect(seesImages({ provider: 'openai', id: 'default' })).toBe(true);
    expect(seesImages({ provider: 'openai-compatible', id: 'llama3.3:70b' })).toBe(false);
    expect(seesImages({ provider: 'anthropic', id: 'claude-unknown' })).toBe(false);
  });
});
