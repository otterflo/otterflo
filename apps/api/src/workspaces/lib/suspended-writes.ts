// Suspended workspaces refuse changes (contracts/product-api.md, "Suspended workspaces"): one
// authenticated request's facts, kept for the call's length so the workspace check deep in it
// (WorkspaceAccessService.membership) knows whether the request changes anything. Framework-free.
import { AsyncLocalStorage } from 'node:async_hooks';

export interface WriteContext {
  /** POST, PUT, PATCH or DELETE. */
  writes: boolean;
  /** The route still answers while its workspace is suspended (`@AllowedWhileSuspended()`). */
  allowed: boolean;
  /** Each workspace's check, once per request. */
  checked: Map<string, Promise<void>>;
  /**
   * The refusal, once one was made: a service that turns any failed membership into its own 404
   * ("Chat not found.") must not hide it, so the request answers with this instead.
   */
  refusal: Error | null;
}

export const writeContext = new AsyncLocalStorage<WriteContext>();

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function writeContextFor(method: string, allowed: boolean): WriteContext {
  return { writes: !SAFE_METHODS.has(method.toUpperCase()), allowed, checked: new Map(), refusal: null };
}

/** Whether this request must be refused in a suspended workspace: a change on a route that isn't allowed then. */
export function refusesWhileSuspended(context: WriteContext | undefined): context is WriteContext {
  return !!context && context.writes && !context.allowed;
}
