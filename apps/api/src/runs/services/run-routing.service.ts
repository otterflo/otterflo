import { Injectable, Logger } from '@nestjs/common';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { CLOUD_PROVIDER_ID } from '../../model-providers/lib/cloud-models.js';
import { autoChooses, buildRouting, type RunRouting, routingModels } from '../../model-providers/lib/model-routing.js';
import { type RouterClassifier, routerClassifierFrom } from '../../model-providers/lib/router-classifier.js';
import { type ModelCredentials, ModelProvidersService } from '../../model-providers/services/model-providers.service.js';
import { type CustomPrice, hasPrice, PRICED_MODELS, pricesForCall } from '../../spend/lib/prices.js';
import { ModelPricesService } from '../../spend/services/model-prices.service.js';
import type { Run } from '../entities/run.entity.js';
import type { Effort } from '../lib/effort.js';
import type { RunModel } from '../lib/run-types.js';

/** The most models one Otterflo Cloud run token names (its mint's `models`, contracts/cloud-services.md). */
export const CLOUD_TOKEN_MODELS = 8;

/** One provider's key and address for the models of a routing table, as the context carries them. Never logged. */
export type RoutingCredentials = Omit<ModelCredentials, 'id'> & { prices: CustomPrice[] };

/**
 * The context's `routing` (contracts/model-routing.md, "The routing table"): the run's table, each
 * of its providers' credentials, and the decision model. It holds keys: never log it.
 */
export interface ContextRouting extends RunRouting {
  credentials: RoutingCredentials[];
  classifier: RouterClassifier | null;
}

/** Otterflo Cloud's token for a run on Auto: one for every model the table names. */
export interface CloudRoutingToken {
  apiKey: string;
  baseUrls: Partial<Record<string, string>>;
}

/**
 * Auto for runs (contracts/model-routing.md, "Auto"): the routing table a run starts with, from the
 * models its workspace can use, and its context's credentials for each of them.
 */
@Injectable()
export class RunRoutingService {
  private readonly logger = new Logger(RunRoutingService.name);
  /** Auto's decision model, from ROUTER_CLASSIFIER_*: only server runners get it. */
  private readonly classifier: RouterClassifier | null;

  constructor(
    private readonly providers: ModelProvidersService,
    private readonly modelPrices: ModelPricesService,
    @InjectEnv() env: Env,
  ) {
    // Never stops the API: settings it can't use turn the classifier off, said once here.
    const settings = routerClassifierFrom(env);
    for (const warning of settings.warnings) this.logger.warn(warning);
    this.classifier = settings.classifier;
  }

  /**
   * Whether the runner can price a model here: its table, or the workspace's own price, which only
   * its OpenAI-compatible models take, so a model of the same id on another provider isn't priced by it.
   */
  private async pricing(workspaceId: string): Promise<(model: RunModel) => boolean> {
    const custom = await this.modelPrices.forProvider(workspaceId, 'openai-compatible');
    return (model) => hasPrice(model.provider, model.id, model.provider === 'openai-compatible' ? custom : []);
  }

  /**
   * Whether the runner can price a run's model: its table, the workspace's own price, the included
   * models' price, or Otterflo Cloud's for a run on its models. Auto needs it of its default even with
   * no monthly budget (contracts/model-routing.md, "Spend"): a run whose cost can't be counted holds
   * nothing for its routed calls.
   */
  async priced(workspaceId: string, model: RunModel, onCloud: boolean): Promise<boolean> {
    if (PRICED_MODELS.has(`${model.provider}/${model.id}`)) return true;
    const prices = onCloud ? await this.providers.cloudPricesFor(model.provider) : await this.pricesFor(workspaceId, model);
    return hasPrice(model.provider, model.id, prices);
  }

  /** Whether Auto has a choice to make here: the workspace can use more than one model the catalog ranks. */
  async offered(workspaceId: string, available?: readonly RunModel[]): Promise<boolean> {
    return autoChooses(available ?? (await this.providers.models(workspaceId)), await this.pricing(workspaceId));
  }

  /**
   * The routing table of a run starting on Auto at `effort`, with the workspace's default model as
   * its default. `fast` is the run's fast model, which the run's token names too. `serves`: a remote
   * runner's providers, which alone its keys call. `cloud`: the table fits in one cloud token.
   */
  async build(workspaceId: string, effort: Effort, defaultModel: RunModel, options: { fast: RunModel; cloud: boolean; serves?: readonly string[] }): Promise<RunRouting> {
    const all = await this.providers.models(workspaceId);
    // Only models served as the default is, so one key decision covers the run: an included model's
    // key never reaches a run whose default isn't included (its checks were the default's).
    const alike = await this.providers.servedAlike(workspaceId, defaultModel, all);
    const available = options.serves ? alike.filter((model) => options.serves!.includes(model.provider)) : alike;
    return buildRouting({
      available,
      priced: await this.pricing(workspaceId),
      defaultModel,
      effort,
      reserved: [options.fast],
      ...(options.cloud ? { maxModels: CLOUD_TOKEN_MODELS } : {}),
    });
  }

  /**
   * The context's `routing` for a run on Auto: its table, each provider's key and address (none for
   * a remote runner, which calls with its own keys; the cloud token for a run on Otterflo Cloud's
   * models), and the decision model for server runners. Null for a run on one model.
   */
  async contextFor(run: Run, options: { remote: boolean; cloud: CloudRoutingToken | null }): Promise<ContextRouting | null> {
    if (!run.routing) return null;
    const models = routingModels(run.routing);
    const firstOf = new Map<string, RunModel>();
    for (const model of models) if (!firstOf.has(model.provider)) firstOf.set(model.provider, model);
    const credentials: RoutingCredentials[] = [];
    if (!options.remote) {
      for (const [provider, model] of firstOf) {
        if (options.cloud) {
          credentials.push({
            provider,
            apiKey: options.cloud.apiKey,
            baseUrl: options.cloud.baseUrls[provider]?.replace(/\/+$/, '') ?? null,
            providerId: CLOUD_PROVIDER_ID,
            keyUnreadable: false,
            prices: await this.providers.cloudPricesFor(provider),
          });
          continue;
        }
        const { id: _id, ...found } = await this.providers.credentialsFor(run.workspaceId, model);
        credentials.push({ ...found, prices: await this.pricesFor(run.workspaceId, model) });
      }
    }
    return { ...run.routing, credentials, classifier: options.remote ? null : this.classifier };
  }

  /** Every model a run's table names, once, the default first. */
  models(routing: RunRouting | null): RunModel[] {
    return routing ? routingModels(routing) : [];
  }

  /** The operator's prices alone when the included models serve the model, else the workspace's own (pricesForCall). */
  private async pricesFor(workspaceId: string, model: RunModel): Promise<CustomPrice[]> {
    const included = this.providers.included;
    const operator = included && (await this.providers.servesIncluded(workspaceId, model)) ? included.prices : null;
    return pricesForCall(operator ? [] : await this.modelPrices.forProvider(workspaceId, model.provider), operator);
  }
}
