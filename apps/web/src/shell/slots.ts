import { createContext, useContext, type ComponentType } from "react";

/** Parts of a screen that another feature fills in. The registry (`shell/registry.ts`) sets them. */
export interface ShellSlots {
  /**
   * Dialogs and keys a feature keeps on every signed-in screen, such as the task composer and its
   * C key. The app frame renders each once, inside the workspace's providers.
   */
  overlays: readonly ComponentType[];
  /**
   * The window's own buttons (minimize, maximize, close) in the Otterflo app on Windows and Linux,
   * once it draws them itself: the shell puts them at the right end of the rightmost pane's top
   * row (./window-chrome.tsx, `WindowControlsSlot`). Left out, the system's title bar has them.
   */
  windowControls?: ComponentType;
  /** The workspace's own items in the workspace menu (./workspace-menu.tsx), after its settings: Layout. */
  workspaceMenuItems?: ComponentType;
}

export const ShellSlotsContext = createContext<ShellSlots | null>(null);

/** A slot's component, as the registry set it. */
export function useShellSlot<K extends keyof ShellSlots>(name: K): ShellSlots[K] {
  const slots = useContext(ShellSlotsContext);
  if (!slots) throw new Error("useShellSlot must be used inside the app shell.");
  return slots[name];
}
