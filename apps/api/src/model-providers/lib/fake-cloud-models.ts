// Otterflo Cloud's models service in memory, mounted on the fake cloud (`OTTERFLO_CLOUD=fake`;
// refused in production): the model list and run tokens (contracts/cloud-services.md, "How a run
// uses it"), answered at the wire, so the real client code runs against it. No model is ever
// called here: the gateway's address it gives is the seed's (the scripted model, in development),
// else an address that goes nowhere. Framework-free.
import { randomBytes } from 'node:crypto';
import type { FakeAnswer, FakeCloud, FakeInstance, FakeRequest } from '../../cloud/lib/fake-cloud.js';
import { FakeError } from '../../cloud/lib/fake-cloud.js';
import type { CloudImageModel, CloudModel, CloudTranscriptionModel } from './cloud-models.js';

/** The fake's models: the cloud's catalog, its rates and long-context tiers included, as its list sends them. */
export const FAKE_CLOUD_MODELS: CloudModel[] = [
  { id: 'claude-sonnet-5-5', provider: 'anthropic', name: 'Claude Sonnet 5.5', fast: false, default: true, prices: { input: 2, output: 10, cachedInput: 0.1, cacheWrite: 2.5, longContext: null } },
  { id: 'claude-opus-5-5', provider: 'anthropic', name: 'Claude Opus 5.5', fast: false, default: false, prices: { input: 4, output: 20, cachedInput: 0.2, cacheWrite: 5, longContext: null } },
  {
    id: 'claude-haiku-5-5',
    provider: 'anthropic',
    name: 'Claude Haiku 5.5',
    fast: true,
    default: false,
    prices: { input: 0.1, output: 0.5, cachedInput: 0.01, cacheWrite: 0.125, longContext: { over: 100_000, input: 0.5, output: 2.5, cachedInput: 0.05, cacheWrite: 0.625 } },
  },
  {
    id: 'gpt-6.2-sol',
    provider: 'openai',
    name: 'GPT-6.2 Sol',
    fast: false,
    default: false,
    prices: { input: 2, output: 10, cachedInput: 0.1, cacheWrite: null, longContext: { over: 272_000, input: 4, output: 15, cachedInput: 0.2, cacheWrite: null } },
  },
  {
    id: 'gpt-6-luna',
    provider: 'openai',
    name: 'GPT-6 Luna',
    fast: true,
    default: false,
    prices: { input: 0.1, output: 0.5, cachedInput: 0.01, cacheWrite: null, longContext: { over: 272_000, input: 0.2, output: 0.75, cachedInput: 0.02, cacheWrite: null } },
  },
];

/** The fake's image models, as the cloud lists them (`images`): Google's, at Google's own rates. */
export const FAKE_CLOUD_IMAGE_MODELS: CloudImageModel[] = [
  {
    id: 'gemini-nano-banana-3',
    provider: 'google',
    name: 'Nano Banana 3',
    prices: { input: 1.5, output: 7.5, imageOutput: 30 },
    imageTokens: { '1K': 1120, '2K': 1680, '4K': 3780 },
    maxOutputTokens: 65_536,
  },
  {
    id: 'gemini-nano-banana-2.1',
    provider: 'google',
    name: 'Nano Banana 2.1',
    prices: { input: 1.5, output: 7.5, imageOutput: 30 },
    imageTokens: { '1K': 1120, '2K': 1680, '4K': 3780 },
    maxOutputTokens: 32_768,
  },
];

/** The fake's transcription model, as the cloud lists it (`transcription`): the cloud's own dictation, at its dearest rate. */
export const FAKE_CLOUD_TRANSCRIPTION_MODELS: CloudTranscriptionModel[] = [{ id: 'otterflo-dictation', provider: 'otterflo', name: 'Otterflo Cloud dictation', prices: { perMinute: 0.0045 } }];

/** Where the fake's tokens send runs when no seed says: nowhere a runner can reach. */
export const FAKE_GATEWAY_URL = 'https://models.fake.invalid';

/** `OTTERFLO_CLOUD_FAKE_SEED`'s `cloud.models`. */
export interface FakeCloudModelsSeed {
  /** The gateway's base: `<gatewayUrl>/anthropic`, `<gatewayUrl>/openai/v1` and `<gatewayUrl>/google`. */
  gatewayUrl?: string;
  models?: CloudModel[];
  /** The image models it lists; `[]` for a cloud from before them. */
  images?: CloudImageModel[];
  /** The transcription models it lists; `[]` for a cloud from before them. */
  transcription?: CloudTranscriptionModel[];
}

export interface FakeModelToken {
  id: string;
  token: string;
  instanceId: string;
  workspaceId: string;
  runId: string;
  models: string[];
  maxCostCents: number;
  expiresAt: string;
  /** The run may use the provider's web tools (its webfetch rule is Allowed). */
  web: boolean;
  revoked: boolean;
}

/**
 * A refusal the fake's mint answers, as the cloud's limits would (contracts/plans-and-billing.md, "The alpha's spend
 * guard"): whose limit (`scope`) and the deployment's plan (`mode`, `alpha` unless said), for every mint or only one
 * workspace's or one person's.
 */
export interface FakeModelsRefusal {
  scope: 'payer' | 'person' | 'share' | 'deployment';
  workspaceId?: string;
  userId?: string;
  mode?: 'alpha' | 'billing' | 'development';
}

const MODEL_TOKEN_ID = /^mtk_[0-9a-hjkmnp-tv-z]{26}$/;
const ulid = (): string => [...randomBytes(26)].map((byte) => '0123456789abcdefghjkmnpqrstvwxyz'[byte % 32]).join('');
const base62 = (n: number): string => [...randomBytes(n)].map((byte) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[byte % 62]).join('');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class FakeCloudModels {
  /** Every token minted, by id: tests read them (never shown anywhere else). */
  readonly tokens = new Map<string, FakeModelToken>();
  /** The refusals mints answer now, first match wins (`refuse`). */
  readonly refusals: FakeModelsRefusal[] = [];
  models: CloudModel[];
  images: CloudImageModel[];
  transcription: CloudTranscriptionModel[];
  readonly gatewayUrl: string;

  constructor(
    private readonly cloud: FakeCloud,
    seed: FakeCloudModelsSeed = {},
  ) {
    this.models = seed.models?.length ? seed.models : FAKE_CLOUD_MODELS;
    this.images = seed.images ?? FAKE_CLOUD_IMAGE_MODELS;
    this.transcription = seed.transcription ?? FAKE_CLOUD_TRANSCRIPTION_MODELS;
    this.gatewayUrl = (seed.gatewayUrl ?? FAKE_GATEWAY_URL).replace(/\/+$/, '');
  }

  /** Mounts the models routes on the fake cloud. */
  attach(): void {
    this.cloud.mount(['/v1/models'], (request) => this.handle(request), { service: 'models', workspace: false });
    this.cloud.onUnlink((instance) => {
      for (const token of this.tokens.values()) if (token.instanceId === instance.id) token.revoked = true;
    });
  }

  /** Forgets every token and refusal: between test files. */
  reset(): void {
    this.tokens.clear();
    this.refusals.length = 0;
  }

  /** Mints matching it answer `plan_limit` with its scope and plan, until `reset`. */
  refuse(refusal: FakeModelsRefusal): void {
    this.refusals.push(refusal);
  }

  /** The account's allowance for the month is used up (or not): `plan_limit` on new tokens. */
  setAllowanceUsedUp(instanceId: string, usedUp: boolean): void {
    const instance = this.cloud.instances.get(instanceId);
    if (!instance) return;
    instance.services.models.state = usedUp ? 'plan_limit' : 'ok';
  }

  private async handle(request: FakeRequest): Promise<FakeAnswer | null> {
    const { method, path, instance } = request;
    if (path === '/v1/models' && method === 'GET') {
      const defaultModel = this.models.find((m) => m.default) ?? this.models[0];
      const fast = defaultModel ? this.models.find((m) => m.fast && m.provider === defaultModel.provider) : undefined;
      return { status: 200, body: { models: this.models, fastModel: fast?.id ?? null, images: this.images, transcription: this.transcription } };
    }
    if (path === '/v1/models/tokens' && method === 'POST') return this.mint(instance, request.body);
    const one = /^\/v1\/models\/tokens\/([^/]+)$/.exec(path);
    if (one && method === 'DELETE') {
      const token = MODEL_TOKEN_ID.test(one[1]!) ? this.tokens.get(one[1]!) : undefined;
      if (!token || token.instanceId !== instance.id) throw new FakeError(404, 'not_found', 'No such model token.');
      token.revoked = true;
      return { status: 204 };
    }
    return null;
  }

  private mint(instance: FakeInstance, body: Record<string, unknown>): FakeAnswer {
    const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId : '';
    const runId = typeof body.runId === 'string' ? body.runId : '';
    const models = Array.isArray(body.models) ? [...new Set(body.models.filter((m): m is string => typeof m === 'string'))] : [];
    const maxCostCents = body.maxCostCents;
    const expiresAt = typeof body.expiresAt === 'string' ? Date.parse(body.expiresAt) : Number.NaN;
    if (!UUID.test(workspaceId) || !UUID.test(runId) || !models.length || models.length > 8 || typeof maxCostCents !== 'number' || !Number.isInteger(maxCostCents) || maxCostCents < 1) {
      throw new FakeError(400, 'invalid', 'workspaceId, runId, models and maxCostCents are required.');
    }
    // Hosted names the run's starter, the payer on Free (contracts/plans-and-billing.md, "Hosted sends who"); a self-hosted server's is ignored.
    if (instance.kind === 'hosted' && (typeof body.userId !== 'string' || !body.userId)) throw new FakeError(400, 'invalid', 'userId: hosted names the run’s starter.');
    if (!instance.workspaces.has(workspaceId)) throw new FakeError(404, 'not_found', 'This workspace isn’t registered with Otterflo Cloud.', { workspace: 'not_registered' });
    const unknown = models.filter((id) => !this.models.some((m) => m.id === id) && !this.images.some((m) => m.id === id) && !this.transcription.some((m) => m.id === id));
    if (unknown.length) throw new FakeError(400, 'invalid', `Otterflo Cloud doesn't serve ${unknown.join(', ')}.`, { models: unknown });
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) throw new FakeError(400, 'invalid', 'expiresAt must be in the future.');
    if (expiresAt - Date.now() > 8 * 86_400_000) throw new FakeError(400, 'invalid', 'expiresAt must be at most 8 days away.');
    const usage = instance.usage;
    const userId = typeof body.userId === 'string' ? body.userId : null;
    const refusal = this.refusals.find((rule) => (!rule.workspaceId || rule.workspaceId === workspaceId) && (!rule.userId || rule.userId === userId));
    if (refusal) {
      const now = new Date();
      const day = refusal.scope === 'share' || refusal.scope === 'deployment';
      const resetsAt = day ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
      throw new FakeError(403, 'plan_limit', 'The fake cloud refused this run its models.', {
        service: 'models',
        meter: 'cost_micros',
        limit: 10_000_000,
        used: 10_000_000,
        resetsAt: resetsAt.toISOString(),
        manageUrl: 'https://app.otterflo.com/billing',
        scope: refusal.scope,
        mode: refusal.mode ?? 'alpha',
      });
    }
    if (instance.services.models.state === 'plan_limit' || (usage.allowanceLimit !== null && usage.allowanceUsed >= usage.allowanceLimit)) {
      const now = new Date();
      throw new FakeError(
        403,
        'plan_limit',
        "This month's Otterflo Cloud model allowance is used up. A server admin can change the plan on app.otterflo.com, or add a model provider of the workspace's own.",
        {
          service: 'models',
          meter: 'cost_micros',
          limit: usage.allowanceLimit,
          used: usage.allowanceUsed,
          resetsAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString(),
          manageUrl: 'https://app.otterflo.com/billing',
        },
      );
    }
    // As the cloud does: the token's limit is at most what the plan has left (micro-dollars; a cent is 10,000).
    const left = usage.allowanceLimit === null ? null : Math.floor((usage.allowanceLimit - usage.allowanceUsed) / 10_000);
    const clamped = left === null ? maxCostCents : Math.min(maxCostCents, left);
    if (clamped < 1) throw new FakeError(403, 'plan_limit', "This month's Otterflo Cloud model allowance is used up.", { service: 'models', meter: 'cost_micros' });
    const token: FakeModelToken = {
      id: `mtk_${ulid()}`,
      token: `ofcm_${base62(40)}`,
      instanceId: instance.id,
      workspaceId,
      runId,
      models,
      maxCostCents: clamped,
      expiresAt: new Date(expiresAt).toISOString(),
      web: body.web === true,
      revoked: false,
    };
    this.tokens.set(token.id, token);
    return {
      status: 201,
      body: {
        id: token.id,
        token: token.token,
        expiresAt: token.expiresAt,
        maxCostCents: token.maxCostCents,
        baseUrls: { anthropic: `${this.gatewayUrl}/anthropic`, openai: `${this.gatewayUrl}/openai/v1`, google: `${this.gatewayUrl}/google` },
      },
    };
  }
}
