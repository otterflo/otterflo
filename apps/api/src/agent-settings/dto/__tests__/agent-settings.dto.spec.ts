import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { ModelRefDto } from '../agent-settings.dto.js';

const problems = async (body: Record<string, unknown>) => (await validate(plainToInstance(ModelRefDto, body))).map((error) => error.property);

describe('a model ref', () => {
  it('takes a provider and model id, and Auto as auto/auto (contracts/model-routing.md)', async () => {
    expect(await problems({ provider: 'anthropic', id: 'claude-sonnet-5-5' })).toEqual([]);
    expect(await problems({ provider: 'auto', id: 'auto' })).toEqual([]);
    // `auto` is a model id another provider may have: only the provider `auto` is Auto.
    expect(await problems({ provider: 'openai-compatible', id: 'auto' })).toEqual([]);
  });

  it('refuses the provider auto with any other id, and unknown providers', async () => {
    expect(await problems({ provider: 'auto', id: 'claude-sonnet-5-5' })).toEqual(['id']);
    expect(await problems({ provider: 'auto', id: 'Auto' })).toEqual(['id']);
    expect(await problems({ provider: 'nope', id: 'x' })).toEqual(['provider']);
  });
});
