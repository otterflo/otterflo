/**
 * Open file tabs: which files are open, in order, and which one is in view. Plain functions on
 * immutable state; tabs are node ids, so a rename or move keeps them.
 */
export interface TabsState {
  readonly tabs: readonly string[];
  readonly active: string | null;
}

export const emptyTabs: TabsState = Object.freeze({ tabs: [], active: null });

/** Opens a file: a new tab after the active one, or the existing tab. `background` keeps the active tab. */
export function openTab(state: TabsState, id: string, options: { background?: boolean } = {}): TabsState {
  const activate = !options.background || state.active === null;
  if (state.tabs.includes(id)) {
    return activate && state.active !== id ? { ...state, active: id } : state;
  }
  const at = state.active === null ? state.tabs.length : state.tabs.indexOf(state.active) + 1;
  const tabs = [...state.tabs.slice(0, at), id, ...state.tabs.slice(at)];
  return { tabs, active: activate ? id : state.active };
}

/** Closes a tab. The neighbor to the right takes over, or the one to the left. */
export function closeTab(state: TabsState, id: string): TabsState {
  const index = state.tabs.indexOf(id);
  if (index === -1) return state;
  const tabs = state.tabs.filter((tab) => tab !== id);
  if (state.active !== id) return { tabs, active: state.active };
  const active = tabs[index] ?? tabs[index - 1] ?? null;
  return { tabs, active };
}

export function closeOtherTabs(state: TabsState, id: string): TabsState {
  if (!state.tabs.includes(id)) return state;
  return { tabs: [id], active: id };
}

/** The tabs a tab's "Close others" closes: every tab but `id` (none when `id` isn't open). */
export function otherTabs(state: TabsState, id: string): string[] {
  return state.tabs.includes(id) ? state.tabs.filter((tab) => tab !== id) : [];
}

/** The tabs a tab's "Close to the right" closes: those after `id`. */
export function tabsToTheRight(state: TabsState, id: string): string[] {
  const index = state.tabs.indexOf(id);
  return index === -1 ? [] : state.tabs.slice(index + 1);
}

/** No tab in view, the tabs kept: Files Home shows (features/files/home). */
export function deactivateTabs(state: TabsState): TabsState {
  return state.active === null ? state : { ...state, active: null };
}

export function activateTab(state: TabsState, id: string): TabsState {
  if (!state.tabs.includes(id) || state.active === id) return state;
  return { ...state, active: id };
}

/** Drops tabs whose files are gone (deleted, or in a folder the person lost access to). */
export function retainTabs(state: TabsState, exists: (id: string) => boolean): TabsState {
  if (state.tabs.every(exists)) return state;
  let next: TabsState = state;
  for (const id of state.tabs) if (!exists(id)) next = closeTab(next, id);
  return next;
}

/** Moves a tab to a new position (drag to reorder). */
export function moveTab(state: TabsState, id: string, toIndex: number): TabsState {
  const from = state.tabs.indexOf(id);
  if (from === -1) return state;
  const tabs = state.tabs.filter((tab) => tab !== id);
  const at = Math.max(0, Math.min(toIndex, tabs.length));
  tabs.splice(at, 0, id);
  return { ...state, tabs };
}

/** Moves the active tab by one, wrapping (⌃Tab, ⌃⇧Tab, for file and chat tabs). */
export function cycleTab(state: TabsState, step: 1 | -1): TabsState {
  if (state.tabs.length < 2 || state.active === null) return state;
  const index = state.tabs.indexOf(state.active);
  const next = state.tabs[(index + step + state.tabs.length) % state.tabs.length]!;
  return activateTab(state, next);
}

/** Reads stored tabs back, dropping anything malformed. */
export function parseTabs(value: unknown): TabsState {
  if (!value || typeof value !== "object") return emptyTabs;
  const { tabs, active } = value as { tabs?: unknown; active?: unknown };
  if (!Array.isArray(tabs)) return emptyTabs;
  const clean = [...new Set(tabs.filter((tab): tab is string => typeof tab === "string"))];
  const current = typeof active === "string" && clean.includes(active) ? active : (clean[0] ?? null);
  return { tabs: clean, active: current };
}
