// The operator's workspace lists (MACHINES_WORKSPACES, SANDBOX_EGRESS_WORKSPACES): which workspaces
// a server-wide feature reaches. Entries are workspace ids or slugs; an empty list means every
// workspace. Framework-free.
import { isUuid } from '../../common/lib/ids.js';

/** A list's entries, split: ids as they are (lower case), and slugs to look up. */
export function splitEntries(entries: readonly string[]): { ids: string[]; slugs: string[] } {
  const ids: string[] = [];
  const slugs: string[] = [];
  for (const raw of entries) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (isUuid(entry)) ids.push(entry);
    else slugs.push(entry);
  }
  return { ids: [...new Set(ids)], slugs: [...new Set(slugs)] };
}

/** Whether a list reaches a workspace: every workspace for an empty list (null), else the ones on it. */
export function listReaches(workspaces: ReadonlySet<string> | null, workspaceId: string): boolean {
  return workspaces === null || workspaces.has(workspaceId.toLowerCase());
}
