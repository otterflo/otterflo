import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PROVIDER_MODELS } from '../../../model-providers/lib/model-catalog.js';
import { hasPrice, PRICED_MODELS } from '../prices.js';

describe('which models have a price', () => {
  it('names the same models as the runner’s price table', () => {
    const table = readFileSync(new URL('../../../../../runner/src/prices.rs', import.meta.url), 'utf8');
    const keys = [...table.matchAll(/key: "([^"]+)"/g)].map((match) => match[1]);
    expect(keys.length).toBeGreaterThan(0);
    expect([...PRICED_MODELS].sort()).toEqual([...new Set(keys)].sort());
  });

  it('prices every model the catalog offers', () => {
    for (const [provider, models] of Object.entries(PROVIDER_MODELS)) {
      for (const model of models) expect(hasPrice(provider, model), `${provider}/${model}`).toBe(true);
    }
  });

  it('leaves OpenAI-compatible models unpriced until the workspace sets a price', () => {
    expect(hasPrice('openai-compatible', 'llama3.3:70b')).toBe(false);
    expect(hasPrice('openai-compatible', 'llama3.3:70b', [{ model: 'llama3.3:70b' }])).toBe(true);
    expect(hasPrice('openai-compatible', 'qwen3:32b', [{ model: 'llama3.3:70b' }])).toBe(false);
    // A workspace can't price a model of a provider the table prices.
    expect(hasPrice('anthropic', 'claude-unknown', [{ model: 'claude-unknown' }])).toBe(false);
  });
});
