import { useSyncExternalStore } from "react";

/*
 * The run sheet: any one run, opened by its id, from anywhere (the Fix with agent bar, the
 * Running list, an end-of-run toast, the Inbox, later a task card's run strip). One sheet for the
 * page; opening another run replaces the one shown. Plain TypeScript, so tests drive it as is.
 */

export interface RunSheetTarget {
  runId: string;
  /** What the opener already knows the run as ("Fixing Instagram feed ad 4:5"), until the run says. */
  title?: string;
  /** A fix run's file, for its title and its link. */
  path?: string;
}

let current: RunSheetTarget | null = null;
const listeners = new Set<() => void>();

function set(next: RunSheetTarget | null): void {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

/** Opens the run in the sheet. */
export function openRunSheet(target: RunSheetTarget | string): void {
  set(typeof target === "string" ? { runId: target } : { ...target });
}

export function closeRunSheet(): void {
  set(null);
}

export function runSheetTarget(): RunSheetTarget | null {
  return current;
}

export function subscribeRunSheet(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The run the sheet shows, or null while it is closed. */
export function useRunSheet(): RunSheetTarget | null {
  return useSyncExternalStore(subscribeRunSheet, runSheetTarget, () => null);
}
