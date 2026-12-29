import { useEffect, useRef, useSyncExternalStore } from "react";

/*
 * The layout: the shell and what is on screen register here what they can show or hide, the side
 * panel (every activity with one) and a chat's steps, and the layouts of the workspace menu's
 * Layout submenu (features/chats/beside). ./layout-controls.tsx draws the buttons.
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
  /** The panes from left to right, such as ["chat", "page"]. */
  panes: readonly ("side" | "chat" | "page")[];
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
/** Who registered what, in the order they came: the chat's column and the steps in it are both there. */
const registered = new Map<object, Pick<LayoutState, "panels" | "presets">>();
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

/** What they show now, for an action that needs it once. */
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

function register(owner: object, layout: Pick<LayoutState, "panels" | "presets"> | null) {
  if (layout) registered.set(owner, layout);
  else registered.delete(owner);
  const all = [...registered.values()];
  set({ panels: all.flatMap((each) => each.panels), presets: all.flatMap((each) => each.presets) });
}

/**
 * The panels and layouts of something on screen, while it's there, next to what others registered.
 * `enabled: false` registers nothing, for a component that does so only in some places.
 */
export function useRegisterLayout(panels: readonly PanelControl[], presets: readonly LayoutPreset[] = [], enabled = true) {
  const key = JSON.stringify([panels.map((panel) => [panel.id, panel.open]), presets.map((preset) => [preset.id, preset.active, preset.panes])]);
  const owner = useRef({}).current;
  useEffect(() => {
    if (!enabled) return;
    register(owner, { panels, presets });
    return () => register(owner, null);
    // Re-register when what the buttons show changes; the callbacks read current state.
  }, [key, enabled]);
}
