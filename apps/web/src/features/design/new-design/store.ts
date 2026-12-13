import { useSyncExternalStore } from "react";

/*
 * Whether the New design dialog (W111) is open, and for which folder. Files opens it from its
 * "+" menu and with ⌥⌘D; the dialog itself is mounted once, by the Files side panel.
 */

/** What the dialog makes (contracts/design.md, "Kinds"): a design of artboards, a CAD model or a PCB. */
export type NewDesignKind = "ui" | "cad" | "pcb";

export interface NewDesignState {
  /** The folder the design goes in, while the dialog is open. */
  folderId: string | null;
  /** What it opens on: Design unless the Designs page's menu picked CAD model or PCB. */
  kind: NewDesignKind;
}

let state: NewDesignState = { folderId: null, kind: "ui" };
const listeners = new Set<() => void>();

function set(next: NewDesignState) {
  state = next;
  for (const listener of listeners) listener();
}

/** Opens the dialog for a folder, on Design or on another kind. */
export function openNewDesign(folderId: string, kind: NewDesignKind = "ui"): void {
  set({ folderId, kind });
}

/** The folder the dialog is open for, or null: for tests and code outside React. */
export const newDesignFolder = (): string | null => state.folderId;

export function closeNewDesign(): void {
  if (state.folderId !== null) set({ folderId: null, kind: "ui" });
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
