import { useSyncExternalStore } from "react";
import { readStored, writeStored, isBoolean } from "@/lib/local-storage";
import { personKey } from "@/lib/person-storage";

/*
 * Show hidden files (the side panel's ··· menu): files and folders whose name starts with a dot,
 * like a demo's `.otterflo-demo`, show in the tree, dimmed. Off by default; kept for the person
 * on this device. One value for the page, so the menu and the tree agree at once.
 */

const KEY = "otterflo.files.show-hidden";
const listeners = new Set<() => void>();

export function showHiddenFiles(): boolean {
  return readStored(personKey(KEY), false, isBoolean);
}

export function setShowHiddenFiles(on: boolean): void {
  writeStored(personKey(KEY), on);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useShowHiddenFiles(): boolean {
  return useSyncExternalStore(subscribe, showHiddenFiles, () => false);
}
