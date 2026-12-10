// How a workspace serves a model (contracts/agent-runs.md, "Model resolution and included models"):
// what decides its key, and so who pays and which checks a run on it passes. Framework-free.
import type { RunModel } from '../../runs/lib/run-types.js';
import { type CloudModelList, cloudHas } from './cloud-models.js';
import { type IncludedModels, isIncludedModel } from './included-models.js';

/**
 * `own`: a model provider the workspace added; `included`: the deployment's included models;
 * `cloud`: Otterflo Cloud's models; `none`: nothing of the workspace's (the runner's development key).
 */
export type Serving = 'own' | 'included' | 'cloud' | 'none';

export interface ServingFacts {
  /** The kinds of the workspace's own model providers (`anthropic`, `openai-compatible`…). */
  own: readonly string[];
  included: IncludedModels | null;
  /** Otterflo Cloud's models when they serve the workspace (their list, null while unread); null when they don't. */
  cloud: { list: CloudModelList | null } | null;
}

/** How a model is served, in the order ModelProvidersService.credentialsFor goes. */
export function servingOf(model: RunModel, facts: ServingFacts): Serving {
  if (!facts.own.length && isIncludedModel(facts.included, model)) return 'included';
  if (facts.cloud && (model.provider === 'anthropic' || model.provider === 'openai') && (facts.cloud.list ? cloudHas(facts.cloud.list, model) : true)) {
    return 'cloud';
  }
  return facts.own.includes(model.provider) ? 'own' : 'none';
}

/**
 * The candidates served as `model` is (contracts/model-routing.md, "The routing table"): what a run
 * on Auto may route to beside its default, so the checks the default passed at start (the
 * included models' verified email and allowance, Otterflo Cloud's) hold for every model the run calls.
 */
export function servedAlike(model: RunModel, candidates: readonly RunModel[], facts: ServingFacts): RunModel[] {
  const serving = servingOf(model, facts);
  return candidates.filter((candidate) => servingOf(candidate, facts) === serving);
}
