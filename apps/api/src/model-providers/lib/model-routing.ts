// A run's routing table on Auto (contracts/model-routing.md, "The routing table"): for each class
// of work, the models of the curated catalog this workspace can use, at the run's effort, best
// first, with the thinking level each runs at. Stored on the run without keys; the run's context
// adds each provider's credentials. Framework-free.
import type { Effort } from '../../runs/lib/effort.js';
import type { RunModel } from '../../runs/lib/run-types.js';
import { seesImages } from './model-catalog.js';
import { ROUTE_CLASSES, ROUTING_CATALOG, type RouteClass, type ThinkingLevel, thinkingFor } from './routing-catalog.js';

/** One model Auto may pick, as the run stores it. */
export interface RoutingCandidate {
  provider: string;
  id: string;
  thinking: ThinkingLevel;
  images: boolean;
}

/** `runs.routing`: the run's table at its own effort, and the model used when nothing fits. */
export interface RunRouting {
  classes: RouteClass[];
  table: Partial<Record<RouteClass, Partial<Record<Effort, RoutingCandidate[]>>>>;
  default: RoutingCandidate;
}

/** The most models a class lists: its best, and two to fall back to when one is overloaded. */
export const CANDIDATES_PER_CLASS = 3;

export interface RoutingInputs {
  /** The models the workspace can use: its own providers', the included ones, or Otterflo Cloud's. */
  available: readonly RunModel[];
  /** Whether the runner can price a model (contracts/spend.md, "Model prices"). */
  priced: (model: RunModel) => boolean;
  /** The workspace's default model: the table's default, whatever the catalog says of it. */
  defaultModel: RunModel;
  effort: Effort;
  /** At most this many models in all, `reserved` included: Otterflo Cloud's run token names at most 8. */
  maxModels?: number;
  /** Models the run calls anyway (its fast model), counted against `maxModels`. */
  reserved?: readonly RunModel[];
}

const keyOf = (model: { provider: string; id: string }) => `${model.provider}/${model.id}`;
const modelOf = (key: string): RunModel => {
  const slash = key.indexOf('/');
  return { provider: key.slice(0, slash), id: key.slice(slash + 1) };
};

const candidate = (model: RunModel, effort: Effort, routeClass?: RouteClass): RoutingCandidate => ({
  provider: model.provider,
  id: model.id,
  thinking: thinkingFor(model, effort, routeClass),
  images: seesImages(model),
});

/**
 * The run's routing table: each class's catalog models that the workspace can use and the runner
 * can price, best first, at most three; vision only models that see images. With `maxModels`, the
 * classes' first choices go in before any second choice, until the limit. A class left with none
 * is left out, and the run uses the default for it.
 */
export function buildRouting(inputs: RoutingInputs): RunRouting {
  const usable = new Set(inputs.available.filter((model) => inputs.priced(model)).map(keyOf));
  const lists = new Map<RouteClass, string[]>();
  for (const name of ROUTE_CLASSES) {
    const ranked = ROUTING_CATALOG[name][inputs.effort].filter((key) => usable.has(key) && (name !== 'vision' || seesImages(modelOf(key))));
    lists.set(name, ranked.slice(0, CANDIDATES_PER_CLASS));
  }
  if (inputs.maxModels !== undefined) {
    const kept = new Set([keyOf(inputs.defaultModel), ...(inputs.reserved ?? []).map(keyOf)]);
    for (let place = 0; place < CANDIDATES_PER_CLASS; place += 1) {
      for (const list of lists.values()) {
        const key = list[place];
        if (key && !kept.has(key) && kept.size < inputs.maxModels) kept.add(key);
      }
    }
    for (const [name, list] of lists) lists.set(name, list.filter((key) => kept.has(key)));
  }
  const table: RunRouting['table'] = {};
  const classes: RouteClass[] = [];
  for (const [name, list] of lists) {
    if (!list.length) continue;
    classes.push(name);
    table[name] = { [inputs.effort]: list.map((key) => candidate(modelOf(key), inputs.effort, name)) };
  }
  return { classes, table, default: candidate(inputs.defaultModel, inputs.effort) };
}

/** Every model a routing table names, once, the default first: what the run's token must serve and its budgets must price. */
export function routingModels(routing: RunRouting): RunModel[] {
  const seen = new Set<string>();
  const models: RunModel[] = [];
  const add = (model: { provider: string; id: string }) => {
    const key = keyOf(model);
    if (seen.has(key)) return;
    seen.add(key);
    models.push({ provider: model.provider, id: model.id });
  };
  add(routing.default);
  for (const efforts of Object.values(routing.table)) for (const list of Object.values(efforts ?? {})) list?.forEach(add);
  return models;
}

/** Whether Auto has anything to choose: the workspace can use more than one model the catalog ranks. */
export function autoChooses(available: readonly RunModel[], priced: (model: RunModel) => boolean): boolean {
  const ranked = new Set(Object.values(ROUTING_CATALOG).flatMap((efforts) => Object.values(efforts).flat()));
  return available.filter((model) => priced(model) && ranked.has(keyOf(model))).length > 1;
}
