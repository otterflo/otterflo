import { useEffect, useSyncExternalStore } from "react";

/*
 * The layout's buttons (Paper "Web app · Title bar and layout", W78–W79; there's no title bar since
 * 2026-12-08). The shell and the open page register what they can show or hide here, and the
 * panes' headers draw the buttons (./layout-controls.tsx): the side panel (every activity with
 * one), the chat and the file panel on Files, the session panel on Chats. The layouts are the
 * Layout submenu of the workspace's ··· menu.
 */

/** Which part of the window a panel takes, for its icon: the side panel, the middle, the right. */
export type PanelPlace = "side" | "middle" | "right";

export interface PanelControl {
  id: string;
  label: string;
  place: PanelPlace;
  open: boolean;
  toggle: () => void;
  /** Shown in its tooltip, such as `mod+j`. */
  shortcut?: string;
}

/** A layout in the layout menu, drawn as a small diagram of its panes. */
export interface LayoutPreset {
  id: string;
  label: string;
  /** The panes from left to right, such as ["chat", "file"]. */
  panes: readonly ("side" | "chat" | "file")[];
  active: boolean;
  select: () => void;
  shortcut?: string;
}

export interface LayoutState {
  sidePanel: PanelControl | null;
  panels: readonly PanelControl[];
  presets: readonly LayoutPreset[];
}

const EMPTY: LayoutState = { sidePanel: null, panels: [], presets: [] };

let state: LayoutState = EMPTY;
const listeners = new Set<() => void>();

function set(next: Partial<LayoutState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** What the panes' headers show. */
export function useLayoutState(): LayoutState {
  return useSyncExternalStore(subscribe, () => state, () => EMPTY);
}

/** What they show now, for an action that needs it once (shell/use-open-item.ts shows a hidden panel). */
export function currentLayout(): LayoutState {
  return state;
}

/** The shell's side panel button, while the shell with a side panel is on screen. */
export function useRegisterSidePanel(control: PanelControl | null) {
  useEffect(() => {
    set({ sidePanel: control });
    return () => set({ sidePanel: null });
  }, [control?.open, control?.toggle, control?.label]);
}

/**
 * The open page's panels and layouts, while it's on screen. `enabled: false` leaves the buttons
 * alone, for a component that registers only in some places (the chat beside the files doesn't).
 */
export function useRegisterLayout(panels: readonly PanelControl[], presets: readonly LayoutPreset[] = [], enabled = true) {
  const key = JSON.stringify([panels.map((panel) => [panel.id, panel.open]), presets.map((preset) => [preset.id, preset.active])]);
  useEffect(() => {
    if (!enabled) return;
    set({ panels, presets });
    return () => set({ panels: [], presets: [] });
    // Re-register when what the buttons show changes; the callbacks read current state.
  }, [key, enabled]);
}

/** For tests. */
export function resetLayoutState() {
  state = EMPTY;
}
