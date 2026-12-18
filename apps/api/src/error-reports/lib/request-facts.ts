// The request an error report is about, as ids and a route pattern only (contracts/product-api.md,
// "Error tracking"): never the path, its query, a header or a body. Framework-free.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Request } from 'express';
import type { RequestWithActor } from '../../auth/lib/actor.js';
import { routePattern } from '../../common/filters/error.filter.js';

/** Ids as Otterflo makes them (UUIDs, `ws_…`): anything else from a path is left out. */
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface RequestFacts {
  method: string;
  /** `/v1/workspaces/:id/files/*`, `(no route)` when none matched. */
  route: string;
  userId: string | null;
  workspaceId: string | null;
}

/** What reports a handled failure: ErrorReportsService. */
export interface FailureReports {
  report(kind: string, error: unknown, context?: { userId?: string | null; workspaceId?: string | null; details?: Record<string, unknown> }): void;
}

/** The request each handler runs in, and where its reports go, while error tracking is on (interceptors/error-context.interceptor.ts). */
export const errorContext = new AsyncLocalStorage<{ req: Request; reports: FailureReports }>();

/**
 * Reports a handled failure from code without Nest's injection (a lib's helper, such as
 * `providerProblem`), for the current request. Outside a request, or with error tracking off, nothing.
 */
export function reportFailure(kind: string, error: unknown, details: Record<string, unknown> = {}): void {
  errorContext.getStore()?.reports.report(kind, error, { details });
}

/**
 * The workspace a request is about: the `:id` of a `/v1/workspaces/:id/…` route, else an API
 * key's workspace, else the session's active one.
 */
function workspaceOf(req: RequestWithActor, route: string): string | null {
  const param = (req.params as Record<string, unknown> | undefined)?.id;
  if (route.startsWith('/v1/workspaces/:id') && typeof param === 'string' && ID.test(param)) return param;
  const actor = req.actor;
  const id = actor?.apiKey?.workspaceId ?? actor?.activeWorkspaceId ?? null;
  return id && ID.test(id) ? id : null;
}

export function requestFacts(req: Request): RequestFacts {
  const route = routePattern(req);
  const actor = (req as RequestWithActor).actor;
  return {
    method: typeof req.method === 'string' ? req.method.toUpperCase().slice(0, 10) : 'GET',
    route,
    userId: actor?.userId && ID.test(actor.userId) ? actor.userId : null,
    workspaceId: workspaceOf(req as RequestWithActor, route),
  };
}

/** The current request's facts, or null outside one (a queue's job, a timer). */
export function currentRequestFacts(): RequestFacts | null {
  const req = errorContext.getStore()?.req;
  return req ? requestFacts(req) : null;
}
