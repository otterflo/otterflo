import type { ChangeEvent, TreeResponse } from "@/lib/storage/types";
import { applyEvents, emptyTree, loadTree, type TreeState } from "./tree-state";

/** Holds one workspace's tree and tells subscribers when it changes. */
export interface TreeStore {
  getState(): TreeState;
  subscribe(listener: () => void): () => void;
  /** Applies `GET /v1/tree` (full or delta). */
  load(response: TreeResponse): void;
  applyEvents(events: readonly ChangeEvent[]): void;
  applyEvent(event: ChangeEvent): void;
  reset(): void;
}

export function createTreeStore(initial: TreeState = emptyTree): TreeStore {
  let state = initial;
  const listeners = new Set<() => void>();

  function set(next: TreeState): void {
    if (next === state) return;
    state = next;
    for (const listener of listeners) listener();
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load: (response) => set(loadTree(state, response)),
    applyEvents: (events) => set(applyEvents(state, events)),
    applyEvent: (event) => set(applyEvents(state, [event])),
    reset: () => set(emptyTree),
  };
}
