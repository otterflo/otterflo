import { describe, expect, it } from 'vitest';
import { callFloorCents, MIN_CALL_CENTS } from '../call-floor.js';

describe('one model call, for planning', () => {
  it('is 32,000 tokens in, as an hour-long cache write on Anthropic, and 4,096 out, at the highest rates', () => {
    // Claude Opus 5.5: 32,000 × $8 + 4,096 × $20 per million = $0.3379.
    expect(callFloorCents({ provider: 'anthropic', id: 'claude-opus-5-5' })).toBe(34);
    // GPT-6.2 Astra: its long-context rates are its highest, input once: 32,000 × $16 + 4,096 × $60 per million.
    expect(callFloorCents({ provider: 'openai', id: 'gpt-6.2-astra' })).toBe(76);
  });

  it('is at least 10 cents, and 10 cents for a model without a price', () => {
    expect(callFloorCents({ provider: 'anthropic', id: 'claude-haiku-5-5' })).toBe(MIN_CALL_CENTS);
    expect(callFloorCents({ provider: 'openai-compatible', id: 'local-model' })).toBe(MIN_CALL_CENTS);
  });

  it("prices a model with the operator's or the workspace's own price", () => {
    // $4 in and $20 out per million on an OpenAI-compatible endpoint: input once.
    const custom = [{ model: 'scripted-model', input: 4, output: 20, cachedInput: null }];
    expect(callFloorCents({ provider: 'openai-compatible', id: 'scripted-model' }, { custom })).toBe(21);
  });
});
