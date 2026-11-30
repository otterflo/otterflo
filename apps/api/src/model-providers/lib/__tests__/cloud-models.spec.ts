import { describe, expect, it } from 'vitest';
import { FAKE_CLOUD_MODELS } from '../fake-cloud-models.js';
import { cloudDefault, cloudFastModel, cloudHas, cloudPrices, mintedLimit, readModelList, tokenExpiry } from '../cloud-models.js';

const list = readModelList({ models: FAKE_CLOUD_MODELS, fastModel: 'claude-haiku-5-5' });

describe("Otterflo Cloud's models (contracts/cloud-services.md, \"How a run uses it\")", () => {
  it("reads the cloud's list, keeping only well-formed models of the gateway's providers", () => {
    const read = readModelList({
      models: [
        ...FAKE_CLOUD_MODELS.slice(0, 1),
        { id: 'gemini-4-carbon', provider: 'google', name: 'Gemini', fast: false, default: false, prices: { input: 1, output: 2 } },
        { id: 'no-prices', provider: 'openai', name: 'No prices' },
        // A long-context tier the gateway counts: base rates are what the server shows.
        { id: 'gpt-6.2-sol', provider: 'openai', name: 'GPT-6.2 Sol', prices: { input: 2, output: 10, cachedInput: 0.1, longContext: { over: 272000 } } },
      ],
      fastModel: 7,
    });
    expect(read.models.map((m) => m.id)).toEqual(['claude-sonnet-5-5', 'gpt-6.2-sol']);
    expect(read.models[1]).toMatchObject({ fast: false, default: false, prices: { input: 2, output: 10, cachedInput: 0.1, cacheWrite: null } });
    expect(read.fastModel).toBeNull();
  });

  it("runs a new workspace on the cloud's default, and its quick calls on a fast model the cloud serves", () => {
    expect(cloudDefault(list)).toEqual({ provider: 'anthropic', id: 'claude-sonnet-5-5' });
    expect(cloudDefault({ models: [], fastModel: null })).toBeNull();
    const sonnet = { provider: 'anthropic', id: 'claude-sonnet-5-5' };
    expect(cloudFastModel(list, sonnet, null)).toEqual({ provider: 'anthropic', id: 'claude-haiku-5-5' });
    // The agent settings' fast model wins when it is on the run's provider and the cloud serves it.
    expect(cloudFastModel(list, sonnet, { provider: 'anthropic', id: 'claude-opus-5-5' })).toEqual({ provider: 'anthropic', id: 'claude-opus-5-5' });
    expect(cloudFastModel(list, sonnet, { provider: 'anthropic', id: 'claude-fable-5-2' })).toEqual({ provider: 'anthropic', id: 'claude-haiku-5-5' });
    expect(cloudFastModel(list, { provider: 'openai', id: 'gpt-6.2-sol' }, { provider: 'anthropic', id: 'claude-haiku-5-5' })).toEqual({ provider: 'openai', id: 'gpt-6-luna' });
    // No fast model served: the run's own.
    const lone = readModelList({ models: FAKE_CLOUD_MODELS.slice(0, 1) });
    expect(cloudFastModel(lone, sonnet, null)).toEqual(sonnet);
    expect(cloudHas(list, { provider: 'openai', id: 'claude-sonnet-5-5' })).toBe(false);
  });

  it("prices cloud runs at the cloud's rates, and gives their tokens the run's day plus its minutes", () => {
    expect(cloudPrices(list, 'openai')).toEqual([
      { model: 'gpt-6.2-sol', input: 2, output: 10, cachedInput: 0.1 },
      { model: 'gpt-6-luna', input: 0.1, output: 0.5, cachedInput: 0.01 },
    ]);
    expect(cloudPrices(list)).toHaveLength(5);
    expect(tokenExpiry(30, 0).getTime()).toBe((24 * 60 + 30) * 60_000);
  });

  it("reads the token's real limit from the mint: the cloud's when it clamped it, else the run's", () => {
    expect(mintedLimit({ maxCostCents: 50 }, 500)).toBe(50);
    expect(mintedLimit({}, 500)).toBe(500);
    expect(mintedLimit({ maxCostCents: 900 }, 500)).toBe(500);
    expect(mintedLimit({ maxCostCents: 0 }, 500)).toBe(500);
    expect(mintedLimit({ maxCostCents: '50' }, 500)).toBe(500);
  });
});
