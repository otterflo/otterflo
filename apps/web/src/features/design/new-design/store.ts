import { useSyncExternalStore } from "react";

/*
 * Whether the New design dialog (W111) is open, and for which folder. Files opens it from its
 * "+" menu and with ⌥⌘D; the dialog itself is mounted once, by the Files side panel.
 */

export interface NewDesignState {
  /** The folder the design goes in, while the dialog is open. */
  folderId: string | null;
}

let state: NewDesignState = { folderId: null };
const listeners = new Set<() => void>();

function set(next: NewDesignState) {
  state = next;
  for (const listener of listeners) listener();
}

/** Opens the dialog for a folder. */
export function openNewDesign(folderId: string): void {
  set({ folderId });
}

/** The folder the dialog is open for, or null: for tests and code outside React. */
export const newDesignFolder = (): string | null => state.folderId;

export function closeNewDesign(): void {
  if (state.folderId !== null) set({ folderId: null });
}

export function useNewDesign(): NewDesignState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => state,
  );
}

/** The New design shortcut, as the "+" menu shows it. */
export const NEW_DESIGN_SHORTCUT = "alt+mod+d";
