// Effort and Auto in the built-in agent (contracts/model-routing.md, "In the agent").
//
// The session makes one call, `setupRouting(file)`, and then:
// 1. registers each of `providers` (`registerProvider(name, config)`);
// 2. registers `auto` when it isn't null (`registerVirtualModel(auto)`) and selects
//    `otterflo/auto`; else it keeps `file.model`;
// 3. selects `thinkingLevel`, and adds `systemPromptLines` to the system prompt.
// `createRouter(file.routing, file.effort)` alone returns the same virtual model.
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
