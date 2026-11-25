/*
 * Versions this page made with "Fix it" (W73b): the activity says "fixed the file" for them, with
 * what came back ("status back to In progress"). The API's activity has no word for a repair, and
 * a repair that only rewrites what was unreadable lists no changes, so the app remembers its own,
 * for this visit.
 */

const fixed = new Map<string, string | null>();

const keyOf = (workspaceId: string, taskId: string, version: number) => `${workspaceId}:${taskId}:${version}`;

/** Remembers a fix; `note` says what came back, such as "status back to In progress". */
export function markFixed(workspaceId: string, taskId: string | null, version: number, note: string | null = null): void {
  if (taskId) fixed.set(keyOf(workspaceId, taskId, version), note);
}

export function wasFixed(workspaceId: string, taskId: string, version: number | undefined): boolean {
  return version !== undefined && fixed.has(keyOf(workspaceId, taskId, version));
}

/** What a fix brought back, when the page knew. */
export function fixNote(workspaceId: string, taskId: string, version: number | undefined): string | null {
  return version === undefined ? null : (fixed.get(keyOf(workspaceId, taskId, version)) ?? null);
}
