import { describe, expect, it } from 'vitest';
import type { CloudModelList } from '../cloud-models.js';
import type { IncludedModels } from '../included-models.js';
import { servedAlike, servingOf } from '../serving.js';

const included: IncludedModels = {
  provider: 'openai-compatible',
  apiKey: 'included-key-not-real',
  baseUrl: 'http://included.example/v1',
  models: ['scripted-model', 'scripted-big'],
  fastModel: null,
  prices: [],
  monthlyCents: 500,
  dailyCents: 10_000,
};
const cloudList: CloudModelList = {
  models: [
    { id: 'claude-sonnet-5-5', provider: 'anthropic', name: 'Claude Sonnet 5.5', fast: false, default: true, prices: { input: 2, output: 10, cachedInput: 0.1, cacheWrite: null, longContext: null } },
    { id: 'gpt-6.2-sol', provider: 'openai', name: 'GPT-6.2 Sol', fast: false, default: false, prices: { input: 2, output: 10, cachedInput: 0.1, cacheWrite: null, longContext: null } },
  ],
  fastModel: null,
};
const sonnet = { provider: 'anthropic', id: 'claude-sonnet-5-5' };
const sol = { provider: 'openai', id: 'gpt-6.2-sol' };
const scripted = { provider: 'openai-compatible', id: 'scripted-model' };
const big = { provider: 'openai-compatible', id: 'scripted-big' };

describe('how a workspace serves a model', () => {
  it('goes by its own providers first, then the included models, then Otterflo Cloud', () => {
    expect(servingOf(sonnet, { own: ['anthropic'], included, cloud: null })).toBe('own');
    // A workspace with a provider of its own never runs the included models.
    expect(servingOf(scripted, { own: ['anthropic'], included, cloud: null })).toBe('none');
    expect(servingOf(scripted, { own: [], included, cloud: null })).toBe('included');
    expect(servingOf(sonnet, { own: [], included: null, cloud: { list: cloudList } })).toBe('cloud');
    expect(servingOf({ provider: 'openai', id: 'gpt-6-luna' }, { own: [], included: null, cloud: { list: cloudList } })).toBe('none');
    // An unread cloud list serves the gateway's providers (a start then refuses at the cloud).
    expect(servingOf(sol, { own: [], included: null, cloud: { list: null } })).toBe('cloud');
    expect(servingOf(sonnet, { own: [], included: null, cloud: null })).toBe('none');
  });

  it("keeps a table to the default's way: no included model beside a default that isn't one", () => {
    const facts = { own: [], included, cloud: null };
    // The default the settings name isn't included (the development key serves it): the included models stay out.
    expect(servedAlike(sonnet, [sonnet, scripted, big], facts)).toEqual([sonnet]);
    // An included default routes among the included models only.
    expect(servedAlike(scripted, [sonnet, scripted, big], facts)).toEqual([scripted, big]);
    // The workspace's own providers, all of them.
    expect(servedAlike(sonnet, [sonnet, sol, scripted], { own: ['anthropic', 'openai'], included, cloud: null })).toEqual([sonnet, sol]);
  });
});
