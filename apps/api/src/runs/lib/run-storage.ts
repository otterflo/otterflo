// What a run's storage tokens hold (contracts/access-token.md, "Run tokens"): `list` and `read`
// on what its person can open, narrowed for a task run to what every member of its team can open
// and in a chat already shared when the run started to what every reader can open, and `write`
// only on a task run's folder's share root. Framework-free.
import { type ChatMapScope, chatMapScope } from '../../workspace-map/lib/chat-scope.js';
import type { RootAccess } from '../../workspace-map/lib/view.js';
import type { RootGrants, StorageAction } from '../../tokens/lib/access-token.js';
import type { RunKind } from './run-types.js';

/**
 * A run's narrowing, kept from its start. `roots` null: none. `shared`: a chat was shared, or a
 * task's team had members besides the run's person, when the run started.
 */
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
 * A task run's narrowing: the share roots every member of its team can open, as a shared chat's
 * readers narrow a chat run (chat-scope.ts). `members` are the people who can reach the team's
 * folder (every workspace member for General, else the team's members), each with what they can
 * open now; owners and admins narrow nothing, and the run's person counts whether or not they
 * are among them.
 */
export function teamNarrowing(personId: string, members: ReadonlyArray<{ userId: string; access: RootAccess }>): RunStorageNarrowing {
  return narrowingOf(chatMapScope(personId, members));
}

/**
 * What a helper's lead may read (contracts/access-token.md, "Run tokens"): the roots of its own
 * narrowing, with a task lead's own folder, which its token always reads; null when the lead is
 * narrowed to nothing (it reads every root its person can open).
 */
export function leadReads(narrowing: RunStorageNarrowing, ownRoot: string | null): string[] | null {
  if (narrowing.roots === null) return null;
  return [...new Set([...narrowing.roots, ...(ownRoot ? [ownRoot] : [])])].sort();
}

/**
 * A helper's narrowing (contracts/access-token.md, "Run tokens", "A helper is narrowed twice"): the
 * roots in both its team's narrowing and what its lead may read. `lead` null: its lead narrows
 * nothing more. Its own task's folder is added to its tokens as for any task run (runTokenOptions).
 */
export function helperNarrowing(team: RunStorageNarrowing, lead: readonly string[] | null): RunStorageNarrowing {
  if (lead === null) return team;
  if (team.roots === null) return { shared: team.shared, roots: [...new Set(lead)].sort() };
  const reads = new Set(lead);
  return { shared: team.shared, roots: team.roots.filter((root) => reads.has(root)) };
}

/** A helper's app accounts (contracts/plugins.md, "Task runs"): those in both its team's set and its lead's usable accounts, in its team's order. */
export function helperAccounts(team: readonly string[], lead: readonly string[]): string[] {
  const usable = new Set(lead);
  return team.filter((id) => usable.has(id));
}

/**
 * The options for a run's token. A task run writes the share root of its task's folder only, and
 * reads within its team's narrowing, its folder's root always included; a chat run writes nothing
 * (its files change through the MCP server's tools, with their approvals) and reads within its
 * narrowing.
 */
export function runTokenOptions(
  run: { kind: RunKind },
  input: { taskRoot?: string | null; narrowing?: RunStorageNarrowing | null },
): RunTokenOptions {
  const only = input.narrowing?.roots;
  if (run.kind === 'task') {
    const writeRoots = input.taskRoot ? [input.taskRoot] : [];
    if (!only) return { writeRoots };
    return { onlyRoots: [...new Set([...only, ...writeRoots])].sort(), writeRoots };
  }
  return only ? { onlyRoots: [...only], writeRoots: [] } : { writeRoots: [] };
}

/** A remote runner's row as far as its runs' storage tokens go. */
export interface ViewRunner {
  kind: string | null;
  personalUserId: string | null;
  serves: unknown;
  revokedAt: Date | null;
}

/**
 * Whether a remote runner's runs get the workspace view's tokens (contracts/run-locations.md, "The
 * workspace's files there"): a person's server or a team's, not removed, whose last heartbeat said
 * `view: true`. Never a Mac (`kind` null with a person is a Mac from before `runners.kind`).
 */
export function mountsView(runner: ViewRunner | null | undefined): boolean {
  if (!runner || runner.revokedAt) return false;
  const kind = runner.kind ?? (runner.personalUserId ? 'mac' : 'workspace');
  if (kind === 'mac') return false;
  return (runner.serves as { view?: unknown } | null | undefined)?.view === true;
}

/** Whether grants allow `action` on `rootId` ("*" reaches every root). */
export function allows(roots: RootGrants, rootId: string, action: StorageAction): boolean {
  return [rootId, '*'].some((key) => roots[key]?.includes(action) ?? false);
}
