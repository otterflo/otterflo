import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import type { Env } from '../../../config/lib/env.js';
import { FAKE_CLOUD_IMAGE_MODELS } from '../../../model-providers/lib/fake-cloud-models.js';
import type { Serving } from '../../../model-providers/lib/serving.js';
import type { ModelProvidersService } from '../../../model-providers/services/model-providers.service.js';
import type { RunModel } from '../../../runs/lib/run-types.js';
import { ImageModelsService } from '../image-models.service.js';

interface Setup {
  /** How the anchor model (the run's, else the workspace's default) is served. */
  serving: Serving;
  /** The workspace's own providers' kinds. */
  own?: string[];
  google?: { apiKey: string | null; providerId: string | null; keyUnreadable?: boolean };
  includedImages?: string[];
  cloudImages?: typeof FAKE_CLOUD_IMAGE_MODELS | null;
  verified?: boolean;
}

/** The service on stand-ins: how the workspace serves its models, its Google key, and the cloud's list. */
function service(setup: Setup) {
  const seen: { anchors: RunModel[]; minted: Array<{ models: readonly string[]; maxCostCents: number }>; revoked: string[] } = { anchors: [], minted: [], revoked: [] };
  const providers = {
    defaultModel: async () => ({ provider: 'anthropic', id: 'claude-sonnet-5-5' }),
    servingOf: async (_workspaceId: string, model: RunModel) => {
      seen.anchors.push(model);
      return { serving: setup.serving, own: setup.own ?? [] };
    },
    credentialsFor: async (_workspaceId: string, model: RunModel) => ({ provider: model.provider, id: model.id, apiKey: null, baseUrl: null, providerId: null, keyUnreadable: false, ...setup.google }),
    included: setup.serving === 'included' ? { provider: 'google', apiKey: 'included-google-key', imageModels: setup.includedImages ?? [] } : null,
    cloudFor: async () => (setup.cloudImages === undefined ? null : { list: setup.cloudImages === null ? null : { models: [], fastModel: null, images: setup.cloudImages } }),
    cloud: {
      checkStart: async () => undefined,
      forImage: async (_call: unknown, models: readonly string[], maxCostCents: number) => {
        seen.minted.push({ models, maxCostCents });
        return { apiKey: 'ofcm_minted', baseUrl: 'https://models.fake.invalid/google', tokenId: 'mtk_1' };
      },
      revokeToken: async (tokenId: string) => void seen.revoked.push(tokenId),
    },
  } as unknown as ModelProvidersService;
  const users = { exists: async () => setup.verified !== false } as never;
  return { images: new ImageModelsService(providers, users, { ALLOW_PRIVATE_MODEL_ENDPOINTS: false } as Env), seen };
}

const refusal = async (promise: Promise<unknown>) => {
  const error = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(AppError);
  return { code: (error as AppError).code, message: (error as AppError).message };
};

const RUN_MODEL = { provider: 'anthropic', id: 'claude-opus-5-5' };

describe('which image model makes an image, with whose key (contracts/model-routing.md, "Images")', () => {
  it("goes the way the run's model is served, else the workspace's default (outside a run, or on a person's own plan)", async () => {
    const { images, seen } = service({ serving: 'own', own: ['anthropic', 'google'], google: { apiKey: 'sk-google', providerId: 'p1' } });
    await images.route('w', 'u', 'medium', RUN_MODEL);
    await images.route('w', 'u', 'medium', null);
    await images.route('w', 'u', 'medium', { provider: 'anthropic', id: 'default' });
    expect(seen.anchors).toEqual([RUN_MODEL, { provider: 'anthropic', id: 'claude-sonnet-5-5' }, { provider: 'anthropic', id: 'claude-sonnet-5-5' }]);
  });

  it("calls Google with the workspace's own Google key, best model first, each at Google's price", async () => {
    const { images } = service({ serving: 'own', own: ['anthropic', 'google'], google: { apiKey: 'sk-google', providerId: 'p1' } });
    const route = await images.route('w', 'u', 'high', RUN_MODEL);
    expect(route).toMatchObject({ label: 'Google', included: false, throughCloud: false, allowPrivate: false });
    expect(route.candidates.map((candidate) => [candidate.model.id, candidate.rates])).toEqual([
      ['gemini-nano-banana-3', { input: 1.5, output: 7.5, image: 30 }],
      ['gemini-nano-banana-2.1', { input: 1.5, output: 7.5, image: 30 }],
    ]);
    expect(await route.open({ id: 'i1', models: [], worstCents: 52 })).toMatchObject({ baseUrl: 'https://generativelanguage.googleapis.com', apiKey: 'sk-google' });
    expect(await images.listed('w', RUN_MODEL)).toBe(true);
  });

  it("refuses plainly when the workspace's own providers have no Google key, or it can't be read", async () => {
    const none = service({ serving: 'own', own: ['anthropic'], google: { apiKey: null, providerId: null } });
    expect(await refusal(none.images.route('w', 'u', 'medium', RUN_MODEL))).toEqual({
      code: 'no_model',
      message: "Making images needs a Google key, and this workspace's model providers have none. An owner or admin can add one in Settings › Models.",
    });
    expect(await none.images.listed('w', RUN_MODEL)).toBe(false);
    const unreadable = service({ serving: 'own', own: ['google'], google: { apiKey: null, providerId: 'p1', keyUnreadable: true } });
    expect((await refusal(unreadable.images.route('w', 'u', 'medium', RUN_MODEL))).message).toBe("The Google key saved for this workspace can't be read. An owner or admin can add it again in Settings › Models.");
  });

  it('uses the included image models the operator names, with the included key, for verified people', async () => {
    const { images } = service({ serving: 'included', includedImages: ['gemini-nano-banana-2.1'] });
    const route = await images.route('w', 'u', 'medium', { provider: 'google', id: 'gemini-4-hydrogen' });
    expect(route).toMatchObject({ label: 'Google', included: true });
    expect(route.candidates.map((candidate) => candidate.model.id)).toEqual(['gemini-nano-banana-2.1']);
    expect(await route.open({ id: 'i1', models: [], worstCents: 30 })).toMatchObject({ apiKey: 'included-google-key' });
    const off = service({ serving: 'included', includedImages: [] });
    expect((await refusal(off.images.route('w', 'u', 'medium', null))).code).toBe('no_model');
    expect(await off.images.listed('w', null)).toBe(false);
    expect((await refusal(service({ serving: 'included', includedImages: ['gemini-nano-banana-3'], verified: false }).images.route('w', 'u', 'medium', null))).code).toBe('email_unverified');
  });

  it("goes through Otterflo Cloud's gateway at the cloud's prices, with a token minted for the call and revoked after", async () => {
    const priced = FAKE_CLOUD_IMAGE_MODELS.map((model) => ({ ...model, prices: { ...model.prices, imageOutput: 40 } }));
    const { images, seen } = service({ serving: 'cloud', cloudImages: priced });
    const route = await images.route('w', 'u', 'medium', RUN_MODEL);
    expect(route).toMatchObject({ label: 'Otterflo Cloud', throughCloud: true });
    expect(route.candidates[0]).toMatchObject({ model: { id: 'gemini-nano-banana-3' }, rates: { image: 40 }, limits: { maxOutputTokens: 65_536 } });
    const target = await route.open({ id: 'i1', models: ['gemini-nano-banana-3', 'gemini-nano-banana-2.1'], worstCents: 51.7 });
    expect(target).toMatchObject({ baseUrl: 'https://models.fake.invalid/google', apiKey: 'ofcm_minted' });
    expect(seen.minted).toEqual([{ models: ['gemini-nano-banana-3', 'gemini-nano-banana-2.1'], maxCostCents: 51.7 }]);
    await target.release();
    expect(seen.revoked).toEqual(['mtk_1']);
    expect(await images.listed('w', RUN_MODEL)).toBe(true);
    // A cloud from before image models, and one that can't be reached.
    expect((await refusal(service({ serving: 'cloud', cloudImages: [] }).images.route('w', 'u', 'medium', null))).code).toBe('no_model');
    expect((await refusal(service({ serving: 'cloud', cloudImages: null }).images.route('w', 'u', 'medium', null))).code).toBe('unavailable');
    expect((await refusal(service({ serving: 'cloud', cloudImages: priced, verified: false }).images.route('w', 'u', 'medium', null))).code).toBe('email_unverified');
  });

  it("never makes an image with the runner's development key", async () => {
    const { images } = service({ serving: 'none' });
    expect((await refusal(images.route('w', 'u', 'medium', null))).message).toBe('Making images needs a model provider. An owner or admin can add a Google key in Settings › Models.');
    expect(await images.listed('w', null)).toBe(false);
  });
});
