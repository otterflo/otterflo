// The hook for Auto and effort (contracts/builtin-agent.md, "Routing"): when the run file has
// `routing`, the session runs on a Pi virtual model whose router picks a model for each request.
// The router lives in ./routing/index.ts, a module of its own, loaded at run time so this file
// needs nothing of it to build:
// - `createRouter(routing, effort, { code })` returns Pi's virtual model definition, or null when
//   the table has no usable default: the run then uses `model`; `code` says the run has repos;
// - `effortPromptLines(effort)` returns the system prompt's lines for the effort (Ultra's).
// Without that module, a run with `routing` runs on `model`, and no effort adds a line.
import { fileURLToPath } from 'node:url';
import { ModelRegistry, type ModelRuntime } from '@earendil-works/pi-coding-agent';
import { type ProxyModel, registerProxyModels } from './model.js';
import type { Effort, RunFile } from './run-file.js';

type PiModel = NonNullable<ReturnType<ModelRuntime['getModel']>>;

type Definition = Parameters<ModelRuntime['registerVirtualModel']>[0];

/** What a router gets with each request: the run's models, as Pi's extension routers do (`ctx.modelRegistry`). */
export interface RouteContext {
  modelRegistry: ModelRegistry;
}

/** The virtual model createRouter builds: Pi's definition, whose `route` also gets the context. */
export type RouterDefinition = Omit<Definition, 'route'> & {
  route(request: Parameters<Definition['route']>[0], ctx: RouteContext): ReturnType<Definition['route']>;
};

/**
 * What ./routing/index.js exports, loosely: the module isn't part of this file's build, so what it
 * returns is checked where it is used.
 */
export interface RouterModule {
  /** `options.code`: the run works in repos, so Auto treats its work as code (an older router ignores it). */
  createRouter(routing: Record<string, unknown>, effort: Effort, options?: { code?: boolean }): RouterDefinition | null | undefined;
  effortPromptLines?(effort: Effort): unknown;
}

/** Loads the router; null when the module isn't there. Its own errors throw. */
export type LoadRouter = () => Promise<RouterModule | null>;

const ROUTER_MODULE = './routing/index.js';

/** A router module that is there but can't be used: the run fails, saying so. */
export class RouterLoadError extends Error {}

/** A module's path without its extension: the build's .js is the source's .ts under the tests. */
const stem = (path: string) => path.replace(/\.[cm]?[jt]s$/, '');

/**
 * Whether an import failed because the module at `wanted` isn't there: not a module it imports,
 * which is a broken router. Node names the missing module in the error's `url` and its message;
 * the tests' loader names it from the project's root.
 */
function isMissing(error: unknown, wanted: URL): boolean {
  const failure = error as { code?: unknown; url?: unknown; message?: unknown } | null;
  if (failure?.code !== 'ERR_MODULE_NOT_FOUND') return false;
  const missing = typeof failure.url === 'string' ? failure.url : /Cannot find module '([^']+)'/.exec(String(failure.message))?.[1];
  if (!missing) return false;
  const path = stem(missing.startsWith('file:') ? fileURLToPath(missing) : missing);
  return path.startsWith('/') && stem(fileURLToPath(wanted)).endsWith(path);
}

/**
 * A loader for the router module at `specifier`, relative to this file: null when the module isn't
 * in the build; a RouterLoadError when it is, but fails to load or exports no createRouter.
 */
export function routerLoader(specifier: string): LoadRouter {
  const wanted = new URL(specifier, import.meta.url);
  return async () => {
    let loaded: Partial<RouterModule>;
    try {
      loaded = (await import(specifier)) as Partial<RouterModule>;
    } catch (error) {
      if (isMissing(error, wanted)) return null;
      const why = error instanceof Error ? error.message : String(error);
      throw new RouterLoadError(`its model router could not load: ${why.split('\n')[0]}`);
    }
    if (typeof loaded.createRouter !== 'function') throw new RouterLoadError('its model router has no createRouter.');
    return loaded as RouterModule;
  };
}

export const loadRouter: LoadRouter = routerLoader(ROUTER_MODULE);

/** The system prompt's lines for the run's effort (`effort` defaulting to `medium`), from the router module; none without it. */
export function effortLines(router: RouterModule | null, effort: Effort | null): string[] {
  const lines = router?.effortPromptLines?.(effort ?? 'medium');
  return Array.isArray(lines) ? lines.filter((line): line is string => typeof line === 'string' && line.trim() !== '') : [];
}

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/** A candidate of the routing table the proxy can serve: the run file's model shape. */
function candidateOf(value: unknown): ProxyModel | null {
  const item = object(value);
  if (!item) return null;
  const api = item.api === 'anthropic' || item.api === 'openai' ? item.api : null;
  const fields = ['provider', 'id', 'baseUrl', 'apiKey'].map((key) => (typeof item[key] === 'string' && item[key] ? (item[key] as string) : null));
  if (!api || fields.some((field) => field === null)) return null;
  const [provider, id, baseUrl, apiKey] = fields as string[];
  return { provider: provider!, id: id!, api, baseUrl: baseUrl!, apiKey: apiKey!, images: item.images === true };
}

/**
 * Every chat model `routing` may route to: the table's candidates and the default. The decision
 * model (`classifier`) isn't one: the router points its provider at the proxy itself.
 */
export function routingCandidates(routing: Record<string, unknown>): ProxyModel[] {
  const found: ProxyModel[] = [];
  const add = (value: unknown) => {
    const candidate = candidateOf(value);
    if (candidate) found.push(candidate);
  };
  add(routing.default);
  for (const efforts of Object.values(object(routing.table) ?? {})) {
    for (const candidates of Object.values(object(efforts) ?? {})) {
      if (Array.isArray(candidates)) candidates.forEach(add);
    }
  }
  return found;
}

/**
 * The model a run with `routing` runs on: the router's virtual model, after every chat model it may
 * pick is registered as a proxy model (so `ctx.modelRegistry.find(provider, id)` finds it, with the
 * run's token). Null when the run has no `routing`, the router module isn't there, or the router
 * has no usable default: the run uses `model`.
 */
export async function routedModel(runtime: ModelRuntime, file: RunFile, router: RouterModule | null): Promise<PiModel | null> {
  if (!file.routing || !router) return null;
  // A run with repos is code work (contracts/model-routing.md, "Repos are code work").
  const definition = router.createRouter(file.routing, file.effort ?? 'medium', { code: (file.sandbox?.repos.length ?? 0) > 0 });
  // A table with no usable default: the run stays on `model`.
  if (!definition) return null;
  registerProxyModels(runtime, [file.model, ...routingCandidates(file.routing)]);
  // Pi 1.7.0 calls a runtime's router with the request only: the context comes from here.
  const ctx: RouteContext = { modelRegistry: new ModelRegistry(runtime) };
  runtime.registerVirtualModel({ ...definition, route: (request) => definition.route(request, ctx) });
  return runtime.getModel(definition.provider, definition.id) ?? null;
}
