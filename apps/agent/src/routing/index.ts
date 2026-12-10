// Effort and Auto in the built-in agent (contracts/model-routing.md, "In the agent").
//
// The session's hook (`router-hook.ts`) registers every model `routing` names under its own
// provider's id, then `createRouter(file.routing, file.effort)` and registers the virtual model it
// returns (null: no usable routing, so the run stays on `file.model`). The router points the
// decision model's provider at the proxy itself, through the registry. Ultra's line,
// `effortPromptLines(file.effort)`, goes in the system prompt of every run, on Auto or not.
//
// `setupRouting(file)` works the same out in one call for a session without that hook:
// 1. register each of `providers` (`registerProvider(name, config)`);
// 2. register `auto` when it isn't null (`registerVirtualModel(auto)`) and select `otterflo/auto`;
//    else keep `file.model`;
// 3. select `thinkingLevel`, and add `systemPromptLines` to the system prompt.
import { effortPromptLines, thinkingFor } from './effort.js';
import { parseEffort, parseRouting } from './parse.js';
import { classifierProvider, type ProviderRegistration, routingProviders } from './providers.js';
import { type AutoModelDefinition, createRouter, type RouterOptions } from './router.js';
import type { Effort, RoutedModel, ThinkingLevel } from './types.js';

export { CLASS_CRITERIA, classifierRequest, classifyMessage } from './classifier.js';
export { EFFORT_NAMES, ULTRA_CHECK_LINE, effortPromptLines, thinkingFor } from './effort.js';
export { heuristicClass, latestUserMessage, messageImages, messageText } from './heuristic.js';
export { isEffort, isRouteClass, parseCandidate, parseEffort, parseRouting } from './parse.js';
export { classifierProvider, type ProviderRegistration, providerIdOf, routingProviders } from './providers.js';
export { AUTO_ID, AUTO_PROVIDER, type AutoModelDefinition, candidatesFor, createRouter, type RouterOptions, worthSwitching } from './router.js';
export * from './types.js';

/** What a run's effort and routing ask of the session, worked out once. */
export interface RoutingSetup<M extends RoutedModel = RoutedModel> {
  effort: Effort;
  /** The thinking level to select: Auto's, or the fixed model's (Pi clamps it to the model). */
  thinkingLevel: ThinkingLevel;
  /** Lines to add to the system prompt, after the agent's own (Ultra's check). */
  systemPromptLines: string[];
  /** Auto, to register and select, or null: the run stays on its `model`. */
  auto: AutoModelDefinition<M> | null;
  /** Providers to register before Auto (the routed models and the decision model). Each holds the run's proxy token: never log them. */
  providers: ProviderRegistration[];
}

/**
 * Everything the session does with the run file's `effort` and `routing`: the one call it makes.
 * Both fields are optional; without them this is medium effort on the run's own model.
 */
export function setupRouting<M extends RoutedModel = RoutedModel>(file: { effort?: unknown; routing?: unknown }, options: RouterOptions<M> = {}): RoutingSetup<M> {
  const effort = parseEffort(file.effort);
  const routing = parseRouting(file.routing);
  const auto = routing ? createRouter<M>(file.routing, effort, options) : null;
  const classifier = routing ? classifierProvider(routing) : null;
  return {
    effort,
    thinkingLevel: thinkingFor(effort),
    systemPromptLines: effortPromptLines(effort),
    auto,
    providers: routing && auto ? [...routingProviders(routing), ...(classifier ? [classifier] : [])] : [],
  };
}
