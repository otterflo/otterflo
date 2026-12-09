import { useSyncExternalStore } from "react";
import { personKey, storagePerson } from "@/lib/person-storage";
import { isBoolean, isStringArray, readStored, writeStored } from "@/lib/local-storage";
import { keepVersion, keepVersions, parseKept, type KeptVersions } from "./review";
import { HOME_ID } from "./home/home-tab";
import {
  activateTab,
  closeOtherTabs,
  closeTab,
  deactivateTabs,
  emptyTabs,
  keepTab,
  moveTab,
  openTab,
  parseTabs,
  retainTabs,
  type TabsState,
} from "./tabs";
import { recordTabUse } from "@/lib/tab-usage";

/** Naming a new file or folder, or renaming one, in place in the tree. */
export type EditIntent =
  | { mode: "rename"; nodeId: string }
  | { mode: "create"; parentId: string; kind: "file" | "folder" };

/** Unsaved text, and the version it was based on (the save's `baseVersion`). */
export interface Draft {
  text: string;
  baseVersion: number;
}

/**
 * The files screen's state for one workspace: open tabs, the tree's open folders and selection,
 * edits in progress and what the person kept. Tabs, open folders, kept versions and the history
 * drawer are remembered on this device.
 */
export interface FilesState {
  tabs: TabsState;
  expanded: ReadonlySet<string>;
  selectedId: string | null;
  edit: EditIntent | null;
  historyOpen: boolean;
  /** Per file: preview or edit. Markdown and sheets start in preview, other text in edit. */
  modes: Readonly<Record<string, "preview" | "edit">>;
  /** Per file: an older version opened from the history. Absent for the newest. */
  viewing: Readonly<Record<string, number>>;
  drafts: Readonly<Record<string, Draft>>;
  kept: KeptVersions;
}

function without<T>(record: Readonly<Record<string, T>>, key: string): Readonly<Record<string, T>> {
  if (!(key in record)) return record;
  const { [key]: _removed, ...rest } = record;
  return rest;
}

/** The entries whose file still exists; the same record when none is gone. */
function retained<T>(record: Readonly<Record<string, T>>, exists: (id: string) => boolean): Readonly<Record<string, T>> {
  const ids = Object.keys(record);
  if (ids.every(exists)) return record;
  return Object.fromEntries(ids.filter(exists).map((id) => [id, record[id]!]));
}

export class FilesStore {
  readonly #keys: { tabs: string; expanded: string; kept: string; history: string };
  readonly #listeners = new Set<() => void>();
  #state: FilesState;

  readonly #workspaceId: string;

  constructor(workspaceId: string) {
    this.#workspaceId = workspaceId;
    const prefix = `otterflo.files.${workspaceId}`;
    // Per person too: tabs and folders name their items (lib/person-storage.ts).
    this.#keys = {
      tabs: personKey(`${prefix}.tabs`),
      expanded: personKey(`${prefix}.expanded`),
      kept: personKey(`${prefix}.kept`),
      history: personKey(`${prefix}.history`),
    };
    const tabs = parseTabs(readStored<unknown>(this.#keys.tabs, emptyTabs, (value): value is unknown => true));
    this.#state = {
      tabs,
      expanded: new Set(readStored(this.#keys.expanded, [], isStringArray)),
      selectedId: tabs.active,
      edit: null,
      historyOpen: readStored(this.#keys.history, false, isBoolean),
      modes: {},
      viewing: {},
      drafts: {},
      kept: parseKept(readStored<unknown>(this.#keys.kept, {}, (value): value is unknown => true)),
    };
  }

  getSnapshot = (): FilesState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #set(patch: Partial<FilesState>): void {
    const next = { ...this.#state, ...patch };
    if (patch.tabs && patch.tabs !== this.#state.tabs) writeStored(this.#keys.tabs, patch.tabs);
    if (patch.expanded && patch.expanded !== this.#state.expanded) writeStored(this.#keys.expanded, [...patch.expanded]);
    if (patch.kept && patch.kept !== this.#state.kept) writeStored(this.#keys.kept, patch.kept);
    if (patch.historyOpen !== undefined && patch.historyOpen !== this.#state.historyOpen) {
      writeStored(this.#keys.history, patch.historyOpen);
    }
    this.#state = next;
    for (const listener of this.#listeners) listener();
  }

  /**
   * Opens a file in a tab and selects it; `reveal` opens the folders above it. `preview`: in the
   * preview tab (a single click in the tree, ./tabs.ts); without it the tab sticks.
   */
  openFile(id: string, options: { background?: boolean; reveal?: readonly string[]; preview?: boolean } = {}): void {
    const tabs = openTab(this.#state.tabs, id, { background: options.background, preview: options.preview });
    if (!options.background) recordTabUse("files", this.#workspaceId, id);
    const expanded = options.reveal?.length ? this.#expand(options.reveal) : this.#state.expanded;
    this.#set({ tabs, expanded, selectedId: options.background ? this.#state.selectedId : id });
  }

  closeFile(id: string): void {
    const tabs = closeTab(this.#state.tabs, id);
    this.#set({
      tabs,
      selectedId: this.#state.selectedId === id ? tabs.active : this.#state.selectedId,
      modes: without(this.#state.modes, id),
      viewing: without(this.#state.viewing, id),
      drafts: without(this.#state.drafts, id),
    });
  }

  closeOthers(id: string): void {
    const keep = (record: Readonly<Record<string, unknown>>) => (id in record ? { [id]: record[id] } : {});
    this.#set({
      tabs: closeOtherTabs(this.#state.tabs, id),
      modes: keep(this.#state.modes) as FilesState["modes"],
      viewing: keep(this.#state.viewing) as FilesState["viewing"],
      drafts: keep(this.#state.drafts) as FilesState["drafts"],
    });
  }

  /** Makes a preview tab stick (double-click, Keep open, the first edit). */
  keepTab(id: string): void {
    const tabs = keepTab(this.#state.tabs, id);
    if (tabs !== this.#state.tabs) this.#set({ tabs });
  }

  activate(id: string): void {
    recordTabUse("files", this.#workspaceId, id);
    this.#set({ tabs: activateTab(this.#state.tabs, id), selectedId: id });
  }

  /** Files Home (features/files/home): no tab in view, the tabs kept for the next file, its row selected. */
  goHome(): void {
    const tabs = deactivateTabs(this.#state.tabs);
    if (tabs !== this.#state.tabs || this.#state.selectedId !== HOME_ID) this.#set({ tabs, selectedId: HOME_ID });
  }

  moveTab(id: string, toIndex: number): void {
    this.#set({ tabs: moveTab(this.#state.tabs, id, toIndex) });
  }

  /**
   * Drops tabs, selection, edits, open folders, unsaved drafts, modes and old versions in view for
   * files that are gone. A draft of a deleted file can't be saved, and it would keep the page
   * asking before every unload.
   */
  prune(exists: (id: string) => boolean): void {
    const state = this.#state;
    const tabs = retainTabs(state.tabs, exists);
    const selectedId = state.selectedId && !exists(state.selectedId) ? tabs.active : state.selectedId;
    const edit = state.edit;
    const editGone = edit && !exists(edit.mode === "rename" ? edit.nodeId : edit.parentId);
    const expandedGone = [...state.expanded].some((id) => !exists(id));
    const drafts = retained(state.drafts, exists);
    const modes = retained(state.modes, exists);
    const viewing = retained(state.viewing, exists);
    const unchanged =
      tabs === state.tabs &&
      selectedId === state.selectedId &&
      !editGone &&
      !expandedGone &&
      drafts === state.drafts &&
      modes === state.modes &&
      viewing === state.viewing;
    if (unchanged) return;
    this.#set({
      tabs,
      selectedId,
      edit: editGone ? null : edit,
      drafts,
      modes,
      viewing,
      ...(expandedGone ? { expanded: new Set([...state.expanded].filter(exists)) } : {}),
    });
  }

  select(id: string | null): void {
    if (id !== this.#state.selectedId) this.#set({ selectedId: id });
  }

  #expand(ids: readonly string[]): ReadonlySet<string> {
    if (ids.every((id) => this.#state.expanded.has(id))) return this.#state.expanded;
    return new Set([...this.#state.expanded, ...ids]);
  }

  setExpanded(id: string, open: boolean): void {
    if (this.#state.expanded.has(id) === open) return;
    const expanded = new Set(this.#state.expanded);
    if (open) expanded.add(id);
    else expanded.delete(id);
    this.#set({ expanded });
  }

  expand(ids: readonly string[]): void {
    const expanded = this.#expand(ids);
    if (expanded !== this.#state.expanded) this.#set({ expanded });
  }

  startEdit(edit: EditIntent | null): void {
    const expanded = edit?.mode === "create" ? this.#expand([edit.parentId]) : this.#state.expanded;
    this.#set({ edit, expanded });
  }

  setHistoryOpen(open: boolean): void {
    this.#set({ historyOpen: open });
  }

  setMode(id: string, mode: "preview" | "edit"): void {
    if (this.#state.modes[id] !== mode) this.#set({ modes: { ...this.#state.modes, [id]: mode } });
  }

  /** Shows an older version from the history, or the newest with null. */
  view(id: string, version: number | null): void {
    if (version === null) this.#set({ viewing: without(this.#state.viewing, id) });
    else if (this.#state.viewing[id] !== version) this.#set({ viewing: { ...this.#state.viewing, [id]: version } });
  }

  setDraft(id: string, draft: Draft | null): void {
    if (draft === null) this.#set({ drafts: without(this.#state.drafts, id) });
    // The first change to a file in the preview tab makes it stick.
    else this.#set({ drafts: { ...this.#state.drafts, [id]: draft }, tabs: keepTab(this.#state.tabs, id) });
  }

  keep(id: string, version: number): void {
    const kept = keepVersion(this.#state.kept, id, version);
    if (kept !== this.#state.kept) this.#set({ kept });
  }

  /** Keep all: every file's version in one write of the kept map. */
  keepMany(entries: ReadonlyArray<{ nodeId: string; version: number }>): void {
    const kept = keepVersions(this.#state.kept, entries);
    if (kept !== this.#state.kept) this.#set({ kept });
  }
}

const stores = new Map<string, FilesStore>();

/** The files store of a workspace for the signed-in person; one each for the life of the page. */
export function filesStore(workspaceId: string): FilesStore {
  const key = `${storagePerson() ?? ""}:${workspaceId}`;
  let store = stores.get(key);
  if (!store) {
    store = new FilesStore(workspaceId);
    stores.set(key, store);
  }
  return store;
}

export function useFilesState(workspaceId: string): FilesState {
  const store = filesStore(workspaceId);
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}
