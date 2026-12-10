// Reads the run file's `effort` and `routing` (contracts/builtin-agent.md, "Run file";
// contracts/model-routing.md, "The routing table"). Both are optional: a run file from an older API
// or runner has neither, and the agent then works as before (its one model, medium effort). Never
// throws, and never puts a key in a message.
import {
  DEFAULT_EFFORT,
  EFFORTS,
  type Effort,
  ROUTE_CLASSES,
  type RouteCandidate,
  type RouteClass,
  type RouteClassifier,
  type RunRouting,
  THINKING_LEVELS,
  type ThinkingLevel,
} from './types.js';

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);

export const isEffort = (value: unknown): value is Effort => typeof value === 'string' && (EFFORTS as readonly string[]).includes(value);
export const isRouteClass = (value: unknown): value is RouteClass => typeof value === 'string' && (ROUTE_CLASSES as readonly string[]).includes(value);
const isThinking = (value: unknown): value is ThinkingLevel => typeof value === 'string' && (THINKING_LEVELS as readonly string[]).includes(value);

/** The run file's `effort`: `medium` when it is missing or not one of the levels. */
export function parseEffort(value: unknown): Effort {
  return isEffort(value) ? value : DEFAULT_EFFORT;
}

/** One candidate, or null when it lacks something the agent needs to call it. */
export function parseCandidate(value: unknown): RouteCandidate | null {
  const raw = object(value);
  if (!raw) return null;
  const provider = text(raw.provider);
  const id = text(raw.id);
  const baseUrl = text(raw.baseUrl);
  const apiKey = text(raw.apiKey);
  if (!provider || !id || !baseUrl || !apiKey) return null;
  if (raw.api !== 'anthropic' && raw.api !== 'openai') return null;
  return {
    provider,
    id,
    api: raw.api,
    baseUrl,
    apiKey,
    thinking: isThinking(raw.thinking) ? raw.thinking : 'medium',
    images: raw.images === true,
  };
}

function parseClassifier(value: unknown): RouteClassifier | null {
  const raw = object(value);
  if (!raw) return null;
  const provider = text(raw.provider);
  const id = text(raw.id);
  const api = text(raw.api);
  const baseUrl = text(raw.baseUrl);
  const apiKey = text(raw.apiKey);
  return provider && id && api && baseUrl && apiKey ? { provider, id, api, baseUrl, apiKey } : null;
}

/**
 * The run file's `routing`, or null: missing, null, or without a usable default. Candidates the
 * agent can't call are left out, and so is a class or effort left with none; an unknown class or
 * effort is ignored.
 */
export function parseRouting(value: unknown): RunRouting | null {
  const raw = object(value);
  if (!raw) return null;
  const fallback = parseCandidate(raw.default);
  if (!fallback) return null;
  const table: RunRouting['table'] = {};
  const rawTable = object(raw.table) ?? {};
  for (const [name, efforts] of Object.entries(rawTable)) {
    if (!isRouteClass(name)) continue;
    const byEffort: Partial<Record<Effort, RouteCandidate[]>> = {};
    for (const [effort, list] of Object.entries(object(efforts) ?? {})) {
      if (!isEffort(effort) || !Array.isArray(list)) continue;
      const candidates = list.map(parseCandidate).filter((candidate): candidate is RouteCandidate => candidate !== null);
      if (candidates.length) byEffort[effort] = candidates;
    }
    if (Object.keys(byEffort).length) table[name] = byEffort;
  }
  const listed = Array.isArray(raw.classes) ? raw.classes.filter(isRouteClass) : [];
  // The classes the classifier may answer: the ones listed that have a row, else every row.
  const classes = [...new Set(listed.length ? listed : (Object.keys(table) as RouteClass[]))].filter((name) => table[name]);
  return { classes, table, default: fallback, classifier: parseClassifier(raw.classifier) };
}
