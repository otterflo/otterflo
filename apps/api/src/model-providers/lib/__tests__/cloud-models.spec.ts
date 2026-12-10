import { describe, expect, it } from 'vitest';
import { FAKE_CLOUD_IMAGE_MODELS, FAKE_CLOUD_MODELS, FAKE_CLOUD_TRANSCRIPTION_MODELS } from '../fake-cloud-models.js';
import { readPlanLimit } from '../../../cloud/lib/plan-limits.js';
import { CLOUD_MODEL_MESSAGES, cloudDefault, cloudFastModel, cloudHas, cloudPrices, mintedLimit, planLimitMessage, readModelList, tokenExpiry } from '../cloud-models.js';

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
    // A cloud from before image models lists none.
    expect(read.images).toEqual([]);
  });

  it('reads the transcription models apart from the run models, keeping only priced OpenAI ones (contracts/product-api.md, "Dictation")', () => {
    const read = readModelList({
      models: FAKE_CLOUD_MODELS,
      fastModel: 'claude-haiku-5-5',
      transcription: [
        ...FAKE_CLOUD_TRANSCRIPTION_MODELS,
        { id: 'no-price', provider: 'openai', name: 'No price', prices: {} },
        { id: 'elsewhere-transcribe', provider: 'google', name: 'Elsewhere', prices: { perMinute: 0.001 } },
        { id: 'negative', provider: 'openai', prices: { perMinute: -1 } },
        { id: 'unnamed-transcribe', provider: 'openai', prices: { perMinute: 0.002 } },
      ],
    });
    expect(read.transcription).toEqual([
      { id: 'gpt-transcribe', provider: 'openai', name: 'GPT Transcribe', prices: { perMinute: 0.0045 } },
      { id: 'unnamed-transcribe', provider: 'openai', name: 'unnamed-transcribe', prices: { perMinute: 0.002 } },
    ]);
    // A cloud from before transcription models lists none.
    expect(readModelList({ models: FAKE_CLOUD_MODELS, fastModel: null }).transcription).toEqual([]);
  });

  it('reads the image models apart from the run models, keeping only whole ones (contracts/model-routing.md, "Images")', () => {
    const read = readModelList({
      models: FAKE_CLOUD_MODELS,
      fastModel: 'claude-haiku-5-5',
      images: [
        ...FAKE_CLOUD_IMAGE_MODELS,
        // Not Google's, no image price, a size missing: left out.
        { id: 'x-image', provider: 'openai', name: 'X', prices: { input: 1, output: 1, imageOutput: 1 }, imageTokens: { '1K': 1, '2K': 1, '4K': 1 }, maxOutputTokens: 10 },
        { id: 'y-image', provider: 'google', name: 'Y', prices: { input: 1, output: 1 }, imageTokens: { '1K': 1, '2K': 1, '4K': 1 }, maxOutputTokens: 10 },
        { id: 'z-image', provider: 'google', name: 'Z', prices: { input: 1, output: 1, imageOutput: 1 }, imageTokens: { '1K': 1, '2K': 1 }, maxOutputTokens: 10 },
      ],
    });
    expect(read.images?.map((image) => image.id)).toEqual(['gemini-nano-banana-3', 'gemini-nano-banana-2.1']);
    expect(read.images?.[0]).toEqual({
      id: 'gemini-nano-banana-3',
      provider: 'google',
      name: 'Nano Banana 3',
      prices: { input: 1.5, output: 7.5, imageOutput: 30 },
      imageTokens: { '1K': 1120, '2K': 1680, '4K': 3780 },
      maxOutputTokens: 65_536,
    });
    // An image model is never a run's model.
    expect(read.models.some((model) => model.id.startsWith('gemini-nano-banana'))).toBe(false);
  });

  it("runs a new workspace on the cloud's default, and its quick calls on a fast model the cloud serves", () => {
    expect(cloudDefault(list)).toEqual({ provider: 'anthropic', id: 'claude-sonnet-5-5' });
    expect(cloudDefault({ models: [], fastModel: null, images: [] })).toBeNull();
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

describe("refusals of Otterflo Cloud's models: the alpha's spend guard's words (contracts/plans-and-billing.md)", () => {
  const month = '2027-01-01T00:00:00.000Z';
  const day = '2026-12-07T00:00:00.000Z';
  const words = (details: Record<string, unknown>, where: { hosted: boolean; free?: boolean } = { hosted: true }) => planLimitMessage(readPlanLimit(details), where);

  it('says what happened and when it resets at each cap, before billing', () => {
    expect(words({ scope: 'payer', resetsAt: month, mode: 'alpha' })).toBe(
      "This workspace has used this month's included AI. It resets on Jan 1, or add your own model key in Settings › Models.",
    );
    expect(words({ scope: 'person', resetsAt: month, mode: 'alpha' })).toBe(
      "You've used this month's included AI across your workspaces. It resets on Jan 1, or add your own model key in Settings › Models.",
    );
    expect(words({ scope: 'share', resetsAt: day, mode: 'alpha' })).toBe(
      "This workspace has used its share of today's included AI. It resets at midnight UTC, or add your own model key in Settings › Models.",
    );
    expect(words({ scope: 'deployment', resetsAt: day, mode: 'alpha' })).toBe(
      "Otterflo's included AI has reached today's limit for everyone. It resets at midnight UTC, or add your own model key in Settings › Models.",
    );
    expect(words({ scope: 'payer', resetsAt: month, mode: 'alpha' }, { hosted: false })).toBe(
      "This server's Otterflo account has used this month's included AI. It resets on Jan 1, or add your own model key in Settings › Models.",
    );
  });

  it('never offers credit or an upgrade until the cloud says billing is on, Free or not', () => {
    for (const details of [{ scope: 'payer', resetsAt: month }, { scope: 'payer', resetsAt: month, mode: 'alpha' }, {}]) {
      for (const where of [{ hosted: true }, { hosted: true, free: true }, { hosted: false }]) expect(words(details, where)).not.toMatch(/credit|Upgrade/);
    }
    // A cloud that sends no reset says the 1st.
    expect(words({})).toBe("This workspace has used this month's included AI. It resets on the 1st, or add your own model key in Settings › Models.");
  });

  it("keeps the paid plans' words behind billing", () => {
    const billing = { scope: 'payer', resetsAt: month, mode: 'billing' };
    expect(words(billing)).toBe(CLOUD_MODEL_MESSAGES.planLimitWorkspace);
    expect(words(billing, { hosted: true, free: true })).toBe(CLOUD_MODEL_MESSAGES.planLimitFree);
    expect(words(billing, { hosted: false })).toBe(CLOUD_MODEL_MESSAGES.planLimit);
    expect(CLOUD_MODEL_MESSAGES.planLimitWorkspace).toMatch(/Add AI credit/);
  });
});
