import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AppError, conflict, invalid, unavailable } from '../../common/lib/errors.js';
import { CloudError } from '../../cloud/lib/cloud-wire.js';
import { readPlanLimit } from '../../cloud/lib/plan-limits.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import type { RunModel } from '../../runs/lib/run-types.js';
import {
  CLOUD_DICTATION_MESSAGES,
  CLOUD_IMAGE_MESSAGES,
  CLOUD_MODEL_MESSAGES,
  type CloudModelList,
  type CloudModelProvider,
  imageShortMessage,
  type MintedModelToken,
  mintedLimit,
  planLimitMessage,
  readModelList,
  type RefusalWords,
  tokenExpiry,
} from '../lib/cloud-models.js';
import { FakeCloudModels, type FakeCloudModelsSeed } from '../lib/fake-cloud-models.js';

/** The server caches the cloud's model list this long (contracts/cloud-services.md, "How a run uses it"). */
const LIST_FRESH_MS = 10 * 60_000;
/** This month's allowance, for the Otterflo Cloud row. */
const ALLOWANCE_FRESH_MS = 60_000;

/** Whether cloud models serve this server, and when they can't serve a run now, why. */
export interface CloudModelsState {
  /** Linked (or hosted) with `models` on and approved. */
  on: boolean;
  /** Why runs can't start on them now: a used-up allowance, or the cloud out of reach. */
  block: 'plan_limit' | 'cloud_unreachable' | null;
}

/** What a cloud run's context carries for its model: the run token and the gateway's base. */
export interface CloudRunModel {
  apiKey: string;
  baseUrl: string;
}

/** forRun's answer: the context's part, and the token's real spending limit (the plan's left, when that is less). */
export interface CloudRunToken extends CloudRunModel {
  maxCostCents: number;
  /** The gateway's address for each provider: a run on Auto calls several (contracts/model-routing.md). */
  baseUrls: Partial<Record<string, string>>;
}

/**
 * Otterflo Cloud models on this server (contracts/cloud-services.md, "Models: the model gateway"):
 * whether they serve it, the cloud's list (cached for 10 minutes, the last one kept while the cloud
 * can't be reached), this month's allowance, and each run's token: minted from the cloud when the
 * runner reads the run's context, revoked when the run ends. The token goes only to the runner;
 * only its id is kept (`cloud_model_tokens`). The instance key never leaves the API.
 */
@Injectable()
export class CloudModelsService {
  private readonly logger = new Logger(CloudModelsService.name);
  /** The fake models service, when `OTTERFLO_CLOUD=fake`: tests read its tokens. */
  readonly fake: FakeCloudModels | null;
  private cached: { at: number; instanceId: string | null; list: CloudModelList } | null = null;
  /** By workspace on hosted (each hosted workspace has its own plan), else one for the server (`''`). */
  private allowanceCache = new Map<string, { at: number; value: { used: number; limit: number | null } | null }>();

  constructor(
    private readonly cloud: CloudService,
    @InjectDataSource() private readonly db: DataSource,
  ) {
    if (cloud.fake) {
      this.fake = new FakeCloudModels(cloud.fake, (cloud.seed().cloud?.models ?? {}) as FakeCloudModelsSeed);
      this.fake.attach();
    } else {
      this.fake = null;
    }
  }

  /** Whether the link serves cloud models, and what stops runs on them now. */
  async state(): Promise<CloudModelsState> {
    if (this.cloud.mode === 'off') return { on: false, block: null };
    const row = await this.cloud.link();
    if (!row || row.status === 'revoked' || row.status === 'key_refused') return { on: false, block: null };
    const models = row.services.models;
    if (!models?.on || !models.approved) return { on: false, block: null };
    const block = await this.cloud.block('models');
    return { on: true, block: block === 'plan_limit' || block === 'cloud_unreachable' ? block : null };
  }

  /** The cloud's models: fresh for 10 minutes, then read again; the last list while the cloud can't answer; null when never read. */
  async list(): Promise<CloudModelList | null> {
    const instanceId = await this.cloud.instanceId();
    const kept = this.cached && this.cached.instanceId === instanceId ? this.cached : null;
    if (kept && Date.now() - kept.at < LIST_FRESH_MS) return kept.list;
    try {
      const { body } = await this.cloud.client.request({ method: 'GET', path: '/v1/models' });
      this.cached = { at: Date.now(), instanceId, list: readModelList(body) };
      return this.cached.list;
    } catch (error) {
      if (!(error instanceof CloudError)) throw error;
      this.logger.debug(`Otterflo Cloud's model list wasn't read: ${error.message}`);
      return kept?.list ?? null;
    }
  }

  /** Forgets the cached list and allowance (a new link, tests). */
  forget(): void {
    this.cached = null;
    this.allowanceCache.clear();
  }

  /**
   * This month's model allowance, `{ used, limit }` (W133's percent), or null when it can't be read.
   * Hosted asks with the workspace (`Otterflo-Workspace`): its usage and limit are that workspace's
   * plan's, and without it the cloud answers the whole hosted instance with no limit.
   */
  async allowance(workspaceId?: string): Promise<{ used: number; limit: number | null } | null> {
    const scope = this.cloud.mode === 'hosted' && workspaceId ? workspaceId : '';
    const kept = this.allowanceCache.get(scope);
    if (kept && Date.now() - kept.at < ALLOWANCE_FRESH_MS) return kept.value;
    try {
      const { body } = await this.cloud.client.request<{ models?: { allowance?: { used?: unknown; limit?: unknown } } }>({ method: 'GET', path: '/v1/instance/usage', ...(scope ? { workspaceId: scope } : {}) });
      const allowance = body.models?.allowance;
      const value = typeof allowance?.used === 'number' ? { used: allowance.used, limit: typeof allowance.limit === 'number' ? allowance.limit : null } : null;
      this.allowanceCache.set(scope, { at: Date.now(), value });
      return value;
    } catch (error) {
      if (!(error instanceof CloudError)) throw error;
      return kept?.value ?? null;
    }
  }

  /**
   * Before a run on a cloud model starts: refused while the plan's allowance is used up (403
   * `plan_limit`, in the words for the plan the cloud said it is on) or the cloud's models can't be
   * reached (503). Nothing is minted yet.
   */
  async checkStart(): Promise<void> {
    const { block } = await this.state();
    if (block === 'plan_limit') {
      const limit = (await this.cloud.link())?.limits.find((one) => one.service === 'models' && one.state === 'reached');
      const details = readPlanLimit({ resetsAt: limit?.resetsAt, mode: limit?.mode });
      throw new AppError('plan_limit', planLimitMessage(details, { hosted: false }), 403, { service: 'models' });
    }
    if (block === 'cloud_unreachable' || !(await this.list())) throw unavailable(CLOUD_MODEL_MESSAGES.unreachableAtStart);
  }

  /**
   * A token for one run from the cloud (`POST /v1/models/tokens`), and the gateway's base for its
   * model's provider. A context read again mints a new one and revokes the one before, so only the
   * last token a runner got works. Refusals answer as the contract says: the runner fails the run
   * with their message.
   */
  async forRun(
    run: { id: string; workspaceId: string; startedBy?: string | null; maxCostCents: number; maxMinutes: number },
    model: RunModel,
    fast: RunModel,
    web: boolean,
    /** A run on Auto: every other model its routing table names, so the token serves them too. */
    routed: readonly RunModel[] = [],
  ): Promise<CloudRunToken> {
    const state = await this.state();
    if (!state.on) {
      const row = await this.cloud.link();
      throw row && row.status !== 'revoked' && row.status !== 'key_refused'
        ? new AppError('service_off', CLOUD_MODEL_MESSAGES.serviceOff, 403)
        : conflict(CLOUD_MODEL_MESSAGES.notLinked);
    }
    const models = [...new Set([model.id, fast.id, ...routed.map((other) => other.id)])];
    const body = {
      workspaceId: run.workspaceId,
      runId: run.id,
      models,
      maxCostCents: Math.max(1, Math.ceil(run.maxCostCents)),
      expiresAt: tokenExpiry(run.maxMinutes).toISOString(),
      web,
      // Hosted names the run's starter, the payer on Free (contracts/plans-and-billing.md, "Hosted sends who"); a self-hosted server never sends a person.
      ...(this.cloud.mode === 'hosted' && run.startedBy ? { userId: run.startedBy } : {}),
    };
    const minted = await this.mintFor(run.workspaceId, body);
    const baseUrl = minted.baseUrls?.[model.provider as CloudModelProvider];
    if (typeof minted.token !== 'string' || typeof baseUrl !== 'string') {
      await this.revoke(minted.id).catch(() => undefined);
      throw unavailable(CLOUD_MODEL_MESSAGES.unreachable);
    }
    const before: Array<{ token_id: string }> = await this.db.query(`SELECT "token_id" FROM "cloud_model_tokens" WHERE "run_id" = $1 AND "revoked_at" IS NULL`, [run.id]);
    await this.db.query(
      `INSERT INTO "cloud_model_tokens" ("run_id", "token_id", "expires_at") VALUES ($1, $2, $3)
       ON CONFLICT ("run_id") DO UPDATE SET "token_id" = EXCLUDED."token_id", "expires_at" = EXCLUDED."expires_at", "revoked_at" = NULL`,
      [run.id, minted.id, new Date(minted.expiresAt ?? body.expiresAt)],
    );
    for (const old of before) {
      if (old.token_id !== minted.id) await this.revoke(old.token_id).catch((error: unknown) => this.logger.warn(`Run ${run.id}: its earlier model token wasn't revoked: ${String(error)}`));
    }
    // The cloud clamps the token's limit to what the plan has left: the gateway then refuses a call past it with the plan's
    // words (plan_limit), so the run's own limit stays as it is, and this is only said.
    const maxCostCents = mintedLimit(minted, body.maxCostCents);
    if (maxCostCents < body.maxCostCents) this.logger.log(`Run ${run.id}: the plan has ${maxCostCents}¢ of cloud models left, below the run's ${body.maxCostCents}¢`);
    return { apiKey: minted.token, baseUrl: baseUrl.replace(/\/+$/, ''), maxCostCents, baseUrls: { ...minted.baseUrls } };
  }

  /**
   * A token for one search answer (contracts/search.md, "The model"): its model alone, its worst
   * case as its limit, 10 minutes, no web, the answer's id as `runId`. Kept nowhere but the caller's
   * memory: `revokeToken` stops it when the answer ends, and it expires on its own otherwise.
   */
  async forAnswer(answer: { id: string; workspaceId: string; userId: string }, model: RunModel, maxCostCents: number): Promise<{ apiKey: string; baseUrl: string; tokenId: string }> {
    const state = await this.state();
    if (!state.on) throw conflict(CLOUD_MODEL_MESSAGES.notLinked);
    const body = {
      workspaceId: answer.workspaceId,
      runId: answer.id,
      models: [model.id],
      maxCostCents: Math.max(1, Math.ceil(maxCostCents)),
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      web: false,
      ...(this.cloud.mode === 'hosted' ? { userId: answer.userId } : {}),
    };
    const minted = await this.mintFor(answer.workspaceId, body);
    const baseUrl = minted.baseUrls?.[model.provider as CloudModelProvider];
    if (typeof minted.token !== 'string' || typeof baseUrl !== 'string') {
      await this.revoke(minted.id).catch(() => undefined);
      throw unavailable(CLOUD_MODEL_MESSAGES.unreachable);
    }
    return { apiKey: minted.token, baseUrl: baseUrl.replace(/\/+$/, ''), tokenId: minted.id };
  }

  /**
   * A token for one generate_image call (contracts/model-routing.md, "Images"), as an answer's: the
   * image models it may try, its worst case as its limit (the gateway reserves all of it), 10
   * minutes, no web, the call's id as `runId`; and the gateway's Google address. `revokeToken` stops
   * it when the call ends. A cloud that serves no image address answers `unavailable`.
   */
  async forImage(call: { id: string; workspaceId: string; userId: string }, models: readonly string[], maxCostCents: number): Promise<{ apiKey: string; baseUrl: string; tokenId: string }> {
    const state = await this.state();
    if (!state.on) throw conflict(CLOUD_IMAGE_MESSAGES.notLinked);
    const body = {
      workspaceId: call.workspaceId,
      runId: call.id,
      models: [...new Set(models)],
      maxCostCents: Math.max(1, Math.ceil(maxCostCents)),
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      web: false,
      ...(this.cloud.mode === 'hosted' ? { userId: call.userId } : {}),
    };
    const minted = await this.mintFor(call.workspaceId, body, CLOUD_IMAGE_MESSAGES);
    const baseUrl = minted.baseUrls?.google;
    if (typeof minted.token !== 'string' || typeof baseUrl !== 'string') {
      await this.revoke(minted.id).catch(() => undefined);
      throw unavailable(CLOUD_IMAGE_MESSAGES.unreachable);
    }
    // The cloud clamps the token's limit to what the plan has left. An image's worst case is reserved in full, so a smaller
    // limit could only be refused at the gateway, in a run's words: refused here, in the plan's.
    const limit = mintedLimit(minted, body.maxCostCents);
    if (limit < body.maxCostCents) {
      await this.revoke(minted.id).catch(() => undefined);
      throw new AppError('plan_limit', imageShortMessage(body.maxCostCents, limit), 403, { service: 'models', maxCostCents: limit });
    }
    return { apiKey: minted.token, baseUrl: baseUrl.replace(/\/+$/, ''), tokenId: minted.id };
  }

  /**
   * A token for one dictated recording (contracts/product-api.md, "Dictation"), as an image's: the
   * transcription model alone, its worst case as its limit (the gateway reserves all of it), 10
   * minutes, no web, the recording's id as `runId`; and the gateway's OpenAI address, where it
   * serves `/audio/transcriptions`. `revokeToken` stops it when the call ends.
   */
  async forTranscription(call: { id: string; workspaceId: string; userId: string }, model: string, maxCostCents: number): Promise<{ apiKey: string; baseUrl: string; tokenId: string }> {
    const state = await this.state();
    if (!state.on) throw conflict(CLOUD_DICTATION_MESSAGES.notLinked);
    const body = {
      workspaceId: call.workspaceId,
      runId: call.id,
      models: [model],
      maxCostCents: Math.max(1, Math.ceil(maxCostCents)),
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      web: false,
      ...(this.cloud.mode === 'hosted' ? { userId: call.userId } : {}),
    };
    const minted = await this.mintFor(call.workspaceId, body, CLOUD_DICTATION_MESSAGES);
    const baseUrl = minted.baseUrls?.openai;
    if (typeof minted.token !== 'string' || typeof baseUrl !== 'string') {
      await this.revoke(minted.id).catch(() => undefined);
      throw unavailable(CLOUD_DICTATION_MESSAGES.unreachable);
    }
    // The gateway reserves the recording's worst case in full: a smaller limit could only be refused there.
    const limit = mintedLimit(minted, body.maxCostCents);
    if (limit < body.maxCostCents) {
      await this.revoke(minted.id).catch(() => undefined);
      throw new AppError('plan_limit', "There isn't enough left in this plan to transcribe a recording right now. An owner or admin can add an OpenAI key in Settings › Models.", 403, {
        service: 'models',
        maxCostCents: limit,
      });
    }
    return { apiKey: minted.token, baseUrl: baseUrl.replace(/\/+$/, ''), tokenId: minted.id };
  }

  /** Stops a token at the cloud. Safe to repeat; a token the cloud no longer has is gone already. */
  async revokeToken(tokenId: string): Promise<void> {
    await this.revoke(tokenId);
  }

  /** One mint for the workspace: registered first, once more if the cloud lost it, refusals in the contract's words (an image's, `words`). */
  private async mintFor(workspaceId: string, body: Record<string, unknown>, words: RefusalWords = CLOUD_MODEL_MESSAGES): Promise<MintedModelToken> {
    try {
      await this.cloud.ensureWorkspace(workspaceId);
      return await this.mint(body);
    } catch (error) {
      // The cloud lost the workspace: register it and ask once more (nothing was minted).
      if (error instanceof CloudError && error.status === 404 && error.details?.workspace === 'not_registered') {
        try {
          await this.cloud.ensureWorkspace(workspaceId, true);
          return await this.mint(body);
        } catch (again) {
          throw this.refusal(again, await this.onFree(workspaceId), words);
        }
      }
      throw this.refusal(error, await this.onFree(workspaceId), words);
    }
  }

  /**
   * The run ended: its token stops at the cloud (`DELETE /v1/models/tokens/:id`). Safe to repeat;
   * throws only while the cloud can't be reached, so the run-ended listener tries again.
   */
  async endRun(runId: string): Promise<void> {
    const rows: Array<{ token_id: string }> = await this.db.query(`SELECT "token_id" FROM "cloud_model_tokens" WHERE "run_id" = $1 AND "revoked_at" IS NULL`, [runId]);
    const row = rows[0];
    if (!row) return;
    try {
      await this.revoke(row.token_id);
    } catch (error) {
      if (error instanceof CloudError && (error.status === 0 || error.status >= 500)) throw error;
      // Gone already, or the link is: the token works no more either way.
    }
    await this.db.query(`UPDATE "cloud_model_tokens" SET "revoked_at" = now() WHERE "run_id" = $1 AND "token_id" = $2`, [runId, row.token_id]);
  }

  /**
   * One mint, never retried on its own: the cloud shows a token once, and an `Idempotency-Key`
   * doesn't replay it.
   */
  private async mint(body: Record<string, unknown>): Promise<MintedModelToken> {
    const { body: minted } = await this.cloud.client.request<MintedModelToken>({ method: 'POST', path: '/v1/models/tokens', body, idempotencyKey: `of-model-token-${randomUUID()}` });
    return minted;
  }

  private async revoke(tokenId: string): Promise<void> {
    try {
      await this.cloud.client.request({ method: 'DELETE', path: `/v1/models/tokens/${encodeURIComponent(tokenId)}`, idempotencyKey: `of-model-token-revoke-${randomUUID()}` });
    } catch (error) {
      if (error instanceof CloudError && error.status === 404) return;
      throw error;
    }
  }

  /** A refused mint as the API's error, in the contract's words. */
  /** Whether a hosted workspace is on Free, as billing last said (`workspace_plans`): its refusals say to upgrade, not to buy credit. */
  private async onFree(workspaceId: string): Promise<boolean> {
    if (this.cloud.mode !== 'hosted') return false;
    const rows: Array<{ plan_id: string }> = await this.db.query(`SELECT "plan_id" FROM "workspace_plans" WHERE "workspace_id" = $1`, [workspaceId]).catch(() => []);
    return rows[0]?.plan_id === 'free';
  }

  private refusal(error: unknown, free = false, words: RefusalWords = CLOUD_MODEL_MESSAGES): Error {
    if (!(error instanceof CloudError)) return error instanceof Error ? error : new Error(String(error));
    if (error.status === 0 || error.status >= 500) return unavailable(words.unreachable);
    if (error.code === 'plan_limit') {
      // Whose limit (a person's own, a hosted workspace's plan or its share of the day, the deployment's day, or this
      // server's account's), in the words for the plan the cloud is on: credit and upgrades only once billing is.
      const message = planLimitMessage(readPlanLimit(error.details), { hosted: this.cloud.mode === 'hosted', free });
      return new AppError('plan_limit', message, 403, { service: 'models', ...(error.details ?? {}) });
    }
    if (error.code === 'service_off') return new AppError('service_off', words.serviceOff, 403);
    if (error.status === 401 || error.code === 'not_linked' || error.code === 'server_mismatch') return conflict(words.notLinked);
    if (error.status === 426) return new AppError('upgrade_required', error.message, 503);
    if (error.status === 400) return invalid(error.message);
    return unavailable(words.unreachable);
  }
}
