import { describe, expect, it } from 'vitest';
import type { Env } from '../../../config/lib/env.js';
import type { ModelProvidersService } from '../../../model-providers/services/model-providers.service.js';
import type { CustomPrice } from '../../../spend/lib/prices.js';
import type { ModelPricesService } from '../../../spend/services/model-prices.service.js';
import type { Run } from '../../entities/run.entity.js';
import type { RunModel } from '../../lib/run-types.js';
import { RunRoutingService } from '../run-routing.service.js';

const OPERATOR: CustomPrice[] = [{ model: 'scripted-model', input: 1, output: 2, cachedInput: null }];
const ZERO: CustomPrice[] = [{ model: 'scripted-model', input: 0, output: 0, cachedInput: null }];

/** The service on stand-ins: whether the included models serve the workspace, and its own OpenAI-compatible prices. */
function service(setup: { included: boolean; own: CustomPrice[] }): RunRoutingService {
  const providers = {
    included: { prices: OPERATOR },
    servesIncluded: async () => setup.included,
    credentialsFor: async (_workspaceId: string, model: RunModel) => ({ id: 'p', provider: model.provider, apiKey: 'k', baseUrl: 'http://llm:8000/v1', providerId: setup.included ? null : 'p1', keyUnreadable: false }),
  } as unknown as ModelProvidersService;
  const prices = { forProvider: async (_workspaceId: string, provider: string) => (provider === 'openai-compatible' ? setup.own : []) } as unknown as ModelPricesService;
  return new RunRoutingService(providers, prices, {} as Env);
}

const run = {
  workspaceId: 'w',
  routing: { classes: [], table: {}, default: { provider: 'openai-compatible', id: 'scripted-model', thinking: null, images: false } },
} as unknown as Run;

describe("an Auto run's prices", () => {
  it('carries the operator’s price on the included models, never a workspace’s own $0 for the same model', async () => {
    const included = await service({ included: true, own: ZERO }).contextFor(run, { remote: false, cloud: null });
    expect(included!.credentials[0]!.prices).toEqual(OPERATOR);
    // On the workspace's own provider, its own price counts.
    const own = await service({ included: false, own: ZERO }).contextFor(run, { remote: false, cloud: null });
    expect(own!.credentials[0]!.prices).toEqual(ZERO);
  });

  it('prices only OpenAI-compatible models with a workspace’s own prices, not a model of the same id elsewhere', async () => {
    const own: CustomPrice[] = [{ model: 'shared-id', input: 1, output: 1, cachedInput: null }];
    const priced = await service({ included: false, own })['pricing']('w');
    expect(priced({ provider: 'openai-compatible', id: 'shared-id' })).toBe(true);
    expect(priced({ provider: 'anthropic', id: 'shared-id' })).toBe(false);
    expect(priced({ provider: 'anthropic', id: 'claude-sonnet-5-5' })).toBe(true);
  });
});
