import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { AgentSettings } from '../../agent-settings/entities/agent-settings.entity.js';
import { invalid } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { ModelProvidersService } from '../../model-providers/services/model-providers.service.js';
import type { RunModel } from '../../runs/lib/run-types.js';
import { User } from '../../users/entities/user.entity.js';
import { assemblyAiEngine } from '../lib/engines/assemblyai.js';
import { deepgramEngine } from '../lib/engines/deepgram.js';
import { elevenLabsEngine } from '../lib/engines/elevenlabs.js';
import type { TranscriptionEngine } from '../lib/engines/engine.js';
import { openAiCompatibleEngine } from '../lib/engines/openai-compatible.js';
import { isTranscriptionModelId, TRANSCRIPTION_MODEL, transcriptionRate } from '../lib/transcription.js';

/** OpenAI's API, where a workspace's OpenAI key is used when its provider names no address of its own. */
export const OPENAI_API_URL = 'https://api.openai.com/v1';

/** How long Otterflo Cloud's dictation stays off on this server after the gateway said it can't serve. */
const CLOUD_OFF_MS = 10 * 60_000;

/**
 * The order a workspace's engines transcribe in when it picks none (contracts/product-api.md,
 * "Dictation"): quality per dollar, by the independent word error rates and the providers' own
 * prices (Artificial Analysis, speech to text, read 2026-12-10). ElevenLabs' Scribe v3 is the most
 * accurate there and costs least ($0.20 an hour); AssemblyAI-STT-3.7 next ($0.21); OpenAI's
 * gpt-transcribe ($0.27); Deepgram's Nova-3 the fastest but the least accurate of them ($0.258);
 * an OpenAI-compatible server last, since nothing says what it is or what it costs.
 */
export const ENGINE_ORDER = ['elevenlabs', 'assemblyai', 'openai', 'deepgram', 'openai-compatible'] as const;

/** One engine the workspace has, as Settings shows it: never its key. */
export interface ConfiguredEngine {
  /** The model or speech provider's id; the pick names it. */
  id: string;
  provider: (typeof ENGINE_ORDER)[number];
  label: string;
  model: RunModel;
  /** US dollars a minute of audio, at the dearest of its models; null when it has no price. */
  dollarsPerMinute: number | null;
}

/** An engine a recording may go to, in order; `open` readies it for one call (Otterflo Cloud mints a token). */
export interface EngineChoice extends Omit<ConfiguredEngine, 'provider'> {
  provider: ConfiguredEngine['provider'] | 'cloud';
  cloud: boolean;
  open(call: { id: string; workspaceId: string; userId: string; worstCents: number }): Promise<{ engine: TranscriptionEngine; release: () => Promise<void> }>;
}

const ready = (engine: TranscriptionEngine) => async () => ({ engine, release: async () => undefined });

/**
 * What transcribes a workspace's recordings (contracts/product-api.md, "Dictation"), in order:
 * the engine it picked; then every engine it has (its OpenAI key, its speech providers'
 * keys, an OpenAI-compatible provider that lists a transcription model), in `ENGINE_ORDER`; else,
 * for a workspace on Otterflo Cloud's models, the cloud's dictation; else none, and the web app uses
 * the browser's own speech recognition. Keys stay in the API.
 */
@Injectable()
export class DictationEnginesService {
  readonly allowPrivate: boolean;
  /** Until when Otterflo Cloud's dictation is off here, after the gateway answered `provider_unavailable`. */
  private cloudOffUntil = 0;

  constructor(
    private readonly providers: ModelProvidersService,
    @InjectRepository(AgentSettings) private readonly settings: Repository<AgentSettings>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectEnv() env: Env,
  ) {
    this.allowPrivate = env.ALLOW_PRIVATE_MODEL_ENDPOINTS;
  }

  /** The engines the workspace has, in `ENGINE_ORDER` (then oldest first), each with its engine. */
  async configured(workspaceId: string): Promise<Array<ConfiguredEngine & { engine: TranscriptionEngine }>> {
    const found: Array<ConfiguredEngine & { engine: TranscriptionEngine }> = [];
    const rows = await this.providers.modelRows(workspaceId);
    if (rows.some((row) => row.provider === 'openai')) {
      const model = { provider: 'openai', id: TRANSCRIPTION_MODEL };
      const credentials = await this.providers.credentialsFor(workspaceId, model);
      if (credentials.apiKey && credentials.providerId) {
        const rate = transcriptionRate(model);
        const engine = openAiCompatibleEngine({ provider: 'openai', label: 'OpenAI', model, baseUrl: credentials.baseUrl ?? OPENAI_API_URL, apiKey: credentials.apiKey, rate });
        found.push({ id: credentials.providerId, provider: 'openai', label: 'OpenAI', model, dollarsPerMinute: rate, engine });
      }
    }
    for (const row of rows) {
      const id = row.provider === 'openai-compatible' && row.baseUrl ? row.models.find(isTranscriptionModelId) : undefined;
      if (!id) continue;
      const model = { provider: 'openai-compatible', id };
      const credentials = await this.providers.credentialsFor(workspaceId, model);
      if (credentials.keyUnreadable || !credentials.baseUrl || credentials.providerId !== row.id) continue;
      const engine = openAiCompatibleEngine({ provider: 'openai-compatible', label: row.label, model, baseUrl: credentials.baseUrl, apiKey: credentials.apiKey, rate: null });
      found.push({ id: row.id, provider: 'openai-compatible', label: row.label, model, dollarsPerMinute: null, engine });
    }
    for (const speech of await this.providers.speechCredentials(workspaceId)) {
      if (!speech.apiKey) continue;
      const options = { apiKey: speech.apiKey, baseUrl: speech.baseUrl, label: speech.label };
      const engine = speech.provider === 'elevenlabs' ? elevenLabsEngine(options) : speech.provider === 'assemblyai' ? assemblyAiEngine(options) : deepgramEngine(options);
      found.push({ id: speech.id, provider: speech.provider, label: speech.label, model: engine.model, dollarsPerMinute: engine.rate, engine });
    }
    const rank = (provider: ConfiguredEngine['provider']) => ENGINE_ORDER.indexOf(provider);
    // A stable sort: within a kind, the order they were found in (oldest first).
    return found.map((engine, index) => ({ engine, index })).sort((a, b) => rank(a.engine.provider) - rank(b.engine.provider) || a.index - b.index).map(({ engine }) => engine);
  }

  /** The engine the workspace picked, or null: the first configured. */
  async pick(workspaceId: string): Promise<string | null> {
    return (await this.settings.findOne({ where: { workspaceId }, select: { workspaceId: true, dictationProviderId: true } }))?.dictationProviderId ?? null;
  }

  /** Picks the engine that transcribes first: one the workspace has, or null for the first configured. */
  async setPick(workspaceId: string, providerId: string | null): Promise<void> {
    if (providerId !== null && !(await this.configured(workspaceId)).some((engine) => engine.id === providerId)) {
      throw invalid('Pick one of the engines this workspace has, or none for the first one.');
    }
    await this.settings.query(
      `INSERT INTO "agent_settings" ("workspace_id", "dictation_provider_id") VALUES ($1, $2)
       ON CONFLICT ("workspace_id") DO UPDATE SET "dictation_provider_id" = EXCLUDED."dictation_provider_id", "updated_at" = now()`,
      [workspaceId, providerId],
    );
  }

  /**
   * The engines a person's recording may go to now, in order: the workspace's pick, then the rest it
   * has, else Otterflo Cloud's dictation (a verified email, room in the plan, and the gateway not
   * having said it can't serve), else none.
   */
  async candidates(workspaceId: string, userId: string): Promise<EngineChoice[]> {
    const configured = await this.configured(workspaceId);
    if (configured.length) {
      const picked = await this.pick(workspaceId);
      const ordered = [...configured.filter((engine) => engine.id === picked), ...configured.filter((engine) => engine.id !== picked)];
      return ordered.map(({ engine, ...shown }) => ({ ...shown, cloud: false, open: ready(engine) }));
    }
    const cloud = await this.cloudChoice(workspaceId, userId);
    return cloud ? [cloud] : [];
  }

  /** The gateway said Otterflo Cloud's dictation can't serve now: off here for ten minutes. */
  markCloudUnavailable(now = Date.now()): void {
    this.cloudOffUntil = now + CLOUD_OFF_MS;
  }

  /** Otterflo Cloud's dictation, for a workspace on the cloud's models. */
  private async cloudChoice(workspaceId: string, userId: string): Promise<EngineChoice | null> {
    const cloud = await this.providers.cloudFor(await this.providers.modelRows(workspaceId));
    if (!cloud?.list || Date.now() < this.cloudOffUntil) return null;
    const listed = cloud.list.transcription?.[0];
    if (!listed) return null;
    if ((await this.providers.cloud.state()).block) return null;
    if (!(await this.users.exists({ where: { id: userId, emailVerified: true } }))) return null;
    const model = { provider: listed.provider, id: listed.id };
    // The cloud's price for its dictation: the gateway counts with Otterflo's price table, and says what it charged.
    const rate = transcriptionRate(model) ?? listed.prices.perMinute;
    return {
      id: 'cloud',
      provider: 'cloud',
      label: 'Otterflo Cloud',
      model,
      dollarsPerMinute: rate,
      cloud: true,
      open: async (call) => {
        const token = await this.providers.cloud.forTranscription({ id: call.id, workspaceId: call.workspaceId, userId: call.userId }, model.id, call.worstCents);
        const engine = openAiCompatibleEngine({ provider: 'cloud', label: 'Otterflo Cloud', model, baseUrl: token.baseUrl, apiKey: token.apiKey, rate, throughCloud: true });
        return { engine, release: () => this.providers.cloud.revokeToken(token.tokenId) };
      },
    };
  }
}
