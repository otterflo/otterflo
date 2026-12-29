import { useEffect, useSyncExternalStore } from "react";
import { storagePerson } from "@/lib/person-storage";
import { isDesktop } from "@/features/desktop/bridge";
import type { SourceRules } from "./api";
import { changeCount, emptyDraft, startedFrom, type RulesDraft } from "./rules";

/*
 * Masking that isn't saved yet, by database. It outlives the page: someone who looks something up
 * elsewhere in the app, or in the chat, finds it as they left it. Only in memory, and only for the person
 * who made it: it names columns that others may not even know of.
 */

export interface Unsaved {
  changes: RulesDraft;
  /** What each of those said before it was changed here. If it says something else by the time it is saved, someone else changed it too. */
  from: RulesDraft;
}

const NOTHING: Unsaved = Object.freeze({ changes: emptyDraft, from: emptyDraft });

let kept: ReadonlyMap<string, Unsaved> = new Map();
const listeners = new Set<() => void>();

const keyOf = (sourceId: string) => `${storagePerson() ?? ""}/${sourceId}`;

function put(sourceId: string, next: Unsaved): void {
  const all = new Map(kept);
  if (changeCount(next.changes) === 0) all.delete(keyOf(sourceId));
  else all.set(keyOf(sourceId), next);
  kept = all;
  watchClosing();
  for (const listener of listeners) listener();
}

export const maskingDraft = {
  get: (sourceId: string): Unsaved => kept.get(keyOf(sourceId)) ?? NOTHING,
  /** The changes as they are now, with the rules they were made on. */
  set: (sourceId: string, changes: RulesDraft, rules: SourceRules): void => put(sourceId, { changes, from: startedFrom(changes, maskingDraft.get(sourceId).from, rules) }),
  /** All of it as it was: to undo that it was thrown away. */
  putBack: (sourceId: string, unsaved: Unsaved): void => put(sourceId, unsaved),
  discard: (sourceId: string): void => put(sourceId, NOTHING),
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** A database's unsaved masking, for the page and for what stands in its top row. */
export function useMaskingDraft(sourceId: string): Unsaved {
  return useSyncExternalStore(
    maskingDraft.subscribe,
    () => maskingDraft.get(sourceId),
    () => maskingDraft.get(sourceId),
  );
}

const ask = (event: BeforeUnloadEvent) => event.preventDefault();

/** On another page the browser asks before the tab closes. The Otterflo app's window has no such question and would only stay open, so there it is asked on the page itself. */
function watchClosing(): void {
  if (typeof window === "undefined" || isDesktop()) return;
  if (kept.size > 0) window.addEventListener("beforeunload", ask);
  else window.removeEventListener("beforeunload", ask);
}

/** On the database's own page: asks before the tab or the window closes with unsaved masking. */
export function useAskBeforeClosing(unsaved: boolean): void {
  useEffect(() => {
    if (!unsaved) return;
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [unsaved]);
}

/** For tests. */
export function resetMaskingDrafts(): void {
  kept = new Map();
  listeners.clear();
}
