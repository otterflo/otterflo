import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { ModelProvider } from '../../model-providers/entities/model-provider.entity.js';
import { ModelProvidersService } from '../../model-providers/services/model-providers.service.js';
import type { RunModel } from '../../runs/lib/run-types.js';
import { User } from '../../users/entities/user.entity.js';
import { isTranscriptionModelId, TRANSCRIPTION_MODEL, transcriptionRate } from '../lib/transcription.js';

/** OpenAI's API, where a workspace's OpenAI key is used when its provider names no address of its own. */
export const OPENAI_API_URL = 'https://api.openai.com/v1';

/** How long Otterflo Cloud's dictation stays off on this server after the gateway said it isn't set up. */
const CLOUD_OFF_MS = 10 * 60_000;

/**
 * What transcribes a workspace's recordings (contracts/product-api.md, "Dictation"): its own
 * OpenAI key, else its own OpenAI-compatible provider that lists a transcription model, else, for a
 * workspace with no model provider of its own, Otterflo Cloud's transcription model through the
 * model gateway.
 */
export type DictationEngine =
  | {
      kind: 'own';
      /** Who answers, in messages: "OpenAI", or the provider's own name. */
      label: string;
      model: RunModel;
      baseUrl: string;
      apiKey: string | null;
      /** US dollars per minute of audio; null when the model has no price. */
      rate: number | null;
    }
  | { kind: 'cloud'; label: 'Otterflo Cloud'; model: RunModel; rate: number };

/**
 * Which engine transcribes a person's recordings, if any. The keys stay in the API: a recording
 * goes from the request to the provider, and nothing else of the call leaves it.
 */
@Injectable()
export class DictationEnginesService {
  readonly allowPrivate: boolean;
  /** Until when Otterflo Cloud's dictation is off here, after the gateway answered `provider_unavailable`. */
  private cloudOffUntil = 0;

  constructor(
    private readonly providers: ModelProvidersService,
    @InjectRepository(ModelProvider) private readonly rows: Repository<ModelProvider>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectEnv() env: Env,
  ) {
    this.allowPrivate = env.ALLOW_PRIVATE_MODEL_ENDPOINTS;
  }

  /**
   * The engine for this person in this workspace now, or null when nothing can transcribe here
   * (the web app then uses the browser's own speech recognition, where there is one). Otterflo
   * Cloud's serves only people with a verified email, while its plan has room and the gateway
   * hasn't said it can't.
   */
  async engineFor(workspaceId: string, userId: string): Promise<DictationEngine | null> {
    const rows = await this.rows.find({ where: { workspaceId }, order: { createdAt: 'ASC', id: 'ASC' } });
    if (rows.length) return this.ownEngine(workspaceId, rows);
    const cloud = await this.providers.cloudFor(rows);
    if (!cloud?.list || Date.now() < this.cloudOffUntil) return null;
    const model = cloud.list.transcription?.find((one) => one.id === TRANSCRIPTION_MODEL) ?? cloud.list.transcription?.[0];
    if (!model) return null;
    if ((await this.providers.cloud.state()).block) return null;
    if (!(await this.users.exists({ where: { id: userId, emailVerified: true } }))) return null;
    const served = { provider: model.provider, id: model.id };
    // The gateway counts with Otterflo's price table, through the model proxy crate; the cloud's list price for a model the table lacks.
    return { kind: 'cloud', label: 'Otterflo Cloud', model: served, rate: transcriptionRate(served) ?? model.prices.perMinute };
  }

  /** The gateway said Otterflo Cloud's dictation isn't set up (or its key was refused): off here for ten minutes. */
  markCloudUnavailable(now = Date.now()): void {
    this.cloudOffUntil = now + CLOUD_OFF_MS;
  }

  /**
   * The workspace's own providers: its OpenAI key first (the provider runs would use), then an
   * OpenAI-compatible provider that lists a transcription model. A key that can't be read serves
   * nothing: the provider would answer as if none was sent.
   */
  private async ownEngine(workspaceId: string, rows: readonly ModelProvider[]): Promise<DictationEngine | null> {
    if (rows.some((row) => row.provider === 'openai')) {
      const model = { provider: 'openai', id: TRANSCRIPTION_MODEL };
      const credentials = await this.providers.credentialsFor(workspaceId, model);
      if (credentials.apiKey) return { kind: 'own', label: 'OpenAI', model, baseUrl: credentials.baseUrl ?? OPENAI_API_URL, apiKey: credentials.apiKey, rate: transcriptionRate(model) };
    }
    for (const row of rows) {
      const id = row.provider === 'openai-compatible' && row.baseUrl ? row.models.find(isTranscriptionModelId) : undefined;
      if (!id) continue;
      const model = { provider: 'openai-compatible', id };
      const credentials = await this.providers.credentialsFor(workspaceId, model);
      if (credentials.keyUnreadable || !credentials.baseUrl) continue;
      return { kind: 'own', label: row.label, model, baseUrl: credentials.baseUrl, apiKey: credentials.apiKey, rate: transcriptionRate(model) };
    }
    return null;
  }
}
