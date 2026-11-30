import type { Actor } from '../../auth/lib/actor.js';
import { invalid, notFound } from '../../common/lib/errors.js';

/**
 * The workspace of a `/v1/tasks/:taskId` request (contracts/tasks-api.md; contracts/product-api.md,
 * "One workspace per request"). Task IDs are unique within a workspace only, and the session's
 * active workspace never decides, so two tabs on two workspaces each act in their own:
 * - an API key or a run token: `workspaceId` if given (only its own reaches anything), else its own;
 * - a session: `workspaceId` if given;
 * - else null: the person's memberships decide (`onlyWorkspace`).
 */
export function namedTaskWorkspace(actor: Pick<Actor, 'apiKey'>, workspaceId: string | undefined): string | null {
  if (actor.apiKey) return workspaceId ?? actor.apiKey.workspaceId;
  return workspaceId ?? null;
}

/** A session without `workspaceId`: the person's only workspace. `workspaceIds` needs at most two. */
export function onlyWorkspace(workspaceIds: string[]): string {
  if (workspaceIds.length === 1) return workspaceIds[0]!;
  if (!workspaceIds.length) throw notFound('Task not found: you are not in any workspace.');
  throw invalid("Pass workspaceId: you're in more than one workspace.");
}
