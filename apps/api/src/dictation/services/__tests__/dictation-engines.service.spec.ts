import { describe, expect, it } from 'vitest';
import type { Env } from '../../../config/lib/env.js';
import { FAKE_CLOUD_TRANSCRIPTION_MODELS } from '../../../model-providers/lib/fake-cloud-models.js';
import type { ModelProvidersService } from '../../../model-providers/services/model-providers.service.js';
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
}

interface Setup {
  rows?: Row[];
  /** Otterflo Cloud's list when it serves the workspace; undefined when it doesn't. */
  cloud?: { transcription?: typeof FAKE_CLOUD_TRANSCRIPTION_MODELS } | null;
  block?: 'plan_limit' | 'cloud_unreachable' | null;
  verified?: boolean;
}

/** The service on stand-ins: the workspace's providers (with their keys), and the cloud's list. */
function engines(setup: Setup) {
  const rows = setup.rows ?? [];
  const providers = {
    credentialsFor: async (_workspaceId: string, model: RunModel) => {
      const row = rows.filter((one) => one.provider === model.provider).find((one) => one.models.includes(model.id)) ?? rows.find((one) => one.provider === model.provider);
      return {
        provider: model.provider,
        id: model.id,
        apiKey: row && !row.unreadable ? row.apiKey : null,
        baseUrl: row?.baseUrl ?? null,
        providerId: row?.id ?? null,
        keyUnreadable: !!row?.unreadable,
      };
    },
    cloudFor: async (own: unknown[]) => (own.length || setup.cloud === undefined ? null : { list: setup.cloud === null ? null : { models: [], fastModel: null, ...setup.cloud } }),
    cloud: { state: async () => ({ on: true, block: setup.block ?? null }) },
  } as unknown as ModelProvidersService;
  const repo = { find: async () => rows.map((row) => ({ ...row, apiKeySealed: row.apiKey ? 'sealed' : null })) } as never;
  const users = { exists: async () => setup.verified !== false } as never;
  return new DictationEnginesService(providers, repo, users, { ALLOW_PRIVATE_MODEL_ENDPOINTS: true } as Env);
}

const openai = (extra: Partial<Row> = {}): Row => ({ id: 'p-openai', provider: 'openai', label: 'OpenAI', baseUrl: null, models: [], apiKey: 'sk-own-0000', ...extra });
const compatible = (extra: Partial<Row> = {}): Row => ({ id: 'p-local', provider: 'openai-compatible', label: 'Local speech', baseUrl: 'http://127.0.0.1:9000/v1', models: ['llama-4', 'whisper-large-v3'], apiKey: null, ...extra });

describe('which engine transcribes a recording (contracts/product-api.md, "Dictation")', () => {
  it("uses the workspace's own OpenAI key first, on gpt-transcribe at OpenAI's price", async () => {
    const engine = await engines({ rows: [compatible(), openai()] }).engineFor('w', 'u');
    expect(engine).toEqual({ kind: 'own', label: 'OpenAI', model: { provider: 'openai', id: 'gpt-transcribe' }, baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-own-0000', rate: 0.0045 });
  });

  it("keeps an OpenAI provider's own address", async () => {
    const engine = await engines({ rows: [openai({ baseUrl: 'https://openai.acme.example/v1' })] }).engineFor('w', 'u');
    expect(engine).toMatchObject({ baseUrl: 'https://openai.acme.example/v1' });
  });

  it('then an OpenAI-compatible provider that lists a transcription model, unpriced', async () => {
    const engine = await engines({ rows: [compatible()] }).engineFor('w', 'u');
    expect(engine).toEqual({ kind: 'own', label: 'Local speech', model: { provider: 'openai-compatible', id: 'whisper-large-v3' }, baseUrl: 'http://127.0.0.1:9000/v1', apiKey: null, rate: null });
  });

  it('passes over an OpenAI key that can’t be read, and a compatible provider without a transcription model', async () => {
    expect(await engines({ rows: [openai({ unreadable: true }), compatible()] }).engineFor('w', 'u')).toMatchObject({ label: 'Local speech' });
    expect(await engines({ rows: [compatible({ models: ['llama-4'] })] }).engineFor('w', 'u')).toBeNull();
    expect(await engines({ rows: [compatible({ apiKey: 'sk-local', unreadable: true })] }).engineFor('w', 'u')).toBeNull();
  });

  it('never uses Otterflo Cloud for a workspace with a provider of its own', async () => {
    expect(await engines({ rows: [{ ...openai(), provider: 'anthropic' }], cloud: { transcription: FAKE_CLOUD_TRANSCRIPTION_MODELS } }).engineFor('w', 'u')).toBeNull();
  });

  it("uses Otterflo Cloud's transcription model for a workspace with none, at the price table's rate, as the gateway counts it", async () => {
    const engine = await engines({ cloud: { transcription: FAKE_CLOUD_TRANSCRIPTION_MODELS } }).engineFor('w', 'u');
    expect(engine).toEqual({ kind: 'cloud', label: 'Otterflo Cloud', model: { provider: 'openai', id: 'gpt-transcribe' }, rate: 0.0045 });
    // The table's rate over the list's; the list's for a model the table lacks.
    const dearer = await engines({ cloud: { transcription: [{ id: 'gpt-transcribe', provider: 'openai', name: 'GPT Transcribe', prices: { perMinute: 0.009 } }] } }).engineFor('w', 'u');
    expect(dearer).toMatchObject({ rate: 0.0045 });
    const other = await engines({ cloud: { transcription: [{ id: 'other-transcribe', provider: 'openai', name: 'Other', prices: { perMinute: 0.002 } }] } }).engineFor('w', 'u');
    expect(other).toMatchObject({ model: { id: 'other-transcribe' }, rate: 0.002 });
  });

  it("serves nothing from Otterflo Cloud without a transcription model, a list, a verified email or room in the plan", async () => {
    expect(await engines({ cloud: { transcription: [] } }).engineFor('w', 'u')).toBeNull();
    expect(await engines({ cloud: {} }).engineFor('w', 'u')).toBeNull();
    expect(await engines({ cloud: null }).engineFor('w', 'u')).toBeNull();
    expect(await engines({}).engineFor('w', 'u')).toBeNull();
    expect(await engines({ cloud: { transcription: FAKE_CLOUD_TRANSCRIPTION_MODELS }, verified: false }).engineFor('w', 'u')).toBeNull();
    expect(await engines({ cloud: { transcription: FAKE_CLOUD_TRANSCRIPTION_MODELS }, block: 'plan_limit' }).engineFor('w', 'u')).toBeNull();
  });

  it('turns Otterflo Cloud’s dictation off for ten minutes after the gateway says it isn’t set up', async () => {
    const service = engines({ cloud: { transcription: FAKE_CLOUD_TRANSCRIPTION_MODELS } });
    service.markCloudUnavailable(Date.now());
    expect(await service.engineFor('w', 'u')).toBeNull();
    service.markCloudUnavailable(Date.now() - 10 * 60_000 - 1);
    expect(await service.engineFor('w', 'u')).toMatchObject({ kind: 'cloud' });
  });
});
