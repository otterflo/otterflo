// What a run's storage tokens hold (contracts/access-token.md, "Run tokens"): `list` and `read`
// on what its person can open, narrowed in a chat already shared when the run started, and
// `write` only on a task run's folder's share root. Framework-free.
import type { ChatMapScope } from '../../workspace-map/lib/chat-scope.js';
import type { RootGrants, StorageAction } from '../../tokens/lib/access-token.js';

/** A chat run's narrowing, kept from its start. `roots` null: none. */
export interface RunStorageNarrowing {
  shared: boolean;
  roots: string[] | null;
}

/** How `StorageAccessService.issue` mints a run's token: the roots it keeps to, and where it may write. */
export interface RunTokenOptions {
  onlyRoots?: string[];
  writeRoots: string[];
}

/** A chat's scope as the workspace map works it out (chat-scope.ts), as a run's narrowing. */
export function narrowingOf(scope: ChatMapScope): RunStorageNarrowing {
  return { shared: scope.shared, roots: scope.only ? [...scope.only].sort() : null };
}

/**
 * The options for a run's token. A task run writes the share root of its task's folder only; a
 * chat run writes nothing (its files change through the MCP server's tools, with their approvals)
 * and reads within its narrowing.
 */
export function runTokenOptions(
  run: { kind: 'task' | 'chat' },
  input: { taskRoot?: string | null; narrowing?: RunStorageNarrowing | null },
): RunTokenOptions {
  if (run.kind === 'task') return { writeRoots: input.taskRoot ? [input.taskRoot] : [] };
  const only = input.narrowing?.roots;
  return only ? { onlyRoots: [...only], writeRoots: [] } : { writeRoots: [] };
}

/** Whether grants allow `action` on `rootId` ("*" reaches every root). */
export function allows(roots: RootGrants, rootId: string, action: StorageAction): boolean {
  return [rootId, '*'].some((key) => roots[key]?.includes(action) ?? false);
}
