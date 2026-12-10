// Auto's decision model, from the deployment's environment (contracts/model-routing.md,
// "Classifier"). Framework-free. It never stops the API: a setting that is partial, unknown or
// invalid turns the classifier off with a warning, and Auto uses its built-in heuristic.
import type { Env } from '../../config/lib/env.js';
import { PRICED_MODELS } from '../../spend/lib/prices.js';

/** The protocol the runner's model proxy forwards for a decision model. */
export const CLASSIFIER_API = 'typesafe-system-one';

/**
 * The services that serve Jev over System One, by their API root (`<root>/systemone`): TypeSafe's
 * own, and OpenRouter's System One endpoint (its docs, read 2026-12-10).
 */
export const CLASSIFIER_BASE_URLS: Record<string, string> = {
  typesafe: 'https://api.typesafe.ai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
};
export const DEFAULT_CLASSIFIER_PROVIDER = 'typesafe';
/** Always the newest Jev. */
export const DEFAULT_CLASSIFIER_MODEL = 'jev-latest';

/** The decision model as a run's context carries it to a server runner. Never log it: it holds the key. */
export interface RouterClassifier {
  provider: string;
  id: string;
  api: typeof CLASSIFIER_API;
  baseUrl: string;
  apiKey: string;
}

/** The classifier, or null, and what the log should say about the settings (never the key). */
export interface ClassifierSettings {
  classifier: RouterClassifier | null;
  warnings: string[];
}

/**
 * The price table's id for a classifier model: Jev is priced as TypeSafe's whichever service serves
 * it, so OpenRouter's `typesafe/jev-1.14` and `~typesafe/jev-latest` are `typesafe/jev-1.14` and
 * `typesafe/jev-latest` (the runner's `classifier_price_id` says the same).
 */
export function classifierPriceKey(id: string): string {
  const bare = id.trim().replace(/^~/, '');
  return `typesafe/${bare.startsWith('typesafe/') ? bare.slice('typesafe/'.length) : bare}`;
}

const OFF = "so Auto's classifier is off and Auto uses its built-in heuristic.";

/**
 * Auto's decision model from `ROUTER_CLASSIFIER_*`: on with `ROUTER_CLASSIFIER_KEY` alone (TypeSafe's
 * `jev-latest`); `ROUTER_CLASSIFIER_PROVIDER` (`typesafe` or `openrouter`), `ROUTER_CLASSIFIER_MODEL`
 * and `ROUTER_CLASSIFIER_BASE_URL` change it. Off, with one warning, when the key is missing beside
 * other settings, the provider is unknown, the address isn't http(s), or the model has no price
 * (its calls are priced per token, so an unpriced one never goes). `ROUTER_CLASSIFIER_CENTS_PER_CALL`
 * is no longer read: it only warns.
 */
export function routerClassifierFrom(env: Pick<Env, 'ROUTER_CLASSIFIER_PROVIDER' | 'ROUTER_CLASSIFIER_MODEL' | 'ROUTER_CLASSIFIER_BASE_URL' | 'ROUTER_CLASSIFIER_KEY' | 'ROUTER_CLASSIFIER_CENTS_PER_CALL'>): ClassifierSettings {
  const warnings: string[] = [];
  if (env.ROUTER_CLASSIFIER_CENTS_PER_CALL?.trim()) {
    warnings.push("ROUTER_CLASSIFIER_CENTS_PER_CALL is no longer read and can be removed: Auto's classifier is priced per token from the price table.");
  }
  const off = (why: string): ClassifierSettings => ({ classifier: null, warnings: [...warnings, `${why}, ${OFF}`] });
  const apiKey = env.ROUTER_CLASSIFIER_KEY?.trim();
  const named = (['ROUTER_CLASSIFIER_PROVIDER', 'ROUTER_CLASSIFIER_MODEL', 'ROUTER_CLASSIFIER_BASE_URL'] as const).filter((key) => env[key]?.trim());
  if (!apiKey) return named.length ? off(`${named.join(', ')} ${named.length === 1 ? 'is' : 'are'} set without ROUTER_CLASSIFIER_KEY`) : { classifier: null, warnings };
  const provider = env.ROUTER_CLASSIFIER_PROVIDER?.trim().toLowerCase() || DEFAULT_CLASSIFIER_PROVIDER;
  const knownBase = CLASSIFIER_BASE_URLS[provider];
  if (!knownBase) return off(`ROUTER_CLASSIFIER_PROVIDER is ${JSON.stringify(provider.slice(0, 40))}, not typesafe or openrouter`);
  const id = env.ROUTER_CLASSIFIER_MODEL?.trim() || DEFAULT_CLASSIFIER_MODEL;
  if (!/^~?[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/.test(id) || !PRICED_MODELS.has(classifierPriceKey(id))) {
    return off(`ROUTER_CLASSIFIER_MODEL ${JSON.stringify(id.slice(0, 100))} has no price in Otterflo's price table`);
  }
  const rawBase = env.ROUTER_CLASSIFIER_BASE_URL?.trim() || knownBase;
  let baseUrl: string;
  try {
    const url = new URL(rawBase);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('not http');
    baseUrl = rawBase.replace(/\/+$/, '');
  } catch {
    return off('ROUTER_CLASSIFIER_BASE_URL is not an http(s) address');
  }
  return { classifier: { provider, id, api: CLASSIFIER_API, baseUrl, apiKey }, warnings };
}
