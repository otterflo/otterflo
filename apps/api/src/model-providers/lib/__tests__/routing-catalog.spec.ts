import { describe, expect, it } from 'vitest';
import { EFFORTS } from '../../../runs/lib/effort.js';
import { PRICED_MODELS } from '../../../spend/lib/prices.js';
import { PROVIDER_MODELS } from '../model-catalog.js';
import { AUTO_MODEL, ROUTE_CLASSES, ROUTING_CATALOG, THINKING_SUPPORT, autoOnlyMessage, isAutoModel, thinkingFor } from '../routing-catalog.js';

describe("Auto's catalog", () => {
  it('ranks only models the runner prices, for every class and effort', () => {
    for (const name of ROUTE_CLASSES) {
      for (const effort of EFFORTS) {
        const list = ROUTING_CATALOG[name][effort];
        expect(list.length, `${name}/${effort}`).toBeGreaterThanOrEqual(3);
        expect(new Set(list).size, `${name}/${effort} has no repeats`).toBe(list.length);
        for (const key of list) expect(PRICED_MODELS.has(key), `${name}/${effort}: ${key}`).toBe(true);
      }
    }
  });

  it('knows the thinking levels of every catalog model, and of every model a provider offers', () => {
    const ranked = new Set(Object.values(ROUTING_CATALOG).flatMap((efforts) => Object.values(efforts).flat()));
    for (const key of ranked) expect(THINKING_SUPPORT[key], key).toBeDefined();
    for (const provider of ['anthropic', 'openai', 'google', 'mistral'] as const) {
      for (const id of PROVIDER_MODELS[provider]) expect(THINKING_SUPPORT[`${provider}/${id}`], `${provider}/${id}`).toBeDefined();
    }
  });

  it('gives every provider a model at each class and effort, so a workspace with one provider still routes', () => {
    for (const provider of ['anthropic', 'openai', 'google']) {
      for (const name of ROUTE_CLASSES) {
        for (const effort of EFFORTS) {
          expect(ROUTING_CATALOG[name][effort].some((key) => key.startsWith(`${provider}/`)), `${provider} in ${name}/${effort}`).toBe(true);
        }
      }
    }
  });

  it('puts the strongest models at Ultra', () => {
    for (const name of ROUTE_CLASSES) expect(ROUTING_CATALOG[name].ultra[0]).toBe('anthropic/claude-fable-5-2');
  });
});

describe('thinking levels', () => {
  const opus = { provider: 'anthropic', id: 'claude-opus-5-5' };
  const carbon = { provider: 'google', id: 'gemini-4-carbon' };
  const small = { provider: 'mistral', id: 'mistral-small-2603' };

  it('follows the effort, Ultra at the most a model takes', () => {
    expect(EFFORTS.map((effort) => thinkingFor(opus, effort))).toEqual(['low', 'medium', 'high', 'xhigh', 'max', 'max']);
  });

  it('thinks a step less for quick work, until Ultra', () => {
    expect(EFFORTS.map((effort) => thinkingFor(opus, effort, 'quick'))).toEqual(['low', 'low', 'medium', 'high', 'xhigh', 'max']);
  });

  it('clamps to what the model takes: down when it can, else up', () => {
    expect(EFFORTS.map((effort) => thinkingFor(carbon, effort))).toEqual(['low', 'medium', 'high', 'high', 'high', 'high']);
    expect(EFFORTS.map((effort) => thinkingFor(small, effort))).toEqual(['high', 'high', 'high', 'high', 'high', 'high']);
  });

  it('passes the level through for a model it knows nothing about', () => {
    expect(thinkingFor({ provider: 'openai-compatible', id: 'local-model' }, 'xhigh')).toBe('xhigh');
  });
});

describe('the Auto model ref', () => {
  it('is auto/auto', () => {
    expect(isAutoModel(AUTO_MODEL)).toBe(true);
    expect(isAutoModel({ provider: 'auto', id: 'auto' })).toBe(true);
    expect(isAutoModel({ provider: 'anthropic', id: 'auto' })).toBe(false);
    expect(isAutoModel(null)).toBe(false);
    expect(autoOnlyMessage('Claude Code')).toBe("Auto picks the model for Otterflo's built-in agent only, so Claude Code can't run on it. Pick a model.");
  });
});
