// Effort and Auto in the built-in agent (contracts/model-routing.md): the shapes of the run file's
// `effort` and `routing`, and the few parts of Pi's virtual-model API the router uses. The Pi
// shapes are written out structurally, so this module needs no Pi import and its tests run alone.

/** How hard a person asks the agent to work (contracts/model-routing.md, "Effort"). */
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
export type Effort = (typeof EFFORTS)[number];
export const DEFAULT_EFFORT: Effort = 'medium';

/** The kinds of work Auto tells apart (contracts/model-routing.md, "Classes"). `image` is specified, not routed yet. */
export const ROUTE_CLASSES = ['quick', 'writing', 'analysis', 'reasoning', 'design', 'vision'] as const;
export type RouteClass = (typeof ROUTE_CLASSES)[number];

/** Pi's thinking levels (its `ModelThinkingLevel`). Pi clamps a level to what the routed model takes. */
export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

/** One model Auto may pick, as the run file names it: called through the model proxy with the run's token. */
export interface RouteCandidate {
  provider: string;
  id: string;
  /** The wire format the proxy speaks for it. */
  api: 'anthropic' | 'openai';
  /** The model proxy's root plus /v1. */
  baseUrl: string;
  /** The run's proxy token. */
  apiKey: string;
  /** The thinking level the API chose for this model at this effort, already within what the model takes. */
  thinking: ThinkingLevel;
  images: boolean;
}

/** The decision model, called through the model proxy (contracts/model-routing.md, "Classifier"). */
export interface RouteClassifier {
  provider: string;
  id: string;
  api: string;
  baseUrl: string;
  apiKey: string;
}

/** The run file's `routing` (contracts/builtin-agent.md, "Run file"; contracts/model-routing.md, "The routing table"). */
export interface RunRouting {
  classes: RouteClass[];
  /** class -> effort -> candidates, best first. */
  table: Partial<Record<RouteClass, Partial<Record<Effort, RouteCandidate[]>>>>;
  /** Used when nothing in the table fits. */
  default: RouteCandidate;
  classifier: RouteClassifier | null;
}

/** A model as Pi's registry returns it: at least its provider and id. */
export interface RoutedModel {
  provider: string;
  id: string;
}

/** A message as Pi passes it to `route()`: a role and text or content blocks. */
export interface RouteMessage {
  role: string;
  content?: unknown;
}

/** Why Pi routes a request (its `ModelRouteReason`). */
export type RouteReason = 'user' | 'continuation' | 'retry' | 'direct';

/** Pi's `ModelRouteRequest`, as much of it as the router reads. */
export interface RouteRequest<M extends RoutedModel = RoutedModel> {
  thinkingLevel?: string;
  reason: RouteReason;
  previous?: { model: M; thinkingLevel?: string };
  failed?: { model: M; thinkingLevel?: string; message: { stopReason?: string; errorMessage?: string } };
  state?: RouterState;
  messages: readonly RouteMessage[];
  signal?: AbortSignal;
}

/** Pi's `ModelRoute`. */
export interface Route<M extends RoutedModel = RoutedModel> {
  model: M;
  thinkingLevel: ThinkingLevel;
  state?: RouterState;
}

/** What the router keeps on the session branch (Pi's router state). */
export interface RouterState {
  class: RouteClass;
  /** How the class was found. */
  by: 'classifier' | 'heuristic' | 'default';
}

/** A decision model's answer to one `choice` question (Pi's `ClassifierAnswer`). */
export interface ClassifierChoice {
  type: string;
  choice?: string;
  probabilities?: Record<string, number>;
  confidence?: number;
}

/** Pi's `ClassifierResult`, as much of it as the router reads. */
export interface ClassifierResult {
  stopReason: string;
  errorMessage?: string;
  answers?: Record<string, ClassifierChoice | undefined>;
}

/** Pi's `ClassifierContext` for one `choice` question. */
export interface ClassifierRequest {
  state: Record<string, unknown>;
  questions: Record<string, { type: 'choice'; instructions: string; criteria: Record<string, string> }>;
}

/**
 * Pi's model registry (`ctx.modelRegistry`), as much of it as the router uses: finding the routed
 * model, and the decision model and its `classify()`.
 */
export interface RouterRegistry<M extends RoutedModel = RoutedModel> {
  find(provider: string, id: string): M | undefined;
  findOfType?(type: 'classifier', provider: string, id: string): RoutedModel | undefined;
  classify?(model: RoutedModel, context: ClassifierRequest, options?: { signal?: AbortSignal }): Promise<ClassifierResult>;
  /** Pi's `registerProvider(name, config)`: the router points the decision model's provider at the proxy with it. */
  registerProvider?(name: string, config: Record<string, unknown>): void;
}

/** What one routing decision was, for the run's events and logs (never with a key). */
export interface RouteDecision {
  class: RouteClass;
  by: RouterState['by'];
  reason: RouteReason;
  model: { provider: string; id: string };
  thinking: ThinkingLevel;
}
