/**
 * Which desktop view is open in the workbench: "Changes from this computer" in the chat column (D14)
 * and the conflict dialog (D15). One small store, so the status bar, the menu bar extra's
 * "Resolve" and the panels agree.
 */
import { useSyncExternalStore } from "react";

export interface PanelsState {
  /** D14 shows in the chat column instead of the chat. */
  changes: boolean;
  /** D15 is open. */
  conflict: boolean;
}

let state: PanelsState = { changes: false, conflict: false };
const listeners = new Set<() => void>();

function set(next: Partial<PanelsState>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export const panels = {
  openChanges: () => set({ changes: true }),
  closeChanges: () => set({ changes: false }),
  openConflict: () => set({ conflict: true }),
  closeConflict: () => set({ conflict: false }),
  get: () => state,
};

export function usePanels(): PanelsState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}
