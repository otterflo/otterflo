/**
 * Open file tabs: which files are open, in order, and which one is in view. Plain functions on
 * immutable state; tabs are node ids, so a rename or move keeps them.
 *
 * Preview tabs (2026-12-08, as in code editors): a file single-clicked in the tree opens in the
 * one preview tab (`preview`, its name in italic), which the next such click replaces in place.
 * It sticks (stops being the preview) when it's double-clicked, edited, dragged, kept from its
 * menu, or opened any other way.
 */
export interface TabsState {
  readonly tabs: readonly string[];
  readonly active: string | null;
  /** The tab that the next preview replaces; null or absent when every tab sticks. */
  readonly preview?: string | null;
}

export const emptyTabs: TabsState = Object.freeze({ tabs: [], active: null });

/** `preview` as a field only when there is one, so states without a preview stay as they were. */
const previewField = (preview: string | null | undefined) => (preview ? { preview } : {});

/**
 * Opens a file: a new tab after the active one, or the existing tab. `background` keeps the active
 * tab. `preview` opens it as the preview tab (replacing the one there is, in place); without it, the
 * file sticks, the preview tab too when it's this file. An open sticky tab just comes forward.
 */
export function openTab(state: TabsState, id: string, options: { background?: boolean; preview?: boolean } = {}): TabsState {
  const activate = !options.background || state.active === null;
  if (state.tabs.includes(id)) {
    const preview = !options.preview && state.preview === id ? null : (state.preview ?? null);
    const active = activate ? id : state.active;
    if (active === state.active && preview === (state.preview ?? null)) return state;
    return { tabs: state.tabs, active, ...previewField(preview) };
  }
  if (options.preview && state.preview && state.tabs.includes(state.preview)) {
    const tabs = state.tabs.map((tab) => (tab === state.preview ? id : tab));
    return { tabs, active: activate ? id : state.active === state.preview ? id : state.active, preview: id };
  }
  const at = state.active === null ? state.tabs.length : state.tabs.indexOf(state.active) + 1;
  const tabs = [...state.tabs.slice(0, at), id, ...state.tabs.slice(at)];
  return { tabs, active: activate ? id : state.active, ...previewField(options.preview ? id : state.preview) };
}

/** Makes a tab stick: it stops being the preview (double-click, an edit, a drag, Keep open). */
export function keepTab(state: TabsState, id: string): TabsState {
  return state.preview === id ? { tabs: state.tabs, active: state.active } : state;
}

/** Closes a tab. The neighbor to the right takes over, or the one to the left. */
export function closeTab(state: TabsState, id: string): TabsState {
  const index = state.tabs.indexOf(id);
  if (index === -1) return state;
  const tabs = state.tabs.filter((tab) => tab !== id);
  const preview = state.preview === id ? null : (state.preview ?? null);
  if (state.active !== id) return { tabs, active: state.active, ...previewField(preview) };
  const active = tabs[index] ?? tabs[index - 1] ?? null;
  return { tabs, active, ...previewField(preview) };
}

export function closeOtherTabs(state: TabsState, id: string): TabsState {
  if (!state.tabs.includes(id)) return state;
  return { tabs: [id], active: id, ...previewField(state.preview === id ? id : null) };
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

/** Moves a tab to a new position (drag to reorder); a dragged preview tab sticks. */
export function moveTab(state: TabsState, id: string, toIndex: number): TabsState {
  const from = state.tabs.indexOf(id);
  if (from === -1) return state;
  const tabs = state.tabs.filter((tab) => tab !== id);
  const at = Math.max(0, Math.min(toIndex, tabs.length));
  tabs.splice(at, 0, id);
  return { ...keepTab(state, id), tabs };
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
  const { tabs, active, preview } = value as { tabs?: unknown; active?: unknown; preview?: unknown };
  if (!Array.isArray(tabs)) return emptyTabs;
  const clean = [...new Set(tabs.filter((tab): tab is string => typeof tab === "string"))];
  const current = typeof active === "string" && clean.includes(active) ? active : (clean[0] ?? null);
  return { tabs: clean, active: current, ...previewField(typeof preview === "string" && clean.includes(preview) ? preview : null) };
}

/**
 * What tabs say when two or more have the same name (four mark.svg): each also names the nearest
 * folder above it that tells them apart, "mark.svg — Coppervale". `folders` are a tab's folders,
 * nearest first. A tab whose name is its own keeps it as it is (no entry).
 */
export function tabHints(tabs: ReadonlyArray<{ id: string; label: string; folders: readonly string[] }>): Map<string, string> {
  const hints = new Map<string, string>();
  const byLabel = new Map<string, typeof tabs[number][]>();
  for (const tab of tabs) byLabel.set(tab.label, [...(byLabel.get(tab.label) ?? []), tab]);
  for (const group of byLabel.values()) {
    if (group.length < 2) continue;
    const deepest = Math.max(...group.map((tab) => tab.folders.length));
    for (const tab of group) {
      // The nearest level where this tab's folder isn't another's at the same level.
      let hint = tab.folders[0];
      for (let level = 0; level < deepest; level++) {
        const mine = tab.folders[level];
        if (mine !== undefined && group.every((other) => other === tab || other.folders[level] !== mine)) {
          hint = mine;
          break;
        }
      }
      if (hint) hints.set(tab.id, hint);
    }
  }
  return hints;
}
