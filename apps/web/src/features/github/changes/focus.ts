import { useSyncExternalStore } from "react";

/*
 * Which file a turn's changes panel shows (G1): a row of the summary card asks for one as it opens
 * the panel (`changes:` tabs carry no path), and the panel says which file is in view, so the
 * card's row for it is tinted. Per tab, for this page's life.
 */

const wanted = new Map<string, string>();
const showing = new Map<string, string>();
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version++;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The card asks the panel of `tabId` to show `path`. */
export function focusChanges(tabId: string, path: string): void {
  wanted.set(tabId, path);
  changed();
}

/** The file the card asked for, until the panel takes it. */
export function useWantedChangesFile(tabId: string): string | null {
  useSyncExternalStore(subscribe, () => version);
  return wanted.get(tabId) ?? null;
}

/** The panel took the card's ask. */
export function takeWantedChangesFile(tabId: string): void {
  if (wanted.delete(tabId)) changed();
}

/** The panel of `tabId` shows `path` (null when it closes). */
export function setShownChangesFile(tabId: string, path: string | null): void {
  if ((showing.get(tabId) ?? null) === path) return;
  if (path === null) showing.delete(tabId);
  else showing.set(tabId, path);
  changed();
}

/** The file the panel of `tabId` shows, if it is open. */
export function useShownChangesFile(tabId: string): string | null {
  useSyncExternalStore(subscribe, () => version);
  return showing.get(tabId) ?? null;
}
