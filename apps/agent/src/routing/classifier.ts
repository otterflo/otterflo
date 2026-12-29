// Auto's decision model (contracts/model-routing.md, "Classifier"): when the run file names one
// (the deployment set ROUTER_CLASSIFIER_*), the router asks it which class the latest message is,
// through Pi's `classify()`. Its calls go through the model proxy with the run's token, like every
// model call. Any failure (no answer, an error, a timeout, an answer outside the table) returns
// null, and the router falls back to its heuristic.
import { type MessageFacts, withoutQuotes } from './heuristic.js';
import type { ClassifierRequest, RouteClass, RouteClassifier, RoutedModel, RouterRegistry } from './types.js';

/** What each class means, as the decision model reads it. */
export const CLASS_CRITERIA: Record<RouteClass, string> = {
  quick: 'A short question, a greeting or a quick lookup that needs a brief, direct answer',
  writing: 'Writing or editing prose: emails, posts, documents, summaries, replies, translations',
  analysis: 'Working with data, numbers, spreadsheets, files or code: calculating, querying, debugging, building',
  reasoning: 'Planning, deciding, weighing options, or a hard problem that needs careful step-by-step thought',
  design: 'Visual design work: artboards, page layouts, UI screens, slides, logos, brand or marketing assets',
  vision: 'Understanding an image, screenshot or photo the person shared',
};

/** The most of a message the decision model reads. */
export const CLASSIFIER_MAX_CHARS = 8_000;
/** How long the router waits for the decision model before it uses its heuristic. */
export const CLASSIFIER_TIMEOUT_MS = 5_000;
/** An answer less sure than this is ignored. */
export const MIN_CONFIDENCE = 0.3;

/**
 * The question the decision model answers: one `choice` among the table's classes. It reads the
 * message without the words quoted from what the message is about: they are no part of what it asks.
 */
export function classifierRequest(facts: MessageFacts, classes: readonly RouteClass[]): ClassifierRequest {
  return {
    state: { message: withoutQuotes(facts.text).slice(0, CLASSIFIER_MAX_CHARS), imagesInMessage: facts.images },
    questions: {
      work: {
        type: 'choice',
        instructions: 'What kind of work does `message` ask an AI agent in a team workspace to do?',
        criteria: Object.fromEntries(classes.map((name) => [name, CLASS_CRITERIA[name]])),
      },
    },
  };
}

/** One signal that ends when either does: the request's, or the timeout. */
function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/**
 * The answer, or null once `ms` pass: a call that ignores its signal still can't hold the turn past
 * the limit. The timer goes when the call settles first.
 */
async function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The decision model's class for the message, or null. `registry` is Pi's model registry; the
 * decision model is looked up there (`findOfType`), or passed as its provider and id, which is all
 * `classify()` reads of it.
 */
export async function classifyMessage<M extends RoutedModel>(
  registry: RouterRegistry<M>,
  classifier: RouteClassifier,
  facts: MessageFacts,
  classes: readonly RouteClass[],
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<RouteClass | null> {
  if (!registry.classify || classes.length < 2 || !facts.text.trim()) return null;
  const model = registry.findOfType?.('classifier', classifier.provider, classifier.id) ?? { provider: classifier.provider, id: classifier.id };
  const timeoutMs = options.timeoutMs ?? CLASSIFIER_TIMEOUT_MS;
  try {
    // The signal asks the call to stop; the race makes sure the router moves on at the limit either way.
    const result = await within(registry.classify(model, classifierRequest(facts, classes), { signal: withTimeout(options.signal, timeoutMs) }), timeoutMs);
    if (!result || result.stopReason !== 'stop') return null;
    const answer = result.answers?.work;
    const choice = answer?.choice;
    if (answer?.type !== 'choice' || !choice || !(classes as readonly string[]).includes(choice)) return null;
    const sure = answer.probabilities?.[choice] ?? answer.confidence;
    if (typeof sure === 'number' && sure < MIN_CONFIDENCE) return null;
    return choice as RouteClass;
  } catch {
    return null;
  }
}
