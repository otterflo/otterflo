import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { IMAGE_MODELS, PROVIDER_MODELS, seesImages } from '../model-catalog.js';

describe('which models see images', () => {
  it('names the models the runner’s price table says see images', () => {
    const table = readFileSync(new URL('../../../../../runner/src/prices.rs', import.meta.url), 'utf8');
    const entries = [...table.matchAll(/key: "([^"]+)",[\s\S]*?images: (true|false),/g)].map((match) => [match[1], match[2] === 'true'] as const);
    expect(entries.length).toBe([...table.matchAll(/key: "/g)].length);
    expect([...IMAGE_MODELS].sort()).toEqual(entries.filter(([, images]) => images).map(([key]) => key).sort());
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
