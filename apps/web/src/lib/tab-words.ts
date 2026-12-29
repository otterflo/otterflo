import { useCallback, useSyncExternalStore } from "react";
import { personKey } from "@/lib/person-storage";

/*
 * What somebody typed in a small field and hasn't sent: a comment, a new task, a reason. The field may
 * go (another page, a closed window, a reload) and has the words again when it is back. They are the
 * person's, in this tab only, and go when they sign out. Messages to agents have a store of their own
 * (features/chats/drafts.ts).
 */

/** Where the tab's session can't be written: for as long as the page is there. */
const instead = new Map<string, string>();
const listeners = new Set<() => void>();

const fullKey = (key: string) => personKey(`otterflo.words.${key}`);

export const tabWords = {
  get(key: string): string | null {
    const full = fullKey(key);
    if (instead.has(full)) return instead.get(full)!;
    try {
      return globalThis.sessionStorage?.getItem(full) ?? null;
    } catch {
      return null;
    }
  },
  /** Null forgets them. */
  set(key: string, words: string | null): void {
    const full = fullKey(key);
    instead.delete(full);
    try {
      if (!globalThis.sessionStorage) throw new Error("no session");
      if (words === null) sessionStorage.removeItem(full);
      else sessionStorage.setItem(full, words);
    } catch {
      if (words !== null) instead.set(full, words);
    }
    for (const listener of [...listeners]) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** The words of one field, null until somebody types there. */
export function useTabWords(key: string): [string | null, (words: string | null) => void] {
  const get = () => tabWords.get(key);
  const words = useSyncExternalStore(tabWords.subscribe, get, get);
  return [words, useCallback((next: string | null) => tabWords.set(key, next), [key])];
}

/** What is left in a field once what was sent from it has arrived: what somebody typed behind it meanwhile. */
export const wordsAfter = (now: string, sent: string): string => (now.startsWith(sent) ? now.slice(sent.length).trimStart() : now);
