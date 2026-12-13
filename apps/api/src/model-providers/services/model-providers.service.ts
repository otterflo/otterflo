import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, type Repository } from 'typeorm';
import { AgentSettings } from '../../agent-settings/entities/agent-settings.entity.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import type { RunModel } from '../../runs/lib/run-types.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { ModelProvider } from '../entities/model-provider.entity.js';
import {
  API_KEY_REQUIRED,
  BASE_URL_ALLOWED,
  BASE_URL_REQUIRED,
  FALLBACK_MODEL,
  isSpeechProvider,
  MODEL_PROVIDERS,
  PROVIDER_LABELS,
  PROVIDER_MODELS,
  SPEECH_PROVIDER_LABELS,
  SPEECH_PROVIDERS,
} from '../lib/model-catalog.js';
import type { CreateModelProviderDto, ModelProviderDto } from '../dto/model-providers.dto.js';
import { privateEndpointProblem } from '../lib/private-endpoints.js';
import { INCLUDED_PROVIDER_ID, type IncludedModels, includedModelsFrom, isIncludedModel } from '../lib/included-models.js';
import { CLOUD_PROVIDER_ID, type CloudModelList, cloudDefault, cloudFastModel, cloudHas, cloudPrices } from '../lib/cloud-models.js';
import type { CustomPrice } from '../../spend/lib/prices.js';
import { isAutoModel } from '../lib/routing-catalog.js';
import { type Serving, servedAlike, servingOf } from '../lib/serving.js';
import { CloudModelsService } from './cloud-models.service.js';
import { Keyring, type Sealer } from '../../encryption/lib/keyring.js';

/** What the runner needs to call a model. The key stays in the runner's memory. */
export interface ModelCredentials {
  provider: string;
  id: string;
  apiKey: string | null;
  baseUrl: string | null;
  /** The workspace's model provider serving the model; null when the workspace has none for it. */
  providerId: string | null;
  /** That provider has a key, but it can't be decrypted. The runner must not use its own key then. */
  keyUnreadable: boolean;
}

const modelsOf = (row: ModelProvider): string[] =>
  isSpeechProvider(row.provider) ? [] : row.provider === 'openai-compatible' ? [...row.models] : [...PROVIDER_MODELS[row.provider]];

/** A speech provider's key and address, for dictation (contracts/product-api.md, "Dictation"). */
export interface SpeechCredentials {
  id: string;
  provider: (typeof SPEECH_PROVIDERS)[number];
  label: string;
  baseUrl: string | null;
  apiKey: string | null;
  /** Its key can't be decrypted: it transcribes nothing. */
  keyUnreadable: boolean;
  createdAt: Date;
}

/** The provider that serves `model`: one of its kind that lists the model, else the oldest of its kind. */
function pickProvider(rows: ModelProvider[], model: RunModel): ModelProvider | undefined {
  const ofKind = rows.filter((row) => row.provider === model.provider);
  return ofKind.find((row) => row.models.includes(model.id)) ?? ofKind[0];
}

/**
 * The model providers a workspace added, with their own keys. Keys are encrypted at rest and
 * leave the API only in a run's context, to the runner. They are never returned or logged.
 */
@Injectable()
export class ModelProvidersService {
  private readonly logger = new Logger(ModelProvidersService.name);
  private readonly sealer: Sealer;
  /** ALLOW_PRIVATE_MODEL_ENDPOINTS: off refuses base URLs on private networks. */
  private readonly allowPrivateEndpoints: boolean;
  /** The deployment's included models, or null when it includes none. */
  readonly included: IncludedModels | null;

  constructor(
    @InjectRepository(ModelProvider) private readonly providers: Repository<ModelProvider>,
    @InjectRepository(AgentSettings) private readonly settings: Repository<AgentSettings>,
    private readonly access: WorkspaceAccessService,
    @InjectEnv() env: Env,
    keyring: Keyring,
    readonly cloud: CloudModelsService,
  ) {
    this.sealer = keyring.sealer('model-provider-key');
    this.allowPrivateEndpoints = env.ALLOW_PRIVATE_MODEL_ENDPOINTS;
    this.included = includedModelsFrom(env);
  }

  async list(actor: Actor, workspaceId: string): Promise<ModelProviderDto[]> {
    await this.access.membership(actor, workspaceId);
    const rows = await this.rows(workspaceId, { withAdder: true });
    const defaultModel = await this.defaultModel(workspaceId, rows);
    const serving = pickProvider(rows, defaultModel);
    const own = rows.map((row) => this.toDto(row, row.id === serving?.id));
    // Otterflo Cloud's models: one read-only row while the workspace has no provider of its own (W133).
    const cloud = await this.cloudFor(rows);
    if (cloud) return [...own, await this.cloudRow(cloud, defaultModel, workspaceId)];
    // The deployment's included models: one read-only row, the default while the workspace has none of its own.
    if (!this.included) return own;
    return [
      ...own,
      {
        id: INCLUDED_PROVIDER_ID,
        provider: this.included.provider,
        label: 'Included',
        baseUrl: null,
        models: [...this.included.models],
        isDefault: !rows.length && isIncludedModel(this.included, defaultModel),
        hasKey: true,
        addedBy: null,
        createdAt: null,
        included: true,
      },
    ];
  }

  /**
   * Whether the deployment's included models serve `model` here: the workspace has no model
   * provider of its own, and the model is one of them (contracts/agent-runs.md).
   */
  async servesIncluded(workspaceId: string, model: RunModel, rows?: ModelProvider[]): Promise<boolean> {
    if (!isIncludedModel(this.included, model)) return false;
    return !(rows ?? (await this.rows(workspaceId))).length;
  }

  /**
   * Otterflo Cloud's models when they serve the workspace (contracts/agent-runs.md, "Model
   * resolution and included models"): it has no model provider of its own, the operator includes
   * none (`INCLUDED_MODELS_*` win), and the server is linked with `models` on. The list is null
   * while the cloud's list was never read (it can't be reached): runs refuse to start then.
   */
  async cloudFor(rows: ModelProvider[]): Promise<{ list: CloudModelList | null } | null> {
    if (rows.length || this.included) return null;
    if (!(await this.cloud.state()).on) return null;
    return { list: await this.cloud.list() };
  }

  /** Whether Otterflo Cloud's models serve `model` here (an unread list serves the gateway's providers, to refuse at start). */
  async servesCloud(workspaceId: string, model: RunModel, rows?: ModelProvider[]): Promise<boolean> {
    if (model.provider !== 'anthropic' && model.provider !== 'openai') return false;
    const cloud = await this.cloudFor(rows ?? (await this.rows(workspaceId)));
    if (!cloud) return false;
    return cloud.list ? cloudHas(cloud.list, model) : true;
  }

  /** A cloud run's fast model ("Fast model"): one the cloud serves, so the run's token names both. */
  async cloudFastModel(run: RunModel, settingsFast: RunModel | null): Promise<RunModel> {
    const list = await this.cloud.list();
    return list ? cloudFastModel(list, run, settingsFast) : { provider: run.provider, id: run.id };
  }

  /** The cloud's prices for a provider's models: what cloud runs count with in every budget. */
  async cloudPricesFor(provider?: string): Promise<CustomPrice[]> {
    const list = await this.cloud.list();
    return list ? cloudPrices(list, provider) : [];
  }

  async create(actor: Actor, workspaceId: string, input: CreateModelProviderDto): Promise<ModelProviderDto> {
    await this.access.requireAdmin(actor, workspaceId, 'add model providers');
    const { provider } = input;
    const speech = isSpeechProvider(provider);
    if (!speech && BASE_URL_REQUIRED.includes(provider) && !input.baseUrl) throw invalid(`baseUrl is required for ${provider}.`);
    if (!speech && input.baseUrl && !BASE_URL_ALLOWED.includes(provider)) {
      throw invalid(`${PROVIDER_LABELS[provider]} uses its own address. Leave out baseUrl, or use openai-compatible.`);
    }
    if ((speech || API_KEY_REQUIRED.includes(provider)) && !input.apiKey) throw invalid(`apiKey is required for ${provider}.`);
    if (input.models?.length && provider !== 'openai-compatible') {
      throw invalid('models are listed only for openai-compatible providers; the others have their own list.');
    }
    // The runner checks again on every call, in case the name points somewhere else by then.
    if (input.baseUrl && !this.allowPrivateEndpoints) {
      const problem = await privateEndpointProblem(input.baseUrl);
      if (problem) throw invalid(problem);
    }

    const id = randomUUID();
    const name = speech ? SPEECH_PROVIDER_LABELS[provider] : PROVIDER_LABELS[provider];
    const label = input.label ?? (input.baseUrl ? `${name} (${new URL(input.baseUrl).host})` : name);
    const row = await this.providers.save(
      this.providers.create({
        id,
        workspaceId,
        provider,
        label,
        baseUrl: input.baseUrl?.replace(/\/+$/, '') ?? null,
        apiKeySealed: input.apiKey ? this.sealer.seal(input.apiKey, id) : null,
        models: [...new Set(input.models ?? [])],
        addedBy: actor.userId,
      }),
    );
    if (speech) return this.toDto(row, false, actor);
    const rows = await this.rows(workspaceId);
    return this.toDto(row, pickProvider(rows, await this.defaultModel(workspaceId, rows))?.id === row.id, actor);
  }

  /**
   * The workspace's speech providers with their keys, oldest first (contracts/product-api.md,
   * "Dictation"). Keys stay in the API: dictation calls the provider itself.
   */
  async speechCredentials(workspaceId: string): Promise<SpeechCredentials[]> {
    const rows = await this.providers.find({ where: { workspaceId, provider: In([...SPEECH_PROVIDERS]) }, order: { createdAt: 'ASC', id: 'ASC' } });
    return rows.map((row) => {
      let apiKey: string | null = null;
      let keyUnreadable = false;
      if (row.apiKeySealed) {
        try {
          apiKey = this.sealer.openText(row.apiKeySealed, row.id);
        } catch {
          keyUnreadable = true;
          this.logger.warn(`The key for speech provider ${row.id} can't be decrypted (was BETTER_AUTH_SECRET changed?)`);
        }
      }
      return { id: row.id, provider: row.provider as SpeechCredentials['provider'], label: row.label, baseUrl: row.baseUrl, apiKey, keyUnreadable, createdAt: row.createdAt };
    });
  }

  /** The workspace's model providers (never its speech providers), oldest first: what dictation's OpenAI-compatible engines come from. */
  modelRows(workspaceId: string): Promise<ModelProvider[]> {
    return this.rows(workspaceId);
  }

  async remove(actor: Actor, workspaceId: string, providerId: string): Promise<void> {
    await this.access.requireAdmin(actor, workspaceId, 'remove model providers');
    const result = isUuid(providerId) ? await this.providers.delete({ id: providerId, workspaceId }) : { affected: 0 };
    if (!result.affected) throw notFound('Model provider not found.');
  }

  /**
   * The workspace's default model: the agent settings' default model, else the first model of the
   * oldest provider added, else (with no provider of its own) the first included model, else the
   * built-in fallback.
   */
  async defaultModel(workspaceId: string, rows?: ModelProvider[]): Promise<RunModel> {
    const settings = await this.settings.findOneBy({ workspaceId });
    // Auto as the default (contracts/model-routing.md) still has a real model under it: the first one below.
    if (settings?.defaultModel && !isAutoModel(settings.defaultModel)) return settings.defaultModel;
    const list = rows ?? (await this.rows(workspaceId));
    for (const row of list) {
      const first = modelsOf(row)[0];
      if (first) return { provider: row.provider, id: first };
    }
    if (!list.length && this.included) return { provider: this.included.provider, id: this.included.models[0]! };
    const cloud = await this.cloudFor(list);
    const cloudModel = cloud?.list ? cloudDefault(cloud.list) : null;
    if (cloudModel) return cloudModel;
    return { ...FALLBACK_MODEL };
  }

  /**
   * The models runs can pick in the workspace: every model of the providers it added, or the
   * default model alone when it added none (the runner's development key serves it).
   */
  async models(workspaceId: string): Promise<RunModel[]> {
    const rows = await this.rows(workspaceId);
    if (!rows.length && this.included) return this.included.models.map((id) => ({ provider: this.included!.provider, id }));
    const cloud = await this.cloudFor(rows);
    if (cloud?.list?.models.length) return cloud.list.models.map((model) => ({ provider: model.provider, id: model.id }));
    if (!rows.length) return [await this.defaultModel(workspaceId, rows)];
    const seen = new Set<string>();
    const models: RunModel[] = [];
    for (const row of rows) {
      for (const id of modelsOf(row)) {
        const key = `${row.provider}/${id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        models.push({ provider: row.provider, id });
      }
    }
    return models;
  }

  /**
   * The candidates served as `model` is: its own providers', the included models', Otterflo
   * Cloud's, or the development key's (`servedAlike`). A run on Auto routes only among them.
   */
  async servedAlike(workspaceId: string, model: RunModel, candidates: readonly RunModel[]): Promise<RunModel[]> {
    const rows = await this.rows(workspaceId);
    return servedAlike(model, candidates, { own: rows.map((row) => row.provider), included: this.included, cloud: await this.cloudFor(rows) });
  }

  /**
   * How a model is served in the workspace now (`servingOf`): generate_image goes the way its run's
   * model goes (contracts/model-routing.md, "Images"), and its own providers' kinds, for a Google key.
   */
  async servingOf(workspaceId: string, model: RunModel): Promise<{ serving: Serving; own: string[] }> {
    const rows = await this.rows(workspaceId);
    const own = rows.map((row) => row.provider);
    return { serving: servingOf(model, { own, included: this.included, cloud: await this.cloudFor(rows) }), own };
  }

  /**
   * The key and address for a run's model. Without a matching provider, both are null
   * (`providerId` too) and the runner uses its development key, if it has one. A provider whose
   * key can't be decrypted sends no key and `keyUnreadable`, so the runner doesn't fall back.
   */
  async credentialsFor(workspaceId: string, model: RunModel): Promise<ModelCredentials> {
    const rows = await this.rows(workspaceId);
    // The deployment's included models, with its key from the environment (never stored).
    if (this.included && (await this.servesIncluded(workspaceId, model, rows))) {
      return { provider: model.provider, id: model.id, apiKey: this.included.apiKey, baseUrl: this.included.baseUrl, providerId: null, keyUnreadable: false };
    }
    // Otterflo Cloud's models: the run's token and the gateway's address come when the runner reads the context.
    if (await this.servesCloud(workspaceId, model, rows)) {
      return { provider: model.provider, id: model.id, apiKey: null, baseUrl: null, providerId: CLOUD_PROVIDER_ID, keyUnreadable: false };
    }
    const row = pickProvider(rows, model);
    let apiKey: string | null = null;
    let keyUnreadable = false;
    if (row?.apiKeySealed) {
      try {
        apiKey = this.sealer.openText(row.apiKeySealed, row.id);
      } catch {
        keyUnreadable = true;
        // Never log the sealed value: only which provider failed.
        this.logger.warn(`The key for model provider ${row.id} can't be decrypted (was BETTER_AUTH_SECRET changed?)`);
      }
    }
    return { provider: model.provider, id: model.id, apiKey, baseUrl: row?.baseUrl ?? null, providerId: row?.id ?? null, keyUnreadable };
  }

  /** The read-only Otterflo Cloud row (W133): the cloud's models, the default while the workspace has none of its own. */
  private async cloudRow(cloud: { list: CloudModelList | null }, defaultModel: RunModel, workspaceId: string): Promise<ModelProviderDto> {
    const [state, allowance] = await Promise.all([this.cloud.state(), this.cloud.allowance(workspaceId)]);
    const models = cloud.list?.models ?? [];
    const first = cloud.list ? cloudDefault(cloud.list) : null;
    return {
      id: CLOUD_PROVIDER_ID,
      provider: (first?.provider ?? 'anthropic') as ModelProviderDto['provider'],
      label: 'Otterflo Cloud',
      baseUrl: null,
      models: models.map((model) => model.id),
      isDefault: models.some((model) => model.provider === defaultModel.provider && model.id === defaultModel.id),
      hasKey: true,
      addedBy: null,
      createdAt: null,
      included: true,
      cloud: {
        models: models.map(({ id, provider, name, fast, default: isDefault }) => ({ id, provider, name, fast, default: isDefault })),
        fastModel: cloud.list?.fastModel ?? null,
        state: !cloud.list || state.block === 'cloud_unreachable' ? 'unavailable' : state.block === 'plan_limit' ? 'plan_limit' : 'ok',
        allowance,
      },
    };
  }

  /** Its model providers: speech providers serve no model, so nothing about runs' models counts them. */
  private rows(workspaceId: string, options: { withAdder?: boolean } = {}): Promise<ModelProvider[]> {
    return this.providers.find({
      where: { workspaceId, provider: In([...MODEL_PROVIDERS]) },
      ...(options.withAdder ? { relations: { adder: true } } : {}),
      order: { createdAt: 'ASC', id: 'ASC' },
    });
  }

  /** `adder`: who added it, when the row's relation isn't loaded. */
  private toDto(row: ModelProvider, isDefault: boolean, adder: Pick<Actor, 'name' | 'email'> | null = row.adder ?? null): ModelProviderDto {
    return {
      id: row.id,
      provider: row.provider,
      label: row.label,
      baseUrl: row.baseUrl,
      models: modelsOf(row),
      isDefault,
      hasKey: row.apiKeySealed !== null,
      addedBy: row.addedBy ? { userId: row.addedBy, name: adder ? displayName(adder) : 'Former member' } : null,
      createdAt: row.createdAt,
    };
  }
}
