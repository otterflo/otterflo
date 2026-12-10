import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import { emailUnverified, noModel } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { type ModelProviderKind, PROVIDER_LABELS } from '../../model-providers/lib/model-catalog.js';
import { ModelProvidersService } from '../../model-providers/services/model-providers.service.js';
import type { RunModel } from '../../runs/lib/run-types.js';
import type { PriceOptions } from '../../spend/lib/model-rates.js';
import { pricesForCall } from '../../spend/lib/prices.js';
import { ModelPricesService } from '../../spend/services/model-prices.service.js';
import { User } from '../../users/entities/user.entity.js';
import type { ModelApi, ModelTarget } from '../lib/model-stream.js';

/** Gemini's OpenAI-compatible endpoint, as the runner's model proxy calls it. */
const GOOGLE_OPENAI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';

/** Where each known provider is called, as the model proxy calls it. */
const PROVIDER_URLS: Partial<Record<ModelProviderKind, string>> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com/v1',
  google: GOOGLE_OPENAI_URL,
  mistral: 'https://api.mistral.ai/v1',
};

/** The model an answer uses, and whose key pays for it. */
export interface AnswerModel {
  model: RunModel;
  api: ModelApi;
  /** How messages name who answered a call: "Anthropic", "Otterflo Cloud". */
  label: string;
  /** Where to call, with which key; null on Otterflo Cloud's models until a token is minted for the answer. */
  target: ModelTarget | null;
  included: boolean;
  cloud: boolean;
  /** The prices its cost is counted at, besides the runner's table. */
  prices: PriceOptions;
  /** ALLOW_PRIVATE_MODEL_ENDPOINTS: false checks each call's host as it connects. */
  allowPrivate: boolean;
}

const NO_MODEL = 'Answers need a model. An owner or admin can add one in Settings.';

/**
 * Which model answers in Search, with whose key (contracts/search.md, "The model"): the
 * workspace's fast model for its default model, served by its own provider, the deployment's
 * included models or Otterflo Cloud's, as runs resolve them. Never a runner's development key.
 */
@Injectable()
export class AnswerModelsService {
  private readonly allowPrivate: boolean;

  constructor(
    private readonly settings: AgentSettingsService,
    private readonly providers: ModelProvidersService,
    private readonly modelPrices: ModelPricesService,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectEnv() env: Env,
  ) {
    this.allowPrivate = env.ALLOW_PRIVATE_MODEL_ENDPOINTS;
  }

  /**
   * The answer's model for this person, or a refusal: `no_model` (nothing serves it, or its key
   * can't be read), `email_unverified` (included or cloud models), `plan_limit` and `unavailable`
   * (Otterflo Cloud's allowance, or the cloud out of reach).
   */
  async resolve(workspaceId: string, userId: string): Promise<AnswerModel> {
    const { defaultModel } = await this.settings.resolved(workspaceId);
    const model = await this.settings.fastModel(workspaceId, defaultModel);
    const api: ModelApi = model.provider === 'anthropic' ? 'anthropic' : 'chat';
    const label = PROVIDER_LABELS[model.provider as ModelProviderKind] ?? model.provider;
    const base = { model, api, allowPrivate: this.allowPrivate };

    if (await this.providers.servesCloud(workspaceId, model)) {
      await this.requireVerified(userId, "Verify your email address to get answers from Otterflo Cloud's models, or add your own model key in Settings.");
      await this.providers.cloud.checkStart();
      return { ...base, label: 'Otterflo Cloud', target: null, included: false, cloud: true, prices: { cloud: await this.providers.cloudPricesFor(model.provider) } };
    }

    const included = await this.providers.servesIncluded(workspaceId, model);
    if (included) await this.requireVerified(userId, "Verify your email address to get answers from this deployment's included AI, or add your own model key in Settings.");
    const credentials = await this.providers.credentialsFor(workspaceId, model);
    // A model no provider serves: the runner's development key never serves answers.
    if (!included && credentials.providerId === null) throw noModel(NO_MODEL);
    if (credentials.keyUnreadable) throw noModel(`The ${label} key saved for this workspace can't be read. An owner or admin can add it again in Settings.`);
    const baseUrl = model.provider === 'openai' ? (credentials.baseUrl ?? PROVIDER_URLS.openai!) : model.provider === 'openai-compatible' ? credentials.baseUrl : PROVIDER_URLS[model.provider as ModelProviderKind];
    if (!baseUrl) throw noModel(model.provider === 'openai-compatible' ? 'The OpenAI-compatible provider has no address. An owner or admin can add it again with its base URL.' : NO_MODEL);
    if (!credentials.apiKey && model.provider !== 'openai-compatible') throw noModel(`There is no ${label} key for this workspace. An owner or admin can add one in Settings.`);

    // On the included models the operator's prices alone, else the workspace's own (pricesForCall).
    const operator = included ? (this.providers.included?.prices ?? []) : null;
    const custom = pricesForCall(operator ? [] : await this.modelPrices.forProvider(workspaceId, model.provider), operator);
    return {
      ...base,
      label,
      target: { api, provider: model.provider, model: model.id, baseUrl, apiKey: credentials.apiKey },
      included,
      cloud: false,
      prices: { custom },
    };
  }

  /**
   * A token from Otterflo Cloud for one answer, and the target it calls: the gateway for the
   * model's provider. `release` revokes the token; call it once the answer ends.
   */
  async mintCloud(answer: { id: string; workspaceId: string; userId: string }, chosen: AnswerModel, maxCostCents: number): Promise<{ target: ModelTarget; release: () => Promise<void> }> {
    const token = await this.providers.cloud.forAnswer(answer, chosen.model, maxCostCents);
    return {
      target: { api: chosen.api, provider: chosen.model.provider, model: chosen.model.id, baseUrl: token.baseUrl, apiKey: token.apiKey },
      release: () => this.providers.cloud.revokeToken(token.tokenId),
    };
  }

  private async requireVerified(userId: string, message: string): Promise<void> {
    if (!(await this.users.exists({ where: { id: userId, emailVerified: true } }))) throw emailUnverified(message);
  }
}
