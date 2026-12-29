/**
 * Whether the conflict dialog (D15) is open. One small store, so the workspace row's icon, Settings
 * and the menu bar extra's "Resolve" agree. "Changes from this computer" (D14) has the chat's place
 * (./changes-panel.tsx).
 */
import { useSyncExternalStore } from "react";

export interface PanelsState {
  /** D15 is open. */
  conflict: boolean;
}

let state: PanelsState = { conflict: false };
const listeners = new Set<() => void>();

function set(next: Partial<PanelsState>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export const panels = {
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
