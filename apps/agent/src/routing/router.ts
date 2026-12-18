// Auto (contracts/model-routing.md, "Auto"; the shared contract's section 4): a Pi virtual model
// that picks, for each request, the model of the routing table for the work's class at the run's
// effort. Pure: everything it needs comes from the run file and Pi's registry, and it keeps its
// class as Pi router state.
import { classifyMessage } from './classifier.js';
import { thinkingFor } from './effort.js';
import { heuristicClass, latestUserMessage } from './heuristic.js';
import { parseEffort, parseRouting } from './parse.js';
import { classifierProvider, providerIdOf } from './providers.js';
import {
  EFFORTS,
  type Effort,
  type Route,
  type RouteCandidate,
  type RouteClass,
  type RouteDecision,
  type RouteRequest,
  type RoutedModel,
  type RouterRegistry,
  type RouterState,
  type RunRouting,
  type ThinkingLevel,
} from './types.js';

/** The virtual model's provider and id: what the session selects. */
export const AUTO_PROVIDER = 'otterflo';
export const AUTO_ID = 'auto';

export interface RouterOptions<M extends RoutedModel> {
  /**
   * Pi's model registry, for a registration whose `route()` gets no context (the SDK's
   * `modelRuntime.registerVirtualModel`). An extension's `route(request, ctx)` uses `ctx.modelRegistry`.
   */
  registry?: RouterRegistry<M>;
  /** Called after each decision, for the agent's log. Never carries a key. */
  onRoute?: (decision: RouteDecision) => void;
  /** How long to wait for the decision model. Default 5 seconds. */
  classifierTimeoutMs?: number;
  /**
   * The run works in repos (its run file has `sandbox.repos`): its work is code, so `quick` and
   * `writing` route as `analysis` (contracts/model-routing.md, "Repos are code work").
   */
  code?: boolean;
}

/** Auto as Pi's `registerVirtualModel` takes it (its `VirtualModelDefinition`). */
export interface AutoModelDefinition<M extends RoutedModel = RoutedModel> {
  provider: string;
  id: string;
  name: string;
  thinkingLevels: ThinkingLevel[];
  input: Array<'text' | 'image'>;
  route(request: RouteRequest<M>, ctx?: { modelRegistry: RouterRegistry<M> }): Promise<Route<M>>;
}

/**
 * A failed request worth sending to another model: the provider is overloaded or limiting, the
 * conversation didn't fit, or the model proxy refused the model's endpoint for being on a private
 * network (an address that changed since the run started: contracts/model-routing.md, "Model proxy").
 */
const SWITCH_ON =
  /overload|over capacity|capacity|rate.?limit|too many requests|\b(429|503|529)\b|context.?(window|length|overflow)|prompt is too long|too many tokens|maximum context|exceeds? the (?:context|max)|on a private network/i;

export function worthSwitching(message: { stopReason?: string; errorMessage?: string } | undefined): boolean {
  return !!message?.errorMessage && SWITCH_ON.test(message.errorMessage);
}

const same = (candidate: RouteCandidate, model: RoutedModel) => providerIdOf(candidate) === model.provider && candidate.id === model.id;

/** Every candidate of the table, the default last, for looking a model up. */
function allCandidates(routing: RunRouting): RouteCandidate[] {
  const all: RouteCandidate[] = [];
  for (const efforts of Object.values(routing.table)) for (const list of Object.values(efforts ?? {})) all.push(...(list ?? []));
  all.push(routing.default);
  return all;
}

/**
 * The candidates for a class at an effort, best first: the effort's own list, else the nearest
 * effort's that the class has (lower first), else none.
 */
export function candidatesFor(routing: RunRouting, name: RouteClass, effort: Effort): RouteCandidate[] {
  const row = routing.table[name];
  if (!row) return [];
  const own = row[effort];
  if (own?.length) return own;
  const at = EFFORTS.indexOf(effort);
  for (let distance = 1; distance < EFFORTS.length; distance += 1) {
    for (const index of [at - distance, at + distance]) {
      const list = index >= 0 && index < EFFORTS.length ? row[EFFORTS[index]!] : undefined;
      if (list?.length) return list;
    }
  }
  return [];
}

const isLevel = (value: unknown): value is ThinkingLevel =>
  typeof value === 'string' && ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(value);

/**
 * Auto for a run: the virtual model to register, or null when the run file's `routing` can't be
 * used (missing, or without a usable default), and the run stays on its `model`. `routing` and
 * `effort` are the run file's values as read from JSON.
 */
export function createRouter<M extends RoutedModel = RoutedModel>(routingValue: unknown, effortValue: unknown, options: RouterOptions<M> = {}): AutoModelDefinition<M> | null {
  const routing = parseRouting(routingValue);
  if (!routing) return null;
  const effort = parseEffort(effortValue);
  const candidates = allCandidates(routing);
  const defaultClass: RouteClass | null = routing.classes.includes('writing') ? 'writing' : (routing.classes[0] ?? null);
  // Repos are code work: a quick question or a bit of writing in a repo still goes to the code
  // models of the run's effort, never the cheapest. Reasoning, design and vision stay as found.
  const codeWork = options.code === true && routing.classes.includes('analysis');
  const asWork = (state: RouterState): RouterState =>
    codeWork && (state.class === 'quick' || state.class === 'writing') ? { class: 'analysis', by: state.by } : state;

  const registryOf = (ctx?: { modelRegistry: RouterRegistry<M> }): RouterRegistry<M> => {
    const registry = ctx?.modelRegistry ?? options.registry;
    if (!registry) throw new Error('Auto has no model registry to route with.');
    return registry;
  };

  // The decision model's provider, pointed at the model proxy with the run's token before its
  // first use (Pi's own `typesafe` provider keeps its catalog), so its calls never leave the proxy.
  const redirect = classifierProvider(routing);
  let redirected = false;
  const pointClassifier = (registry: RouterRegistry<M>) => {
    if (redirected || !redirect) return;
    redirected = true;
    registry.registerProvider?.(redirect.name, redirect.config);
  };

  /** The first of `list` the registry knows, with its thinking level; else the default; else null. */
  const resolve = (registry: RouterRegistry<M>, list: readonly RouteCandidate[], skip?: RoutedModel): { model: M; candidate: RouteCandidate } | null => {
    for (const candidate of [...list, routing.default]) {
      if (skip && same(candidate, skip)) continue;
      const model = registry.find(providerIdOf(candidate), candidate.id);
      if (model) return { model, candidate };
    }
    return null;
  };

  /** The routing candidate a model Pi names is, or null when it isn't one of the table's. */
  const known = (model: RoutedModel | undefined) => (model ? (candidates.find((candidate) => same(candidate, model)) ?? null) : null);

  const decide = (request: RouteRequest<M>, state: RouterState, picked: { model: M; candidate: RouteCandidate }, thinking?: ThinkingLevel): Route<M> => {
    const level = thinking ?? picked.candidate.thinking;
    options.onRoute?.({
      class: state.class,
      by: state.by,
      reason: request.reason,
      model: { provider: picked.candidate.provider, id: picked.candidate.id },
      thinking: level,
    });
    // A new object only when the state changed: Pi stores every new one it gets.
    const kept = request.state && request.state.class === state.class && request.state.by === state.by;
    return { model: picked.model, thinkingLevel: level, ...(kept ? {} : { state }) };
  };

  /** The model of a class at the run's effort. */
  const pick = (request: RouteRequest<M>, registry: RouterRegistry<M>, state: RouterState, skip?: RoutedModel): Route<M> => {
    const found = resolve(registry, candidatesFor(routing, state.class, effort), skip) ?? resolve(registry, []);
    if (!found) throw new Error(`Auto can't find ${routing.default.provider}/${routing.default.id} among the models it may use.`);
    return decide(request, state, found);
  };

  /** Stay on the model that answered (or failed), when it is one of the table's: prompt caches and thinking signatures stay valid. */
  const stay = (request: RouteRequest<M>, registry: RouterRegistry<M>, state: RouterState, last: { model: M; thinkingLevel?: string } | undefined): Route<M> | null => {
    const candidate = known(last?.model);
    if (!candidate || !last) return null;
    const model = registry.find(providerIdOf(candidate), candidate.id) ?? last.model;
    return decide(request, state, { model, candidate }, isLevel(last.thinkingLevel) ? last.thinkingLevel : undefined);
  };

  const fallbackState = (request: RouteRequest<M>): RouterState =>
    request.state ?? asWork({ class: defaultClass ?? 'writing', by: 'default' });

  return {
    provider: AUTO_PROVIDER,
    id: AUTO_ID,
    name: 'Auto',
    thinkingLevels: [thinkingFor(effort)],
    input: candidates.some((candidate) => candidate.images) ? ['text', 'image'] : ['text'],
    async route(request, ctx) {
      const registry = registryOf(ctx);
      switch (request.reason) {
        case 'user': {
          const facts = latestUserMessage(request.messages);
          let state: RouterState | null = null;
          // An image goes to a model that sees it, without asking the decision model.
          if (facts && facts.images > 0 && routing.classes.includes('vision')) state = { class: 'vision', by: 'heuristic' };
          if (!state && facts && routing.classifier) {
            pointClassifier(registry);
            const found = await classifyMessage(registry, routing.classifier, facts, routing.classes, {
              signal: request.signal,
              timeoutMs: options.classifierTimeoutMs,
            });
            if (found) state = { class: found, by: 'classifier' };
          }
          if (!state) {
            const found = heuristicClass(facts, routing.classes);
            state = found ? { class: found, by: 'heuristic' } : fallbackState(request);
          }
          return pick(request, registry, asWork(state));
        }
        case 'retry': {
          const state = fallbackState(request);
          // Overloaded or too long for it: the next model of the class, never the one that failed.
          if (request.failed && worthSwitching(request.failed.message)) return pick(request, registry, state, request.failed.model);
          return stay(request, registry, state, request.failed ?? request.previous) ?? pick(request, registry, state);
        }
        case 'continuation': {
          const state = fallbackState(request);
          return stay(request, registry, state, request.previous) ?? pick(request, registry, state);
        }
        default: {
          // Outside the agent loop (a compaction summary): the model that answered last, else the default. Pi keeps no state for it.
          const state = fallbackState(request);
          const last = known(request.previous?.model);
          const candidate = last ?? routing.default;
          const model = registry.find(providerIdOf(candidate), candidate.id);
          if (!model) throw new Error(`Auto can't find ${candidate.provider}/${candidate.id} among the models it may use.`);
          const level = last && isLevel(request.previous?.thinkingLevel) ? request.previous!.thinkingLevel as ThinkingLevel : candidate.thinking;
          options.onRoute?.({ class: state.class, by: state.by, reason: request.reason, model: { provider: candidate.provider, id: candidate.id }, thinking: level });
          return { model, thinkingLevel: level };
        }
      }
    },
  };
}
