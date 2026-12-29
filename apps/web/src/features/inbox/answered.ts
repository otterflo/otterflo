import { useEffect, useSyncExternalStore } from "react";
import type { InboxRow } from "./rows";

/*
 * What the person just answered. The list still has it until the server says otherwise, and in
 * between it must not stand there as if it waited, or open again by itself.
 */

/** An item still in the list this long after its answer waits again: a second approval of the same agents, or an answer that didn't take. */
export const ANSWERED_MS = 30_000;

export class AnsweredItems {
  #at = new Map<string, number>();
  #keys: ReadonlySet<string> = new Set();
  #listeners = new Set<() => void>();

  add(key: string, now: number): void {
    this.#at.set(key, now);
    this.#tell();
  }

  /** It waits again: Undo. */
  back(key: string): void {
    if (this.#at.delete(key)) this.#tell();
  }

  /** The list came again. What it no longer has is forgotten, so the same key can wait anew. */
  listed(rows: readonly InboxRow[], now: number): void {
    const keys = new Set(rows.map((row) => row.key));
    const gone = [...this.#at].filter(([key, at]) => !keys.has(key) || now - at >= ANSWERED_MS);
    if (gone.length === 0) return;
    for (const [key] of gone) this.#at.delete(key);
    this.#tell();
  }

  readonly keys = (): ReadonlySet<string> => this.#keys;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  #tell(): void {
    this.#keys = new Set(this.#at.keys());
    for (const listener of this.#listeners) listener();
  }
}

/** The app's one list of them: the side panel and the page leave out the same. */
export const answeredItems = new AnsweredItems();

/** The keys to leave out of `rows`, what the server says is waiting. */
export function useAnswered(rows: readonly InboxRow[]): ReadonlySet<string> {
  const keys = useSyncExternalStore(answeredItems.subscribe, answeredItems.keys, answeredItems.keys);
  useEffect(() => answeredItems.listed(rows, Date.now()));
  return keys;
}
