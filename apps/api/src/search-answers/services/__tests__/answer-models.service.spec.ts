import { describe, expect, it } from 'vitest';
import type { AgentSettingsService } from '../../../agent-settings/services/agent-settings.service.js';
import { AppError } from '../../../common/lib/errors.js';
import type { Env } from '../../../config/lib/env.js';
import type { ModelProvidersService } from '../../../model-providers/services/model-providers.service.js';
import type { RunModel } from '../../../runs/lib/run-types.js';
import type { ModelPricesService } from '../../../spend/services/model-prices.service.js';
import { AnswerModelsService } from '../answer-models.service.js';

interface Setup {
  fast: RunModel;
  included?: boolean;
  cloud?: boolean;
  credentials?: { apiKey: string | null; baseUrl: string | null; providerId: string | null; keyUnreadable?: boolean };
  verified?: boolean;
  /** The workspace's own prices for the model's provider. */
  own?: Array<{ model: string; input: number; output: number; cachedInput: number | null }>;
}

/** The service on stand-ins: the workspace's fast model, who serves it, and whether the person is verified. */
function service(setup: Setup): AnswerModelsService {
  const settings = {
    resolved: async () => ({ defaultModel: { provider: setup.fast.provider, id: 'default-model' } }),
    fastModel: async () => setup.fast,
  } as unknown as AgentSettingsService;
  const providers = {
    servesCloud: async () => setup.cloud === true,
    servesIncluded: async () => setup.included === true,
    included: setup.included ? { prices: [{ model: setup.fast.id, input: 1, output: 2, cachedInput: null }] } : null,
    credentialsFor: async (_workspaceId: string, model: RunModel) => ({ provider: model.provider, id: model.id, keyUnreadable: false, ...setup.credentials }),
    cloud: { checkStart: async () => undefined },
    cloudPricesFor: async () => [{ model: setup.fast.id, input: 5, output: 25, cachedInput: null }],
  } as unknown as ModelProvidersService;
  const prices = { forProvider: async () => setup.own ?? [] } as unknown as ModelPricesService;
  const users = { exists: async () => setup.verified !== false } as never;
  return new AnswerModelsService(settings, providers, prices, users, { ALLOW_PRIVATE_MODEL_ENDPOINTS: false } as Env);
}

const refusal = async (promise: Promise<unknown>) => {
  const error = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(AppError);
  return { code: (error as AppError).code, message: (error as AppError).message };
};

describe('which model answers in Search, with whose key', () => {
  it('calls the workspace’s own provider at its address, with its key', async () => {
    const anthropic = await service({ fast: { provider: 'anthropic', id: 'claude-haiku-5-5' }, credentials: { apiKey: 'sk-ws', baseUrl: null, providerId: 'p1' } }).resolve('w', 'u');
    expect(anthropic).toMatchObject({
      api: 'anthropic',
      label: 'Anthropic',
      cloud: false,
      included: false,
      allowPrivate: false,
      target: { api: 'anthropic', provider: 'anthropic', model: 'claude-haiku-5-5', baseUrl: 'https://api.anthropic.com', apiKey: 'sk-ws' },
    });
    const google = await service({ fast: { provider: 'google', id: 'gemini-3.8-flash' }, credentials: { apiKey: 'g', baseUrl: null, providerId: 'p2' } }).resolve('w', 'u');
    expect(google.target).toMatchObject({ api: 'chat', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' });
    const local = await service({ fast: { provider: 'openai-compatible', id: 'llama' }, credentials: { apiKey: null, baseUrl: 'http://localhost:11434/v1', providerId: 'p3' } }).resolve('w', 'u');
    expect(local.target).toMatchObject({ api: 'chat', baseUrl: 'http://localhost:11434/v1', apiKey: null });
  });

  it('uses the included models with the deployment’s key, for verified people, at the operator’s price', async () => {
    const included = await service({ fast: { provider: 'openai-compatible', id: 'scripted' }, included: true, credentials: { apiKey: null, baseUrl: 'http://app:9999/v1', providerId: null } }).resolve('w', 'u');
    expect(included).toMatchObject({ included: true, target: { baseUrl: 'http://app:9999/v1' }, prices: { custom: [{ model: 'scripted', input: 1, output: 2 }] } });
    expect(await refusal(service({ fast: { provider: 'openai-compatible', id: 'scripted' }, included: true, verified: false }).resolve('w', 'u'))).toMatchObject({ code: 'email_unverified' });
  });

  it('prices an answer on the included models at the operator’s price, never a workspace’s own $0 for the same model', async () => {
    const own = [{ model: 'scripted', input: 0, output: 0, cachedInput: null }];
    const included = await service({ fast: { provider: 'openai-compatible', id: 'scripted' }, included: true, own, credentials: { apiKey: null, baseUrl: 'http://app:9999/v1', providerId: null } }).resolve('w', 'u');
    expect(included.prices).toEqual({ custom: [{ model: 'scripted', input: 1, output: 2, cachedInput: null }] });
    // On the workspace's own provider, its own price counts.
    const mine = await service({ fast: { provider: 'openai-compatible', id: 'scripted' }, own, credentials: { apiKey: null, baseUrl: 'http://localhost:11434/v1', providerId: 'p3' } }).resolve('w', 'u');
    expect(mine.prices).toEqual({ custom: own });
  });

  it('waits for a token from Otterflo Cloud on its models, at the cloud’s prices', async () => {
    const cloud = await service({ fast: { provider: 'anthropic', id: 'claude-haiku-5-5' }, cloud: true }).resolve('w', 'u');
    expect(cloud).toMatchObject({ cloud: true, target: null, label: 'Otterflo Cloud', prices: { cloud: [{ model: 'claude-haiku-5-5', input: 5 }] } });
    expect(await refusal(service({ fast: { provider: 'anthropic', id: 'claude-haiku-5-5' }, cloud: true, verified: false }).resolve('w', 'u'))).toMatchObject({ code: 'email_unverified' });
  });

  it('refuses with no_model: nothing serves it, no key, or a key that can’t be read', async () => {
    const none = await refusal(service({ fast: { provider: 'anthropic', id: 'claude-haiku-5-5' }, credentials: { apiKey: null, baseUrl: null, providerId: null } }).resolve('w', 'u'));
    expect(none).toEqual({ code: 'no_model', message: 'Answers need a model. An owner or admin can add one in Settings.' });
    const unreadable = await refusal(
      service({ fast: { provider: 'mistral', id: 'mistral-small-2603' }, credentials: { apiKey: null, baseUrl: null, providerId: 'p1', keyUnreadable: true } }).resolve('w', 'u'),
    );
    expect(unreadable.message).toBe("The Mistral key saved for this workspace can't be read. An owner or admin can add it again in Settings.");
    const keyless = await refusal(service({ fast: { provider: 'openai', id: 'gpt-6-luna' }, credentials: { apiKey: null, baseUrl: null, providerId: 'p1' } }).resolve('w', 'u'));
    expect(keyless.message).toBe('There is no OpenAI key for this workspace. An owner or admin can add one in Settings.');
  });
});
