import PRICES from '@otterflo/model-prices';
import { describe, expect, it } from 'vitest';
import { PROVIDER_MODELS } from '../../../model-providers/lib/model-catalog.js';
import { hasPrice, PRICED_MODELS } from '../prices.js';

describe('which models have a price', () => {
  it('names the price table’s models, the file the runner prices with', () => {
    expect([...PRICED_MODELS].sort()).toEqual(PRICES.models.map((model) => `${model.provider}/${model.id}`).sort());
  });

  it('prices every model the catalog offers', () => {
    for (const [provider, models] of Object.entries(PROVIDER_MODELS)) {
      for (const model of models) expect(hasPrice(provider, model), `${provider}/${model}`).toBe(true);
    }
  });

  it('leaves a model the table lacks unpriced until the run brings a sound price for it', () => {
    const price = { model: 'llama3.3:70b', input: 0.6, output: 2.4, cachedInput: null };
    expect(hasPrice('openai-compatible', 'llama3.3:70b')).toBe(false);
    expect(hasPrice('openai-compatible', 'llama3.3:70b', [price])).toBe(true);
    expect(hasPrice('openai-compatible', 'qwen3:32b', [price])).toBe(false);
    expect(hasPrice('openai-compatible', 'llama3.3:70b', [{ ...price, input: -1 }])).toBe(false);
    // Whatever its provider, as the runner prices it: an included model the operator priced. Which
    // prices reach a run is the API's choice: a workspace may price OpenAI-compatible models only.
    expect(hasPrice('anthropic', 'claude-custom-1', [{ ...price, model: 'claude-custom-1' }])).toBe(true);
  });
});
