// Auto's decision model, from the deployment's environment (contracts/model-routing.md,
// "Classifier"). Framework-free.
import type { Env } from '../../config/lib/env.js';

/** TypeSafe's API root: the System One protocol answers at `<root>/systemone`. */
export const TYPESAFE_BASE_URL = 'https://api.typesafe.ai/v1';
/** The protocol the runner's model proxy forwards for a decision model. */
export const CLASSIFIER_API = 'typesafe-system-one';

/** The decision model as a run's context carries it to a server runner. Never log it: it holds the key. */
export interface RouterClassifier {
  provider: string;
  id: string;
  api: typeof CLASSIFIER_API;
  baseUrl: string;
  apiKey: string;
  centsPerCall: number;
}

/** The decision model the environment sets (`ROUTER_CLASSIFIER_*`), or null: the router uses its heuristic. */
export function routerClassifierFrom(env: Env): RouterClassifier | null {
  const provider = env.ROUTER_CLASSIFIER_PROVIDER;
  const id = env.ROUTER_CLASSIFIER_MODEL;
  const apiKey = env.ROUTER_CLASSIFIER_KEY?.trim();
  const baseUrl = env.ROUTER_CLASSIFIER_BASE_URL ?? (provider === 'typesafe' ? TYPESAFE_BASE_URL : undefined);
  const centsPerCall = env.ROUTER_CLASSIFIER_CENTS_PER_CALL;
  if (!provider || !id || !apiKey || !baseUrl || centsPerCall === undefined) return null;
  return { provider, id, api: CLASSIFIER_API, baseUrl, apiKey, centsPerCall };
}
