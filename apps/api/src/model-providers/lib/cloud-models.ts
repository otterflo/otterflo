// Otterflo Cloud models (contracts/cloud-services.md, "Models: the model gateway";
// contracts/agent-runs.md, "Model resolution and included models"): the cloud's model list as the
// server reads it, which model a cloud run's quick calls use, the prices runs count with, and the
// words people see when the cloud refuses. Framework-free.
import type { RunModel } from '../../runs/lib/run-types.js';
import type { CustomPrice } from '../../spend/lib/prices.js';
import { SMALL_MODELS } from './model-catalog.js';

/** The id of the model providers list's read-only Otterflo Cloud row, and `model.providerId` of a cloud run. */
export const CLOUD_PROVIDER_ID = 'cloud';

/** The providers the gateway serves, by the API the runner's model proxy speaks to each. */
export const CLOUD_MODEL_PROVIDERS = ['anthropic', 'openai'] as const;
export type CloudModelProvider = (typeof CLOUD_MODEL_PROVIDERS)[number];

/** One model of `GET /v1/models`. Prices are US dollars per million tokens, set by the cloud. */
export interface CloudModel {
  id: string;
  provider: CloudModelProvider;
  name: string;
  fast: boolean;
  default: boolean;
  prices: { input: number; output: number; cachedInput: number | null; cacheWrite: number | null };
}

export interface CloudModelList {
  models: CloudModel[];
  /** The default model's provider's fast model. */
  fastModel: string | null;
}

/** `POST /v1/models/tokens`'s answer: the token is shown once. */
export interface MintedModelToken {
  id: string;
  token: string;
  expiresAt: string;
  baseUrls: Record<CloudModelProvider, string>;
  /**
   * The token's spending limit: the run's, or less when the plan had less left at the mint (the cloud clamps it). Absent
   * from clouds before 2026-11-30: the run's.
   */
  maxCostCents?: number;
}

/** The token's real limit: the cloud's when it sent a sound one, else what was asked. */
export function mintedLimit(minted: { maxCostCents?: unknown }, asked: number): number {
  const sent = minted.maxCostCents;
  return typeof sent === 'number' && Number.isInteger(sent) && sent >= 1 && sent <= asked ? sent : asked;
}

/** The list as the cloud sent it, keeping only well-formed models of providers the gateway serves. */
export function readModelList(body: unknown): CloudModelList {
  const raw = body as { models?: unknown; fastModel?: unknown } | null;
  const models: CloudModel[] = [];
  for (const entry of Array.isArray(raw?.models) ? raw.models : []) {
    const m = entry as Partial<CloudModel> | null;
    if (!m || typeof m.id !== 'string' || !(CLOUD_MODEL_PROVIDERS as readonly string[]).includes(String(m.provider))) continue;
    const prices = (m.prices ?? {}) as Partial<CloudModel['prices']>;
    if (typeof prices.input !== 'number' || typeof prices.output !== 'number') continue;
    models.push({
      id: m.id,
      provider: m.provider as CloudModelProvider,
      name: typeof m.name === 'string' && m.name ? m.name : m.id,
      fast: m.fast === true,
      default: m.default === true,
      prices: {
        input: prices.input,
        output: prices.output,
        cachedInput: typeof prices.cachedInput === 'number' ? prices.cachedInput : null,
        cacheWrite: typeof prices.cacheWrite === 'number' ? prices.cacheWrite : null,
      },
    });
  }
  return { models, fastModel: typeof raw?.fastModel === 'string' ? raw.fastModel : null };
}

const same = (a: RunModel, b: { provider: string; id: string }) => a.provider === b.provider && a.id === b.id;

/** Whether the cloud serves a model. */
export function cloudHas(list: CloudModelList, model: RunModel): boolean {
  return list.models.some((m) => same(model, m));
}

/** A new workspace's default model on Otterflo Cloud: the cloud's default, else its first. */
export function cloudDefault(list: CloudModelList): RunModel | null {
  const found = list.models.find((m) => m.default) ?? list.models[0];
  return found ? { provider: found.provider, id: found.id } : null;
}

/**
 * Where a cloud run's small, quick calls go ("Fast model"): the agent settings' fast model when it
 * is on the run's provider and the cloud serves it, else the cloud's fast model for that provider,
 * else the provider's small model when the cloud serves it, else the run's model. The run's token
 * names both, so the gateway takes both.
 */
export function cloudFastModel(list: CloudModelList, run: RunModel, settingsFast: RunModel | null): RunModel {
  if (settingsFast && settingsFast.provider === run.provider && cloudHas(list, settingsFast)) return { provider: settingsFast.provider, id: settingsFast.id };
  const fast = list.models.find((m) => m.fast && m.provider === run.provider);
  if (fast) return { provider: fast.provider, id: fast.id };
  const small = SMALL_MODELS[run.provider as CloudModelProvider];
  if (small && cloudHas(list, { provider: run.provider, id: small })) return { provider: run.provider, id: small };
  return { provider: run.provider, id: run.id };
}

/** The cloud's prices for a provider's models, as a run's context carries them (`model.prices`). */
export function cloudPrices(list: CloudModelList, provider?: string): CustomPrice[] {
  return list.models
    .filter((m) => !provider || m.provider === provider)
    .map((m) => ({ model: m.id, input: m.prices.input, output: m.prices.output, cachedInput: m.prices.cachedInput }));
}

/**
 * How long a run's token lives: the run's 24 hours plus its `maxMinutes`, as its MCP token does
 * (contracts/cloud-services.md, "How a run uses it", step 3).
 */
export function tokenExpiry(maxMinutes: number, now = Date.now()): Date {
  return new Date(now + (24 * 60 + maxMinutes) * 60_000);
}

/** What people read when Otterflo Cloud's models can't serve a run (contracts/cloud-services.md, "Models"). */
export const CLOUD_MODEL_MESSAGES = {
  /** A self-hosted server's account has used its included AI, and its credit (contracts/plans-and-billing.md, "At each limit"). */
  planLimit:
    "This server's Otterflo account has used its included AI for this period. A server admin can add AI credit or change the plan on app.otterflo.com, or an owner or admin can add a model provider of the workspace's own.",
  /** Hosted: the workspace's own plan's included AI is used up, and its credit ("At each limit"). */
  planLimitWorkspace: "This workspace's included AI for this period is used up. Add AI credit, or use a model provider of the workspace's own.",
  /** Hosted Free: no credit to buy; upgrading is the way on. */
  planLimitFree: "This workspace's included AI for this period is used up. Upgrade to Pro for more, or use a model provider of the workspace's own.",
  /** The whole deployment's daily cap on Otterflo Cloud's models (`details.scope: deployment`): back the next UTC day. */
  dailyCap:
    "Otterflo Cloud's models have reached today's limit for everyone. They're back at midnight UTC; an owner or admin can add a model provider of the workspace's own in Settings meanwhile.",
  /** At start: nothing is lost. */
  unreachableAtStart: "Otterflo Cloud's models can't be reached right now. Start the run again in a few minutes.",
  /** When the runner reads the run's context ("When it fails"). */
  unreachable: "Otterflo Cloud's models can't be reached right now. The run stopped; start it again in a few minutes.",
  serviceOff:
    "Otterflo Cloud's models are off on this server, so this run can't call its model. A server admin can turn them on in Settings › Otterflo Cloud, or an owner or admin can add a model provider of the workspace's own.",
  notLinked:
    "This server isn't linked to Otterflo Cloud any more, so this run can't call its model. An owner or admin can add a model provider of the workspace's own, or a server admin can link the server again.",
  emailUnverified: "Verify your email address to use Otterflo Cloud's models, or add your own model key in Settings.",
} as const;
