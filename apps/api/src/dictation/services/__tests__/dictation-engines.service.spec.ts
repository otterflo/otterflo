import { describe, expect, it } from 'vitest';
import type { Env } from '../../../config/lib/env.js';
import { FAKE_CLOUD_TRANSCRIPTION_MODELS } from '../../../model-providers/lib/fake-cloud-models.js';
import type { ModelProvidersService, SpeechCredentials } from '../../../model-providers/services/model-providers.service.js';
import type { RunModel } from '../../../runs/lib/run-types.js';
import { DictationEnginesService } from '../dictation-engines.service.js';

interface Row {
  id: string;
  provider: string;
  label: string;
  baseUrl: string | null;
  models: string[];
  apiKey: string | null;
  unreadable?: boolean;
  createdAt?: Date;
}

interface Setup {
  rows?: Row[];
  /** Otterflo Cloud's list when it serves the workspace; undefined when it doesn't. */
  cloud?: { transcription?: typeof FAKE_CLOUD_TRANSCRIPTION_MODELS } | null;
  block?: 'plan_limit' | 'cloud_unreachable' | null;
  verified?: boolean;
  pick?: string | null;
}

const SPEECH = new Set(['elevenlabs', 'assemblyai', 'deepgram']);

/** The service on stand-ins: the workspace's providers (with their keys), its pick, and the cloud's list. */
function engines(setup: Setup) {
  const rows = setup.rows ?? [];
  const models = rows.filter((row) => !SPEECH.has(row.provider));
  const saved: Array<{ query: string; params: unknown[] }> = [];
  const providers = {
    modelRows: async () => models.map((row) => ({ ...row, apiKeySealed: row.apiKey ? 'sealed' : null })),
    speechCredentials: async (): Promise<SpeechCredentials[]> =>
      rows
        .filter((row) => SPEECH.has(row.provider))
        .map((row) => ({ id: row.id, provider: row.provider as SpeechCredentials['provider'], label: row.label, baseUrl: row.baseUrl, apiKey: row.unreadable ? null : row.apiKey, keyUnreadable: !!row.unreadable, createdAt: row.createdAt ?? new Date(0) })),
    credentialsFor: async (_workspaceId: string, model: RunModel) => {
      const row = models.filter((one) => one.provider === model.provider).find((one) => one.models.includes(model.id)) ?? models.find((one) => one.provider === model.provider);
      return { provider: model.provider, id: model.id, apiKey: row && !row.unreadable ? row.apiKey : null, baseUrl: row?.baseUrl ?? null, providerId: row?.id ?? null, keyUnreadable: !!row?.unreadable };
    },
    cloudFor: async (own: unknown[]) => (own.length || setup.cloud === undefined ? null : { list: setup.cloud === null ? null : { models: [], fastModel: null, ...setup.cloud } }),
    cloud: { state: async () => ({ on: true, block: setup.block ?? null }) },
  } as unknown as ModelProvidersService;
  const settings = {
    findOne: async () => (setup.pick === undefined ? null : { dictationProviderId: setup.pick }),
    query: async (query: string, params: unknown[]) => void saved.push({ query, params }),
  } as never;
  const users = { exists: async () => setup.verified !== false } as never;
  return { service: new DictationEnginesService(providers, settings, users, { ALLOW_PRIVATE_MODEL_ENDPOINTS: true } as Env), saved };
}

const openai = (extra: Partial<Row> = {}): Row => ({ id: 'p-openai', provider: 'openai', label: 'OpenAI', baseUrl: null, models: [], apiKey: 'sk-own-0000', ...extra });
const compatible = (extra: Partial<Row> = {}): Row => ({ id: 'p-local', provider: 'openai-compatible', label: 'Local speech', baseUrl: 'http://127.0.0.1:9000/v1', models: ['llama-4', 'whisper-large-v3'], apiKey: null, ...extra });
const speech = (provider: string, id = `p-${provider}`, extra: Partial<Row> = {}): Row => ({ id, provider, label: provider, baseUrl: null, models: [], apiKey: `${provider}-key-0000`, ...extra });

describe('which engines transcribe a recording, in which order (contracts/product-api.md, "Dictation")', () => {
  it('orders what the workspace has by quality per dollar: ElevenLabs, AssemblyAI, OpenAI, Deepgram, then an OpenAI-compatible server', async () => {
    const { service } = engines({ rows: [compatible(), speech('deepgram'), openai(), speech('assemblyai'), speech('elevenlabs')] });
    const configured = await service.configured('w');
    expect(configured.map(({ id, provider, model, dollarsPerMinute }) => ({ id, provider, model: model.id, dollarsPerMinute }))).toEqual([
      { id: 'p-elevenlabs', provider: 'elevenlabs', model: 'scribe_v3', dollarsPerMinute: expect.closeTo(0.2 / 60, 12) },
      { id: 'p-assemblyai', provider: 'assemblyai', model: 'assemblyai-stt-3-7', dollarsPerMinute: 0.0035 },
      { id: 'p-openai', provider: 'openai', model: 'gpt-transcribe', dollarsPerMinute: 0.0045 },
      { id: 'p-deepgram', provider: 'deepgram', model: 'nova-3', dollarsPerMinute: 0.0043 },
      { id: 'p-local', provider: 'openai-compatible', model: 'whisper-large-v3', dollarsPerMinute: null },
    ]);
    expect((await service.candidates('w', 'u')).map((choice) => choice.id)).toEqual(['p-elevenlabs', 'p-assemblyai', 'p-openai', 'p-deepgram', 'p-local']);
  });

  it('puts the pick first, then the rest in order', async () => {
    const { service } = engines({ rows: [openai(), speech('elevenlabs'), speech('deepgram')], pick: 'p-deepgram' });
    expect((await service.candidates('w', 'u')).map((choice) => choice.id)).toEqual(['p-deepgram', 'p-elevenlabs', 'p-openai']);
    // A pick that's gone counts for nothing.
    const gone = engines({ rows: [openai()], pick: 'p-removed' });
    expect((await gone.service.candidates('w', 'u')).map((choice) => choice.id)).toEqual(['p-openai']);
  });

  it('keeps an OpenAI provider’s own address and passes over keys that can’t be read', async () => {
    const { service } = engines({ rows: [openai({ baseUrl: 'https://openai.acme.example/v1' })] });
    const [choice] = await service.candidates('w', 'u');
    const { engine } = await choice!.open({ id: 'd1', workspaceId: 'w', userId: 'u', worstCents: 4.5 });
    expect(engine).toMatchObject({ provider: 'openai', label: 'OpenAI' });
    expect((await engines({ rows: [openai({ unreadable: true }), compatible()] }).service.configured('w')).map((e) => e.id)).toEqual(['p-local']);
    expect(await engines({ rows: [speech('elevenlabs', 'p-el', { unreadable: true })] }).service.configured('w')).toEqual([]);
    expect(await engines({ rows: [compatible({ models: ['llama-4'] })] }).service.configured('w')).toEqual([]);
  });

  it('never uses Otterflo Cloud for a workspace with an engine of its own, or a model provider of its own', async () => {
    expect((await engines({ rows: [speech('deepgram')], cloud: { transcription: FAKE_CLOUD_TRANSCRIPTION_MODELS } }).service.candidates('w', 'u')).map((c) => c.id)).toEqual(['p-deepgram']);
    expect(await engines({ rows: [{ ...openai(), provider: 'anthropic' }], cloud: { transcription: FAKE_CLOUD_TRANSCRIPTION_MODELS } }).service.candidates('w', 'u')).toEqual([]);
  });

  it("uses Otterflo Cloud's dictation for a workspace with nothing of its own, at the list's price", async () => {
    const [choice] = await engines({ cloud: { transcription: FAKE_CLOUD_TRANSCRIPTION_MODELS } }).service.candidates('w', 'u');
    expect(choice).toMatchObject({ id: 'cloud', provider: 'cloud', label: 'Otterflo Cloud', cloud: true, model: { provider: 'otterflo', id: 'otterflo-dictation' }, dollarsPerMinute: 0.0045 });
  });

  it("serves nothing from Otterflo Cloud without its dictation, a list, a verified email or room in the plan", async () => {
    for (const setup of [{ cloud: { transcription: [] } }, { cloud: {} }, { cloud: null }, {}, { cloud: { transcription: FAKE_CLOUD_TRANSCRIPTION_MODELS }, verified: false }, { cloud: { transcription: FAKE_CLOUD_TRANSCRIPTION_MODELS }, block: 'plan_limit' as const }]) {
      expect(await engines(setup).service.candidates('w', 'u')).toEqual([]);
    }
  });

  it('turns Otterflo Cloud’s dictation off for ten minutes after the gateway says it can’t serve', async () => {
    const { service } = engines({ cloud: { transcription: FAKE_CLOUD_TRANSCRIPTION_MODELS } });
    service.markCloudUnavailable(Date.now());
    expect(await service.candidates('w', 'u')).toEqual([]);
    service.markCloudUnavailable(Date.now() - 10 * 60_000 - 1);
    expect((await service.candidates('w', 'u'))[0]).toMatchObject({ cloud: true });
  });

  it('saves a pick only of an engine the workspace has, or none', async () => {
    const { service, saved } = engines({ rows: [openai(), speech('elevenlabs')] });
    await service.setPick('w', 'p-openai');
    await service.setPick('w', null);
    expect(saved.map((one) => one.params)).toEqual([['w', 'p-openai'], ['w', null]]);
    await expect(service.setPick('w', 'p-other')).rejects.toMatchObject({ code: 'invalid' });
  });
});
