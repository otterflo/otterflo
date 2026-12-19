// Which lookups are on (contracts/lookups.md, "Which lookups a caller has"): the workspace's
// switches by category and by lookup, then a team folder's, most specific first. No row is the
// default everywhere: on. Framework-free.

/** A switch row as the service reads it (`lookup_switches`). */
export interface LookupSwitch {
  /** Null: the whole workspace. */
  teamId: string | null;
  /** `all` (team scope only), `category:<id>` or `lookup:<id>`. */
  target: string;
  on: boolean;
  /** Workspace-scope `lookup:` rows only: the plugin account that answers it instead. */
  answeredByAccountId: string | null;
  setBy: string | null;
  setAt: Date | null;
}

export const categoryTarget = (category: string): string => `category:${category}`;
export const lookupTarget = (lookup: string): string => `lookup:${lookup}`;
export const ALL_TARGET = 'all';

/** A team switch's target as a route gives it: `all`, `category:<id>` or `lookup:<id>`, else null. */
export function parseTarget(target: string): { kind: 'all' } | { kind: 'category' | 'lookup'; id: string } | null {
  if (target === ALL_TARGET) return { kind: 'all' };
  const match = /^(category|lookup):([a-z][a-z0-9_]{0,63})$/.exec(target);
  return match ? { kind: match[1] as 'category' | 'lookup', id: match[2]! } : null;
}

const rowOf = (switches: readonly LookupSwitch[], teamId: string | null, target: string): LookupSwitch | undefined =>
  switches.find((row) => row.teamId === teamId && row.target === target);

/** The workspace's switch for a category: off only with a row saying so. */
export function workspaceCategoryOn(switches: readonly LookupSwitch[], category: string): boolean {
  return rowOf(switches, null, categoryTarget(category))?.on ?? true;
}

/** The workspace's switch for one lookup, apart from its category's. */
export function workspaceLookupOn(switches: readonly LookupSwitch[], lookup: string): boolean {
  return rowOf(switches, null, lookupTarget(lookup))?.on ?? true;
}

/** A lookup at the workspace: its category's switch and its own both on. */
export function workspaceOn(switches: readonly LookupSwitch[], entry: { id: string; category: string }): boolean {
  return workspaceCategoryOn(switches, entry.category) && workspaceLookupOn(switches, entry.id);
}

/** A team folder's value for a category: its `category:` row, else its `all` row, else on. */
export function teamCategoryOn(switches: readonly LookupSwitch[], teamId: string, category: string): boolean {
  return rowOf(switches, teamId, categoryTarget(category))?.on ?? rowOf(switches, teamId, ALL_TARGET)?.on ?? true;
}

/** A team folder's value for one lookup: the most specific of its rows (`lookup:`, `category:`, `all`), else on. */
export function teamLookupOn(switches: readonly LookupSwitch[], teamId: string, entry: { id: string; category: string }): boolean {
  return rowOf(switches, teamId, lookupTarget(entry.id))?.on ?? teamCategoryOn(switches, teamId, entry.category);
}

/**
 * Whether a lookup is on for a caller: on at the workspace, and, for a caller with a team, on for
 * that team too. A team row can't turn on what the workspace turned off.
 */
export function lookupOn(switches: readonly LookupSwitch[], entry: { id: string; category: string }, teamId: string | null): boolean {
  if (!workspaceOn(switches, entry)) return false;
  return teamId ? teamLookupOn(switches, teamId, entry) : true;
}

/** The workspace's `lookup:` row of a lookup, for who turned it off and what answers it instead. */
export function workspaceLookupRow(switches: readonly LookupSwitch[], lookup: string): LookupSwitch | null {
  return rowOf(switches, null, lookupTarget(lookup)) ?? null;
}

/** The workspace's `category:` row, for "Off · by Alex, Dec 10". */
export function workspaceCategoryRow(switches: readonly LookupSwitch[], category: string): LookupSwitch | null {
  return rowOf(switches, null, categoryTarget(category)) ?? null;
}
