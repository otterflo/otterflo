import { useSyncExternalStore } from "react";

/*
 * What this person took back from a chat's cards, until the app is loaded again: by run, the ids of the
 * files. Such a card stays where it is and says "Undone", also when Undo deleted the file, so nobody
 * looks for it. "Put it back" makes it what it was.
 */

const NOTHING: ReadonlySet<string> = new Set();
const undone = new Map<string, ReadonlySet<string>>();
const listeners = new Set<() => void>();

export function setUndone(runId: string, nodeIds: readonly string[], isUndone: boolean): void {
  const next = new Set(undone.get(runId));
  for (const id of nodeIds) {
    if (isUndone) next.add(id);
    else next.delete(id);
  }
  undone.set(runId, next);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The files of a run whose changes this person took back. */
export function useUndone(runId: string): ReadonlySet<string> {
  const read = () => undone.get(runId) ?? NOTHING;
  return useSyncExternalStore(subscribe, read, read);
}
