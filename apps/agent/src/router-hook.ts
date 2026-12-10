// The hook for Auto (contracts/builtin-agent.md, "Routing"): when the run file has `routing`, the
// session runs on a Pi virtual model whose router picks a model for each request. The router lives
// in ./routing/index.ts, a module of its own: `createRouter(routing, effort)` returns Pi's
// `VirtualModelDefinition`. Until that module is there, a run with `routing` runs on `model`.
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

/** What ./routing/index.js exports. */
export interface RouterModule {
  createRouter(routing: Record<string, unknown>, effort: Effort): RouterDefinition;
}

/** Loads the router; null when the module isn't there. Its own errors throw. */
export type LoadRouter = () => Promise<RouterModule | null>;

const ROUTER_MODULE = './routing/index.js';

export const loadRouter: LoadRouter = async () => {
  try {
    return (await import(ROUTER_MODULE)) as RouterModule;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ERR_MODULE_NOT_FOUND' && String((error as Error).message).includes('routing')) return null;
    throw error;
  }
};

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

/** Every model `routing` names: the table's candidates, the default and the classifier. */
export function routingCandidates(routing: Record<string, unknown>): ProxyModel[] {
  const found: ProxyModel[] = [];
  const add = (value: unknown) => {
    const candidate = candidateOf(value);
    if (candidate) found.push(candidate);
  };
  add(routing.default);
  add(routing.classifier);
  for (const efforts of Object.values(object(routing.table) ?? {})) {
    for (const candidates of Object.values(object(efforts) ?? {})) {
      if (Array.isArray(candidates)) candidates.forEach(add);
    }
  }
  return found;
}

/**
 * The model a run with `routing` runs on: the router's virtual model, after every model it may pick
 * is registered as a proxy model (so `ctx.modelRegistry.find(provider, id)` finds it, with the run's
 * token). Null when the run has no `routing` or the router module isn't there: the run uses `model`.
 */
export async function routedModel(runtime: ModelRuntime, file: RunFile, load: LoadRouter = loadRouter): Promise<PiModel | null> {
  if (!file.routing) return null;
  const router = await load();
  if (!router) return null;
  registerProxyModels(runtime, [file.model, ...routingCandidates(file.routing)]);
  const definition = router.createRouter(file.routing, file.effort ?? 'medium');
  // Pi 1.7.0 calls a runtime's router with the request only: the context comes from here.
  const ctx: RouteContext = { modelRegistry: new ModelRegistry(runtime) };
  runtime.registerVirtualModel({ ...definition, route: (request) => definition.route(request, ctx) });
  return runtime.getModel(definition.provider, definition.id) ?? null;
}
