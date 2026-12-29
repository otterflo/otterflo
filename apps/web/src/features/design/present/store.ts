import { useSyncExternalStore } from "react";

/*
 * Whether Present is on, for which design, and from which artboard. Its key, the design's ··· and
 * Share all start it; `PresentHost` on the design's page draws it (presenter.tsx).
 */

export interface PresentState {
  /** The design's node id while presenting. */
  designNodeId: string | null;
  /** The artboard it starts at, or null for the selected or first one. */
  from: string | null;
}

let state: PresentState = { designNodeId: null, from: null };
const listeners = new Set<() => void>();

function set(next: PresentState) {
  state = next;
  for (const listener of listeners) listener();
}

export function startPresenting(designNodeId: string, from: string | null = null): void {
  set({ designNodeId, from });
}

export function stopPresenting(): void {
  if (state.designNodeId !== null) set({ designNodeId: null, from: null });
}

export function usePresenting(): PresentState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => state,
  );
}

export const PRESENT_SHORTCUT = "alt+p";
