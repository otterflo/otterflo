import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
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
  PROVIDER_LABELS,
  PROVIDER_MODELS,
} from '../lib/model-catalog.js';
import type { CreateModelProviderDto, ModelProviderDto } from '../dto/model-providers.dto.js';
import { privateEndpointProblem } from '../lib/private-endpoints.js';
import { deriveProviderKeyKek, openProviderKey, sealProviderKey } from '../lib/provider-key-crypto.js';
import { INCLUDED_PROVIDER_ID, type IncludedModels, includedModelsFrom, isIncludedModel } from '../lib/included-models.js';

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
  row.provider === 'openai-compatible' ? [...row.models] : [...PROVIDER_MODELS[row.provider]];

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
  private readonly kek: Buffer;
  /** ALLOW_PRIVATE_MODEL_ENDPOINTS: off refuses base URLs on private networks. */
  private readonly allowPrivateEndpoints: boolean;
  /** The deployment's included models, or null when it includes none. */
  readonly included: IncludedModels | null;

  constructor(
    @InjectRepository(ModelProvider) private readonly providers: Repository<ModelProvider>,
    @InjectRepository(AgentSettings) private readonly settings: Repository<AgentSettings>,
    private readonly access: WorkspaceAccessService,
    @InjectEnv() env: Env,
  ) {
    this.kek = deriveProviderKeyKek(env.BETTER_AUTH_SECRET);
    this.allowPrivateEndpoints = env.ALLOW_PRIVATE_MODEL_ENDPOINTS;
    this.included = includedModelsFrom(env);
  }

  async list(actor: Actor, workspaceId: string): Promise<ModelProviderDto[]> {
    await this.access.membership(actor, workspaceId);
    const rows = await this.rows(workspaceId, { withAdder: true });
    const defaultModel = await this.defaultModel(workspaceId, rows);
    const serving = pickProvider(rows, defaultModel);
    const own = rows.map((row) => this.toDto(row, row.id === serving?.id));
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

  async create(actor: Actor, workspaceId: string, input: CreateModelProviderDto): Promise<ModelProviderDto> {
    await this.access.requireAdmin(actor, workspaceId, 'add model providers');
    const { provider } = input;
    if (BASE_URL_REQUIRED.includes(provider) && !input.baseUrl) throw invalid(`baseUrl is required for ${provider}.`);
    if (input.baseUrl && !BASE_URL_ALLOWED.includes(provider)) {
      throw invalid(`${PROVIDER_LABELS[provider]} uses its own address. Leave out baseUrl, or use openai-compatible.`);
    }
    if (API_KEY_REQUIRED.includes(provider) && !input.apiKey) throw invalid(`apiKey is required for ${provider}.`);
    if (input.models?.length && provider !== 'openai-compatible') {
      throw invalid('models are listed only for openai-compatible providers; the others have their own list.');
    }
    // The runner checks again on every call, in case the name points somewhere else by then.
    if (input.baseUrl && !this.allowPrivateEndpoints) {
      const problem = await privateEndpointProblem(input.baseUrl);
      if (problem) throw invalid(problem);
    }

    const id = randomUUID();
    const label = input.label ?? (input.baseUrl ? `${PROVIDER_LABELS[provider]} (${new URL(input.baseUrl).host})` : PROVIDER_LABELS[provider]);
    const row = await this.providers.save(
      this.providers.create({
        id,
        workspaceId,
        provider,
        label,
        baseUrl: input.baseUrl?.replace(/\/+$/, '') ?? null,
        apiKeySealed: input.apiKey ? sealProviderKey(input.apiKey, this.kek, id) : null,
        models: [...new Set(input.models ?? [])],
        addedBy: actor.userId,
      }),
    );
    const rows = await this.rows(workspaceId);
    return this.toDto(row, pickProvider(rows, await this.defaultModel(workspaceId, rows))?.id === row.id, actor);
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
    if (settings?.defaultModel) return settings.defaultModel;
    const list = rows ?? (await this.rows(workspaceId));
    for (const row of list) {
      const first = modelsOf(row)[0];
      if (first) return { provider: row.provider, id: first };
    }
    if (!list.length && this.included) return { provider: this.included.provider, id: this.included.models[0]! };
    return { ...FALLBACK_MODEL };
  }

  /**
   * The models runs can pick in the workspace: every model of the providers it added, or the
   * default model alone when it added none (the runner's development key serves it).
   */
  async models(workspaceId: string): Promise<RunModel[]> {
    const rows = await this.rows(workspaceId);
    if (!rows.length && this.included) return this.included.models.map((id) => ({ provider: this.included!.provider, id }));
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
    const row = pickProvider(rows, model);
    let apiKey: string | null = null;
    let keyUnreadable = false;
    if (row?.apiKeySealed) {
      try {
        apiKey = openProviderKey(row.apiKeySealed, this.kek, row.id);
      } catch {
        keyUnreadable = true;
        // Never log the sealed value: only which provider failed.
        this.logger.warn(`The key for model provider ${row.id} can't be decrypted (was BETTER_AUTH_SECRET changed?)`);
      }
    }
    return { provider: model.provider, id: model.id, apiKey, baseUrl: row?.baseUrl ?? null, providerId: row?.id ?? null, keyUnreadable };
  }

  private rows(workspaceId: string, options: { withAdder?: boolean } = {}): Promise<ModelProvider[]> {
    return this.providers.find({
      where: { workspaceId },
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
