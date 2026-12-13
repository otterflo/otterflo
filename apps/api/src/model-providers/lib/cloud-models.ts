// Otterflo Cloud models (contracts/cloud-services.md, "Models: the model gateway";
// contracts/agent-runs.md, "Model resolution and included models"): the cloud's model list as the
// server reads it, which model a cloud run's quick calls use, the prices runs count with, and the
// words people see when the cloud refuses. Framework-free.
import { type PlanLimitDetails, resetsOn } from '../../cloud/lib/plan-limits.js';
import type { RunModel } from '../../runs/lib/run-types.js';
import type { CustomPrice } from '../../spend/lib/prices.js';
import { SMALL_MODELS } from './model-catalog.js';

/** The id of the model providers list's read-only Otterflo Cloud row, and `model.providerId` of a cloud run. */
export const CLOUD_PROVIDER_ID = 'cloud';

/** The providers the gateway serves, by the API the runner's model proxy speaks to each. */
export const CLOUD_MODEL_PROVIDERS = ['anthropic', 'openai'] as const;
export type CloudModelProvider = (typeof CLOUD_MODEL_PROVIDERS)[number];

/** A cloud model's long-context tier: a call whose input is over `over` tokens counts at these rates, the whole call. */
export interface CloudLongContext {
  over: number;
  input: number;
  output: number;
  cachedInput: number | null;
  cacheWrite: number | null;
}

/**
 * One model of `GET /v1/models`. Prices are US dollars per million tokens, set by the cloud: what its
 * model gateway counts a call with, the long-context tier included, so a cloud run counts the same.
 */
export interface CloudModel {
  id: string;
  provider: CloudModelProvider;
  name: string;
  fast: boolean;
  default: boolean;
  prices: { input: number; output: number; cachedInput: number | null; cacheWrite: number | null; longContext: CloudLongContext | null };
}

/**
 * One image model of `GET /v1/models`'s `images` (contracts/model-routing.md, "Images"): for
 * generate_image only, never a run's model. Prices are US dollars per million tokens: input, text
 * and thinking output, and the image's own tokens, as the gateway counts them.
 */
export interface CloudImageModel {
  id: string;
  provider: 'google';
  name: string;
  prices: { input: number; output: number; imageOutput: number };
  imageTokens: { '1K': number; '2K': number; '4K': number };
  maxOutputTokens: number;
}

/**
 * One transcription model of `GET /v1/models`'s `transcription` (contracts/product-api.md,
 * "Dictation"): for dictation only, never a run's model. Priced in US dollars per minute of audio,
 * at most what the gateway counts the call at. `otterflo`: the cloud's own dictation, whichever
 * engine it uses.
 */
export interface CloudTranscriptionModel {
  id: string;
  provider: 'otterflo' | 'openai';
  name: string;
  prices: { perMinute: number };
}

export interface CloudModelList {
  models: CloudModel[];
  /** The default model's provider's fast model. */
  fastModel: string | null;
  /** The image models the cloud serves; none from a cloud before them. */
  images?: CloudImageModel[];
  /** The transcription models the cloud serves (dictation); none from a cloud before them. */
  transcription?: CloudTranscriptionModel[];
}

/** `POST /v1/models/tokens`'s answer: the token is shown once. */
export interface MintedModelToken {
  id: string;
  token: string;
  expiresAt: string;
  /** `google`: the gateway's address for image calls, from clouds that serve image models. */
  baseUrls: Record<CloudModelProvider, string> & { google?: string };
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

const price = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const tokens = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0;
const priceOrNull = (value: unknown): number | null => (typeof value === 'number' ? value : null);

/**
 * A model's long-context tier as the cloud sent it: null when it has none (null, or left out by a
 * cloud from before tiers), undefined when it is there but broken.
 */
function readLongContext(value: unknown): CloudLongContext | null | undefined {
  if (value === undefined || value === null) return null;
  const tier = value as Partial<CloudLongContext>;
  if (typeof value !== 'object' || !tokens(tier.over) || !price(tier.input) || !price(tier.output)) return undefined;
  if (tier.cachedInput != null && !price(tier.cachedInput)) return undefined;
  return { over: tier.over, input: tier.input, output: tier.output, cachedInput: priceOrNull(tier.cachedInput), cacheWrite: priceOrNull(tier.cacheWrite) };
}

/**
 * The list as the cloud sent it, keeping only well-formed models of providers the gateway serves. A
 * model whose long-context tier is broken is left out with the rest: counted without it, its long
 * calls would count lower than the gateway charges them.
 */
export function readModelList(body: unknown): CloudModelList {
  const raw = body as { models?: unknown; fastModel?: unknown } | null;
  const models: CloudModel[] = [];
  for (const entry of Array.isArray(raw?.models) ? raw.models : []) {
    const m = entry as Partial<CloudModel> | null;
    if (!m || typeof m.id !== 'string' || !(CLOUD_MODEL_PROVIDERS as readonly string[]).includes(String(m.provider))) continue;
    const prices = (m.prices ?? {}) as Partial<Record<keyof CloudModel['prices'], unknown>>;
    if (typeof prices.input !== 'number' || typeof prices.output !== 'number') continue;
    const longContext = readLongContext(prices.longContext);
    if (longContext === undefined) continue;
    models.push({
      id: m.id,
      provider: m.provider as CloudModelProvider,
      name: typeof m.name === 'string' && m.name ? m.name : m.id,
      fast: m.fast === true,
      default: m.default === true,
      prices: {
        input: prices.input,
        output: prices.output,
        cachedInput: priceOrNull(prices.cachedInput),
        cacheWrite: priceOrNull(prices.cacheWrite),
        longContext,
      },
    });
  }
  const rest = body as { images?: unknown; transcription?: unknown } | null;
  return { models, fastModel: typeof raw?.fastModel === 'string' ? raw.fastModel : null, images: readImageModels(rest?.images), transcription: readTranscriptionModels(rest?.transcription) };
}

/** The list's image models, keeping only well-formed ones with every price and size. */
export function readImageModels(value: unknown): CloudImageModel[] {
  const images: CloudImageModel[] = [];
  for (const entry of Array.isArray(value) ? value : []) {
    const m = entry as Partial<CloudImageModel> | null;
    if (!m || typeof m.id !== 'string' || !m.id || m.provider !== 'google') continue;
    const prices = (m.prices ?? {}) as Partial<CloudImageModel['prices']>;
    const sizes = (m.imageTokens ?? {}) as Partial<CloudImageModel['imageTokens']>;
    if (!price(prices.input) || !price(prices.output) || !price(prices.imageOutput)) continue;
    if (!tokens(sizes['1K']) || !tokens(sizes['2K']) || !tokens(sizes['4K']) || !tokens(m.maxOutputTokens)) continue;
    images.push({
      id: m.id,
      provider: 'google',
      name: typeof m.name === 'string' && m.name ? m.name : m.id,
      prices: { input: prices.input, output: prices.output, imageOutput: prices.imageOutput },
      imageTokens: { '1K': sizes['1K'], '2K': sizes['2K'], '4K': sizes['4K'] },
      maxOutputTokens: m.maxOutputTokens,
    });
  }
  return images;
}

/** The list's transcription models, keeping only well-formed ones with a price. */
export function readTranscriptionModels(value: unknown): CloudTranscriptionModel[] {
  const found: CloudTranscriptionModel[] = [];
  for (const entry of Array.isArray(value) ? value : []) {
    const m = entry as Partial<CloudTranscriptionModel> | null;
    if (!m || typeof m.id !== 'string' || !m.id || (m.provider !== 'otterflo' && m.provider !== 'openai')) continue;
    const prices = (m.prices ?? {}) as Partial<CloudTranscriptionModel['prices']>;
    if (!price(prices.perMinute)) continue;
    found.push({ id: m.id, provider: m.provider, name: typeof m.name === 'string' && m.name ? m.name : m.id, prices: { perMinute: prices.perMinute } });
  }
  return found;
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

/**
 * The cloud's prices for a provider's models, as a run's context carries them (`model.prices`), each
 * with its long-context tier where it has one: the runner counts a call over the tier's threshold at
 * the tier's rates, as the gateway does. A cache write's price isn't carried: the runner and the
 * gateway both count writes at the price file's multiples of the input price.
 */
export function cloudPrices(list: CloudModelList, provider?: string): CustomPrice[] {
  return list.models
    .filter((m) => !provider || m.provider === provider)
    .map((m) => {
      const tier = m.prices.longContext;
      const price: CustomPrice = { model: m.id, input: m.prices.input, output: m.prices.output, cachedInput: m.prices.cachedInput };
      if (tier) price.longContext = { over: tier.over, input: tier.input, output: tier.output, cachedInput: tier.cachedInput };
      return price;
    });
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
  /**
   * A self-hosted server's account has used its included AI, and its credit (contracts/plans-and-billing.md, "At each
   * limit"). The paid plans' words: only when the cloud says billing is on (`mode: billing`); before, planLimitMessage's.
   */
  planLimit:
    "This server's Otterflo account has used its included AI for this period. A server admin can add AI credit or change the plan on app.otterflo.com, or an owner or admin can add a model provider of the workspace's own.",
  /** Hosted: the workspace's own plan's included AI is used up, and its credit ("At each limit"). Billing only, as above. */
  planLimitWorkspace: "This workspace's included AI for this period is used up. Add AI credit, or use a model provider of the workspace's own.",
  /** Hosted Free: no credit to buy; upgrading is the way on. Billing only, as above. */
  planLimitFree: "This workspace's included AI for this period is used up. Upgrade to Pro for more, or use a model provider of the workspace's own.",
  /** The whole deployment's daily cap on Otterflo Cloud's models (`details.scope: deployment`): back the next UTC day. */
  dailyCap: "Otterflo's included AI has reached today's limit for everyone. It resets at midnight UTC, or add your own model key in Settings › Models.",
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

/**
 * The same, for an image (generate_image, contracts/model-routing.md, "Images"): no run stops over an image, so none
 * of them speaks of one.
 */
export const CLOUD_IMAGE_MESSAGES = {
  unreachable: "Otterflo Cloud's models can't be reached right now. Try again in a few minutes.",
  serviceOff:
    "Otterflo Cloud's models are off on this server, so no image can be made with them. A server admin can turn them on in Settings › Otterflo Cloud, or an owner or admin can add a Google key in Settings › Models.",
  notLinked:
    "This server isn't linked to Otterflo Cloud any more, so no image can be made with its models. An owner or admin can add a Google key in Settings › Models, or a server admin can link the server again.",
} as const;

/** The same, for dictation (contracts/product-api.md, "Dictation"): a recording, never a run. */
export const CLOUD_DICTATION_MESSAGES = {
  unreachable: "Otterflo Cloud's dictation can't be reached right now. Try again in a few minutes.",
  serviceOff:
    "Otterflo Cloud's models are off on this server, so recordings can't be transcribed with them. A server admin can turn them on in Settings › Otterflo Cloud, or an owner or admin can add an OpenAI key in Settings › Models.",
  notLinked:
    "This server isn't linked to Otterflo Cloud any more, so recordings can't be transcribed with its models. An owner or admin can add an OpenAI key in Settings › Models, or a server admin can link the server again.",
} as const;

/** The words a refused mint is said in: a run's (CLOUD_MODEL_MESSAGES) or an image's (CLOUD_IMAGE_MESSAGES). */
export type RefusalWords = { unreachable: string; serviceOff: string; notLinked: string };

/** The plan's words when what it has left can't cover an image's worst case, held in full before the call. */
export function imageShortMessage(neededCents: number, leftCents: number): string {
  const money = (cents: number) => `$${(Math.max(0, cents) / 100).toFixed(2)}`;
  return `There isn't enough left in this plan for an image: one could cost up to ${money(neededCents)}, and ${money(leftCents)} is left. An owner or admin can add a Google key in Settings › Models.`;
}

const OWN_KEY = 'add your own model key in Settings › Models.';

/**
 * The words for a refused run on Otterflo Cloud's models (contracts/plans-and-billing.md, "The alpha's spend guard",
 * "Words"; the gateway says the same ones at a call). Before billing (`mode` anything but `billing`, said or not), nobody
 * can buy credit or upgrade, so they say what happened and when it resets. With billing on, the paid plans' words: a
 * hosted workspace's (Free's say to upgrade), or a linked server's account's.
 */
export function planLimitMessage(details: PlanLimitDetails, where: { hosted: boolean; free?: boolean }): string {
  if (details.mode === 'billing' && details.scope !== 'deployment') {
    if (!where.hosted) return CLOUD_MODEL_MESSAGES.planLimit;
    return where.free ? CLOUD_MODEL_MESSAGES.planLimitFree : CLOUD_MODEL_MESSAGES.planLimitWorkspace;
  }
  const whose = where.hosted ? 'This workspace has' : "This server's Otterflo account has";
  const on = details.resetsAt ? `on ${resetsOn(details.resetsAt)}` : 'on the 1st';
  switch (details.scope) {
    case 'person':
      return `You've used this month's included AI across your workspaces. It resets ${on}, or ${OWN_KEY}`;
    case 'share':
      return `${whose} used its share of today's included AI. It resets at midnight UTC, or ${OWN_KEY}`;
    case 'deployment':
      return CLOUD_MODEL_MESSAGES.dailyCap;
    default:
      return `${whose} used this month's included AI. It resets ${on}, or ${OWN_KEY}`;
  }
}
