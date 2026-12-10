import { describe, expect, it } from 'vitest';
import type { RunModel } from '../../../runs/lib/run-types.js';
import { PROVIDER_MODELS } from '../model-catalog.js';
import { autoChooses, buildRouting, routingModels } from '../model-routing.js';

const of = (provider: 'anthropic' | 'openai' | 'google' | 'mistral'): RunModel[] => PROVIDER_MODELS[provider].map((id) => ({ provider, id }));
const priced = () => true;
const sonnet = { provider: 'anthropic', id: 'claude-sonnet-5-5' };
const ids = (list: Array<{ provider: string; id: string }> | undefined) => (list ?? []).map((model) => `${model.provider}/${model.id}`);

describe('a run’s routing table', () => {
  it('lists each class’s catalog models the workspace can use, at the run’s effort only, with their thinking', () => {
    const routing = buildRouting({ available: of('anthropic'), priced, defaultModel: sonnet, effort: 'medium' });
    expect(routing.classes).toEqual(['quick', 'writing', 'analysis', 'reasoning', 'design', 'vision']);
    expect(Object.keys(routing.table.writing!)).toEqual(['medium']);
    expect(routing.table.quick!.medium).toEqual([{ provider: 'anthropic', id: 'claude-haiku-5-5', thinking: 'low', images: true }]);
    expect(ids(routing.table.reasoning!.medium)).toEqual(['anthropic/claude-opus-5-5', 'anthropic/claude-sonnet-5-5']);
    expect(routing.table.reasoning!.medium![0]!.thinking).toBe('medium');
    expect(routing.default).toEqual({ provider: 'anthropic', id: 'claude-sonnet-5-5', thinking: 'medium', images: true });
  });

  it('takes the best three across providers', () => {
    const routing = buildRouting({ available: [...of('anthropic'), ...of('openai'), ...of('google'), ...of('mistral')], priced, defaultModel: sonnet, effort: 'high' });
    expect(ids(routing.table.analysis!.high)).toEqual(['anthropic/claude-opus-5-5', 'openai/gpt-6.2-sol', 'google/gemini-4-carbon']);
    // Gemini thinks at high at most through the proxy.
    expect(routing.table.analysis!.high![2]!.thinking).toBe('high');
  });

  it('goes up to the strongest at Ultra, at the most each takes', () => {
    const routing = buildRouting({ available: [...of('anthropic'), ...of('openai')], priced, defaultModel: sonnet, effort: 'ultra' });
    expect(ids(routing.table.quick!.ultra)).toEqual(['anthropic/claude-fable-5-2', 'openai/gpt-6.2-astra', 'anthropic/claude-opus-5-5']);
    expect(routing.table.quick!.ultra!.map((model) => model.thinking)).toEqual(['max', 'max', 'max']);
    expect(routing.default.thinking).toBe('max');
  });

  it('leaves out unpriced models, and a class left with none', () => {
    const routing = buildRouting({
      available: [{ provider: 'anthropic', id: 'claude-opus-5-5' }, { provider: 'openai-compatible', id: 'local-model' }],
      priced: (model) => model.id !== 'claude-opus-5-5',
      defaultModel: { provider: 'openai-compatible', id: 'local-model' },
      effort: 'medium',
    });
    expect(routing.classes).toEqual([]);
    expect(routing.table).toEqual({});
    // The default is the workspace's, whatever the catalog says of it.
    expect(routing.default).toEqual({ provider: 'openai-compatible', id: 'local-model', thinking: 'medium', images: false });
  });

  it('fits in a cloud token: first choices first, the default and fast model counted', () => {
    const available = [...of('anthropic'), ...of('openai')];
    const fast = { provider: 'anthropic', id: 'claude-haiku-5-5' };
    const capped = buildRouting({ available, priced, defaultModel: sonnet, effort: 'medium', maxModels: 3, reserved: [fast] });
    const models = routingModels(capped);
    expect(models.length).toBeLessThanOrEqual(3);
    expect(ids(models)).toEqual(expect.arrayContaining(['anthropic/claude-sonnet-5-5']));
    // Every class keeps its first choice when the limit allows.
    for (const name of capped.classes) expect(capped.table[name]!.medium!.length).toBeGreaterThan(0);
    const roomy = buildRouting({ available, priced, defaultModel: sonnet, effort: 'medium', maxModels: 8, reserved: [fast] });
    expect(new Set([...ids(routingModels(roomy)), 'anthropic/claude-haiku-5-5']).size).toBeLessThanOrEqual(8);
  });

  it('names every model once, the default first', () => {
    const routing = buildRouting({ available: of('anthropic'), priced, defaultModel: sonnet, effort: 'medium' });
    expect(ids(routingModels(routing))).toEqual(['anthropic/claude-sonnet-5-5', 'anthropic/claude-haiku-5-5', 'anthropic/claude-opus-5-5']);
  });
});

describe('whether Auto has a choice', () => {
  it('needs more than one model the catalog ranks', () => {
    expect(autoChooses(of('anthropic'), priced)).toBe(true);
    expect(autoChooses([sonnet], priced)).toBe(false);
    expect(autoChooses([sonnet, { provider: 'openai-compatible', id: 'local-model' }], priced)).toBe(false);
    expect(autoChooses(of('anthropic'), () => false)).toBe(false);
  });
});
