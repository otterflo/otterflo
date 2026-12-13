import type { Author } from "@/lib/storage/types";
import { AUTOSAVE_MS, retryDelay } from "@/features/files/editor/autosave";
import type { SaveOutcome } from "@/features/files/use-file-actions";
import type { KindDesign } from "./registry";

/*
 * A CAD model's or circuit board's text files (contracts/design.md, "Kinds"), as the open design
 * holds them: read from storage at the versions the tree knows, edited here, and saved as any
 * text file is, with a base version. Edits in the Code view autosave after a pause; a kind's View
 * writes (`write`) save sooner. Someone else's save while this tab has unsaved text is a
 * conflict: that file waits for the person (Show theirs / Keep mine), as the text editor does.
 * Outside React; KindView reads it through useSyncExternalStore.
 */

/** A file at the design's top as the tree has it. */
export interface TreeFile {
  name: string;
  nodeId: string;
  version: number | null;
}

export interface KindFilesDeps {
  /** A file's text at a version. */
  read(nodeId: string, version: number): Promise<string>;
  /** A save over `baseVersion` (useFileActions().save): a conflict comes back, not thrown. */
  save(nodeId: string, text: string, baseVersion: number, mediaType: string, options: { quiet: boolean }): Promise<SaveOutcome>;
  /** Makes a file at the design's top that isn't there yet. */
  create(name: string, text: string, mediaType: string): Promise<{ nodeId: string; version: number }>;
}

export type KindSaveState = "saved" | "saving" | "unsaved";

export interface KindFilesState {
  files: KindDesign["files"];
  /** Every file there is has been read once. */
  loaded: boolean;
  saveState: KindSaveState;
  /** The first file someone else saved over this tab's unsaved text. */
  conflict: { name: string; by: Pick<Author, "name" | "agent" | "device"> | null } | null;
}

interface Slot {
  name: string;
  nodeId: string | null;
  /** The newest version the tree has seen. */
  latest: number | null;
  base: { text: string; version: number } | null;
  draft: string | null;
  loading: boolean;
  saving: boolean;
  failed: boolean;
  failures: number;
  conflict: { version: number; by: Pick<Author, "name" | "agent" | "device"> | null } | null;
  /** `write`s waiting for the save that includes their text. */
  waiters: Array<() => void>;
}

/** How soon a kind's View's write saves: sliders and drags write often. */
export const WRITE_DELAY_MS = 250;

/** A text file's media type, by its ending. */
export function kindMediaType(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "text/javascript";
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".md")) return "text/markdown";
  if (lower.endsWith(".csv")) return "text/csv";
  return "text/plain";
}

/** Names a design's Code view and files cover: text at its top (sources, JSON, notes), never exports. */
export function isKindTextName(name: string): boolean {
  return /\.(js|mjs|json|md|txt|csv)$/i.test(name);
}

export class KindFilesSession {
  #deps: KindFilesDeps;
  #slots = new Map<string, Slot>();
  #timers = new Map<string, ReturnType<typeof setTimeout>>();
  #listeners = new Set<() => void>();
  #disposed = false;
  #snapshot: KindFilesState;

  constructor(deps: KindFilesDeps) {
    this.#deps = deps;
    this.#snapshot = this.#build();
  }

  setDeps(deps: KindFilesDeps): void {
    this.#deps = deps;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  getSnapshot = (): KindFilesState => this.#snapshot;

  #emit(): void {
    if (this.#disposed) return;
    this.#snapshot = this.#build();
    for (const listener of this.#listeners) listener();
  }

  #build(): KindFilesState {
    const files: KindDesign["files"] = {};
    let conflict: KindFilesState["conflict"] = null;
    let busy = false;
    let unsaved = false;
    let loaded = true;
    for (const slot of this.#slots.values()) {
      files[slot.name] = { nodeId: slot.nodeId, text: slot.draft ?? slot.base?.text ?? "", version: slot.base?.version ?? 0 };
      if (slot.conflict && !conflict) conflict = { name: slot.name, by: slot.conflict.by };
      if (slot.conflict || slot.failures > 0) unsaved = true;
      if (slot.saving || slot.draft !== null) busy = true;
      if (slot.nodeId && !slot.base && !slot.failed) loaded = false;
    }
    return { files, loaded, conflict, saveState: unsaved ? "unsaved" : busy ? "saving" : "saved" };
  }

  #slot(name: string): Slot {
    let slot = this.#slots.get(name);
    if (!slot) {
      slot = { name, nodeId: null, latest: null, base: null, draft: null, loading: false, saving: false, failed: false, failures: 0, conflict: null, waiters: [] };
      this.#slots.set(name, slot);
    }
    return slot;
  }

  /**
   * Follows the tree: new files and newer versions load (a file with unsaved text here keeps it,
   * and its save will meet the newer version as a conflict). `wanted` are always listed, as empty
   * files with no node until they exist (a kind's sourceFiles).
   */
  sync(files: readonly TreeFile[], wanted: readonly string[] = []): void {
    if (this.#disposed) return;
    let changed = false;
    const present = new Set<string>();
    for (const file of files) {
      present.add(file.name);
      const slot = this.#slot(file.name);
      if (slot.nodeId !== file.nodeId) {
        // Made since (by this tab or anyone), or replaced: read it from scratch, keeping any text typed here.
        if (slot.nodeId !== null) slot.base = null;
        slot.nodeId = file.nodeId;
        slot.failed = false;
        changed = true;
      }
      slot.latest = file.version;
      if (slot.latest !== null && !slot.loading && !slot.saving && (!slot.base || (slot.draft === null && slot.latest > slot.base.version))) void this.#load(slot, slot.latest);
    }
    for (const [name, slot] of [...this.#slots]) {
      if (present.has(name) || slot.saving) continue;
      if (wanted.includes(name) || slot.draft !== null) {
        // Gone, or never made: it stays listed, empty, and a save makes it again.
        if (slot.nodeId !== null) {
          slot.nodeId = null;
          slot.base = null;
          slot.latest = null;
          changed = true;
        }
        continue;
      }
      this.#clearTimer(name);
      this.#slots.delete(name);
      changed = true;
    }
    for (const name of wanted) {
      if (!this.#slots.has(name)) {
        this.#slot(name);
        changed = true;
      }
    }
    if (changed) this.#emit();
  }

  async #load(slot: Slot, version: number): Promise<void> {
    const nodeId = slot.nodeId;
    if (!nodeId) return;
    slot.loading = true;
    try {
      const text = await this.#deps.read(nodeId, version);
      if (this.#slots.get(slot.name) !== slot || slot.nodeId !== nodeId) return;
      if (!slot.base || version >= slot.base.version) slot.base = { text, version };
      // Its own save came back as this version: nothing typed is lost.
      if (slot.draft === text) slot.draft = null;
      slot.failed = false;
    } catch {
      slot.failed = true;
    } finally {
      slot.loading = false;
      this.#emit();
    }
    if (slot.draft === null && slot.latest !== null && slot.base && slot.latest > slot.base.version) void this.#load(slot, slot.latest);
  }

  /** The Code view's edit: autosaves after a pause. */
  set(name: string, text: string): void {
    this.#edit(name, text, AUTOSAVE_MS);
  }

  /**
   * A kind's View's write (params.json from a slider, layout.json after a drag): shows at once and
   * saves soon. Resolves once a save with this text has finished, saved or not (a failure or a
   * conflict shows in the bar, as for any file). Never rejects.
   */
  write(name: string, text: string): Promise<void> {
    if (this.#disposed) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const slot = this.#slot(name);
      slot.waiters.push(resolve);
      this.#edit(name, text, WRITE_DELAY_MS);
      if (slot.draft === null && !slot.saving) this.#settle(slot);
    });
  }

  #edit(name: string, text: string, delay: number): void {
    if (this.#disposed) return;
    const slot = this.#slot(name);
    slot.draft = slot.base && slot.base.text === text ? null : text;
    if (slot.draft !== null && !slot.conflict) this.#schedule(name, slot.failures > 0 ? retryDelay(slot.failures) : delay);
    this.#emit();
  }

  #settle(slot: Slot): void {
    const waiters = slot.waiters;
    slot.waiters = [];
    for (const resolve of waiters) resolve();
  }

  #clearTimer(name: string): void {
    const timer = this.#timers.get(name);
    if (timer) clearTimeout(timer);
    this.#timers.delete(name);
  }

  #schedule(name: string, delay: number): void {
    this.#clearTimer(name);
    this.#timers.set(
      name,
      setTimeout(() => void this.#save(name), delay),
    );
  }

  async #save(name: string, force = false): Promise<void> {
    this.#timers.delete(name);
    const slot = this.#slots.get(name);
    if (!slot || slot.saving || slot.draft === null) return;
    if (slot.conflict && !force) return;
    if (slot.nodeId && !slot.base) {
      // Not read yet: the save waits for the version it goes over.
      this.#schedule(name, AUTOSAVE_MS);
      return;
    }
    const text = slot.draft;
    slot.saving = true;
    this.#emit();
    const mediaType = kindMediaType(name);
    let saved = false;
    try {
      if (!slot.nodeId) {
        const made = await this.#deps.create(name, text, mediaType);
        if (this.#slots.get(name) !== slot) return;
        slot.nodeId = made.nodeId;
        slot.base = { text, version: made.version };
        slot.latest = Math.max(slot.latest ?? 0, made.version);
        slot.failures = 0;
        saved = true;
      } else {
        const base = force && slot.conflict ? slot.conflict.version : slot.base!.version;
        const outcome = await this.#deps.save(slot.nodeId, text, base, mediaType, { quiet: slot.failures > 0 });
        if (this.#slots.get(name) !== slot) return;
        if (outcome.result) {
          slot.base = { text, version: outcome.result.version.version };
          slot.latest = Math.max(slot.latest ?? 0, outcome.result.version.version);
          slot.conflict = null;
          slot.failures = 0;
          saved = true;
        } else if (outcome.conflict) {
          slot.conflict = { version: outcome.conflict.current.version, by: outcome.conflict.current.createdBy ?? null };
        } else {
          slot.failures += 1;
        }
      }
    } catch {
      slot.failures += 1;
    } finally {
      slot.saving = false;
    }
    if (saved && slot.draft === text) slot.draft = null;
    this.#emit();
    if (slot.draft !== null && !slot.conflict) this.#schedule(name, slot.failures > 0 ? retryDelay(slot.failures) : WRITE_DELAY_MS);
    else this.#settle(slot);
    // A version that came in while it saved.
    if (slot.draft === null && slot.base && slot.latest !== null && slot.latest > slot.base.version && !slot.loading) void this.#load(slot, slot.latest);
  }

  /** Someone else saved first: their text, this tab's dropped. */
  showTheirs(name: string): void {
    const slot = this.#slots.get(name);
    if (!slot?.conflict) return;
    const version = Math.max(slot.conflict.version, slot.latest ?? 0);
    slot.conflict = null;
    slot.draft = null;
    slot.latest = version;
    this.#settle(slot);
    this.#emit();
    if (slot.nodeId) void this.#load(slot, version);
  }

  /** Someone else saved first: this tab's text, saved over theirs. */
  keepMine(name: string): void {
    const slot = this.#slots.get(name);
    if (!slot?.conflict) return;
    void this.#save(name, true);
  }

  /** Saves what waits now: leaving the design, or Retry. */
  flush(): void {
    for (const slot of this.#slots.values()) {
      if (slot.draft !== null && !slot.saving && !slot.conflict) {
        this.#clearTimer(slot.name);
        void this.#save(slot.name);
      }
    }
  }

  get dirty(): boolean {
    return [...this.#slots.values()].some((slot) => slot.draft !== null || slot.saving);
  }

  /** Opens it again after a dispose (React's development double mount). */
  start(): void {
    if (!this.#disposed) return;
    this.#disposed = false;
    this.#emit();
  }

  dispose(): void {
    this.flush();
    this.#disposed = true;
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
    for (const slot of this.#slots.values()) this.#settle(slot);
  }
}
