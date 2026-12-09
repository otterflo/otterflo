import { useSyncExternalStore } from "react";
import { personKey } from "@/lib/person-storage";
import { isStringArray, readStored, writeStored } from "@/lib/local-storage";
import { addRecent } from "./search-state";

/*
 * The person's recent searches in this workspace, on this device only (the side panel's
 * Recent). Storage can be off or full: then they last for the page.
 */

const MAX_RECENT = 5;
const keyFor = (workspaceId: string) => personKey(`otterflo.search.recent.${workspaceId}`);

type Listener = () => void;

interface RecentStore {
  get(): readonly string[];
  add(query: string): void;
  remove(query: string): void;
  subscribe(listener: Listener): () => void;
}

const stores = new Map<string, RecentStore>();

/** One store per workspace, shared by the page and the side panel. */
export function recentSearches(workspaceId: string, storage: { read: typeof readStored; write: typeof writeStored } = { read: readStored, write: writeStored }): RecentStore {
  const known = stores.get(workspaceId);
  if (known) return known;
  const key = keyFor(workspaceId);
  let list: readonly string[] = storage.read(key, [], isStringArray).slice(0, MAX_RECENT);
  const listeners = new Set<Listener>();
  const set = (next: readonly string[]) => {
    list = next;
    storage.write(key, next.length ? next : undefined);
    for (const listener of listeners) listener();
  };
  const store: RecentStore = {
    get: () => list,
    add: (query) => {
      const next = addRecent(list, query, MAX_RECENT);
      if (next.length !== list.length || next.some((item, index) => item !== list[index])) set(next);
    },
    remove: (query) => set(list.filter((item) => item !== query)),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  stores.set(workspaceId, store);
  return store;
}

/** Forgets the stores, for tests. */
export function resetRecentSearches(): void {
  stores.clear();
}

export function useRecentSearches(workspaceId: string): readonly string[] {
  const store = recentSearches(workspaceId);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
