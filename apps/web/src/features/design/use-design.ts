import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  applyOps,
  brandCss,
  freeArtboardFileName,
  mergeManifest,
  newId,
  parseArtboard,
  parseManifest,
  parseTokens,
  sanitizeArtboard,
  serializeManifest,
  type BrandKit,
  type DesignManifest,
  type DesignOp,
  type ParsedArtboard,
} from "@otterflo/design";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import type { StorageClient } from "@/lib/storage/client";
import type { StorageNode } from "@/lib/storage/types";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { childrenOf, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { fileTextQuery } from "@/features/files/content";
import { AUTOSAVE_MS, retryDelay } from "@/features/files/editor/autosave";
import { nodeDelta, removedDelta } from "@/features/files/tree-ops";
import { useFileActions, type FileActions } from "@/features/files/use-file-actions";
import { useCanWrite } from "@/features/files/use-teams";
import type { Point } from "./canvas/geometry";
import type { CanvasArtboard, LoadedDesign } from "./extensions";
import {
  ASSETS_FOLDER,
  ARTBOARDS_FOLDER,
  DEFAULT_KIT_PATH,
  designFiles,
  freeArtboardId,
  freeAssetName,
  kitFile,
  kitFiles,
  MANIFEST_NAME,
  orderArtboards,
  orderWith,
  type DesignFiles,
} from "./model/design-files";
import {
  applyEdit,
  canRedo,
  canUndo,
  isDirty,
  loadedEdits,
  rebaseEdits,
  redoEdit,
  replaceHtml,
  savedEdits,
  undoEdit,
  type ApplyOutcome,
  type ArtboardEdits,
  type DesignEngine,
} from "./model/edits";
import { useBlobUrls, type BlobSource } from "./model/use-blob-urls";

/*
 * A design open on the canvas (contracts/design.md; W105): its artboards, manifest, brand kit
 * and assets, read through the storage service as Files reads any file, and every edit saved the
 * same way. Each artboard has its own autosave (800 ms, with `baseVersion`), its own undo and
 * redo, and is reloaded and rebased when someone else saves it. `design.json` writes merge.
 */

const HTML = "text/html";
const JSON_TYPE = "application/json";

/** The package's functions for one artboard: its id keeps the root's oid right. */
export function engineFor(id: string): DesignEngine {
  return {
    applyOps: (html, ops) => applyOps(html, ops, { id }),
    parseArtboard: (html) => parseArtboard(html, { id }),
  };
}

export function sanitizeFor(id: string, html: string): string {
  return sanitizeArtboard(html, { id }).html;
}

interface ArtboardSlot {
  id: string;
  nodeId: string;
  /** The newest version the tree has seen. */
  version: number | null;
  edits: ArtboardEdits | null;
  view: CanvasArtboard | null;
  loading: boolean;
  saving: boolean;
  failures: number;
  error: boolean;
}

interface ManifestSlot {
  nodeId: string | null;
  version: number | null;
  /** The server's, as last read. */
  base: DesignManifest;
  /** What this tab wants; written merged onto the newest. */
  mine: DesignManifest;
  /** What `mine` was made from, so a removal stays removed in the merge. */
  ancestor: DesignManifest;
  changes: number;
  saving: boolean;
  loaded: boolean;
  failures: number;
}

export type SaveState = "saved" | "saving" | "unsaved";

export interface DesignState {
  artboards: CanvasArtboard[];
  manifest: DesignManifest;
  manifestNodeId: string | null;
  /** Every artboard the tree lists has loaded once. */
  loaded: boolean;
  saveState: SaveState;
  canUndo: boolean;
  canRedo: boolean;
}

interface SessionDeps {
  folderId: string;
  workspaceId: string;
  storage: StorageClient;
  queryClient: QueryClient;
  actions: FileActions;
  tree: () => TreeState | undefined;
  applyNode(node: StorageNode): void;
  dropNode(nodeId: string): void;
}

const emptyManifest = (): DesignManifest => parseManifest(null);

function escapeAttr(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function droppedNote(count: number): string {
  return count === 1 ? "1 change didn't apply: the layer was deleted" : `${count} changes didn't apply: their layers were deleted`;
}

/**
 * The design's live state, outside React: loading, the edits of each artboard, saving and
 * conflicts. The view reads it through `useSyncExternalStore`.
 */
export class DesignSession {
  #deps: SessionDeps;
  #slots = new Map<string, ArtboardSlot>();
  #timers = new Map<string, ReturnType<typeof setTimeout>>();
  #listeners = new Set<() => void>();
  #manifest: ManifestSlot = {
    nodeId: null,
    version: null,
    base: emptyManifest(),
    mine: emptyManifest(),
    ancestor: emptyManifest(),
    changes: 0,
    saving: false,
    loaded: false,
    failures: 0,
  };
  #manifestTimer: ReturnType<typeof setTimeout> | null = null;
  /** Artboards in the order they were edited, for ⌘Z across them; each keeps its own stack. */
  #undoOrder: string[] = [];
  #redoOrder: string[] = [];
  /** Artboard files this tab is making or removing, until the tree catches up. */
  #pendingCreate = new Set<string>();
  /**
   * The id each artboard file has had here, by its node id: a file Otterflo renames after its
   * artboard keeps its id (and its edits) until design.json records the new name.
   */
  #known = new Map<string, string>();
  #disposed = false;
  #snapshot: DesignState;

  constructor(deps: SessionDeps) {
    this.#deps = deps;
    this.#snapshot = this.#build();
  }

  setDeps(deps: SessionDeps): void {
    this.#deps = deps;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  getSnapshot = (): DesignState => this.#snapshot;

  #emit(): void {
    if (this.#disposed) return;
    this.#snapshot = this.#build();
    for (const listener of this.#listeners) listener();
  }

  #view(slot: ArtboardSlot): CanvasArtboard | null {
    if (!slot.edits) return null;
    if (slot.view && slot.view.html === slot.edits.html && slot.view.version === slot.edits.baseVersion) return slot.view;
    let tree: ParsedArtboard;
    try {
      tree = parseArtboard(slot.edits.html, { id: slot.id });
    } catch {
      return slot.view;
    }
    slot.view = { id: slot.id, nodeId: slot.nodeId, version: slot.edits.baseVersion, html: slot.edits.html, tree };
    return slot.view;
  }

  #build(): DesignState {
    const views = [...this.#slots.values()].map((slot) => this.#view(slot)).filter((view): view is CanvasArtboard => view !== null);
    const artboards = orderArtboards(views, this.#manifest.mine.order, (view) => view.tree.name ?? view.id);
    const slots = [...this.#slots.values()];
    const unsaved = slots.some((slot) => slot.failures > 0 || slot.error) || this.#manifest.failures > 0;
    const busy = slots.some((slot) => slot.saving || isDirty(slot.edits ?? undefined)) || this.#manifest.saving || this.#manifest.changes > 0;
    return {
      artboards,
      manifest: this.#manifest.mine,
      manifestNodeId: this.#manifest.nodeId,
      loaded: this.#manifest.loaded && slots.every((slot) => slot.edits !== null || slot.error),
      saveState: unsaved ? "unsaved" : busy ? "saving" : "saved",
      canUndo: this.#undoOrder.some((id) => canUndo(this.#slots.get(id)?.edits ?? undefined)),
      canRedo: this.#redoOrder.some((id) => canRedo(this.#slots.get(id)?.edits ?? undefined)),
    };
  }

  // Loading ----------------------------------------------------------------------------------

  /** The ids artboard files have had here, by node id, for `designFiles` to keep them. */
  knownIds(): ReadonlyMap<string, string> {
    return this.#known;
  }

  /** Forgets an artboard's slot. */
  #drop(id: string): void {
    const slot = this.#slots.get(id);
    this.#clearTimer(id);
    this.#slots.delete(id);
    if (slot && this.#known.get(slot.nodeId) === id) this.#known.delete(slot.nodeId);
  }

  /**
   * Follows the tree: new artboards load, newer versions rebase, removed ones go. `files` comes
   * with ids read from design.json, so no artboard is made until it has loaded: ids never flip.
   */
  sync(files: DesignFiles): void {
    if (this.#disposed) return;
    this.#syncManifest(files);
    if (files.manifest && !this.#manifest.loaded) return;
    let changed = false;
    const present = new Set<string>();
    const ids = new Map(files.artboards.map((file) => [file.node.id, file.id]));
    for (const [id, slot] of [...this.#slots]) {
      const now = ids.get(slot.nodeId);
      // design.json gives the file another id than it had here: it is that artboard now.
      if (now !== undefined && now !== id) {
        this.#drop(id);
        changed = true;
      }
    }
    for (const file of files.artboards) {
      present.add(file.id);
      this.#known.set(file.node.id, file.id);
      const version = file.node.version ?? null;
      let slot = this.#slots.get(file.id);
      if (slot && slot.nodeId !== file.node.id) {
        // The file was replaced (deleted and made again): start over.
        this.#clearTimer(file.id);
        slot = undefined;
      }
      if (!slot) {
        slot = { id: file.id, nodeId: file.node.id, version, edits: null, view: null, loading: false, saving: false, failures: 0, error: false };
        this.#slots.set(file.id, slot);
        changed = true;
      }
      slot.version = version;
      this.#pendingCreate.delete(file.id);
      if (!slot.edits && !slot.loading && version !== null) void this.#load(slot, version);
      else if (slot.edits && version !== null && version > slot.edits.baseVersion && !slot.saving && !slot.loading) void this.#incoming(slot, version);
    }
    for (const id of [...this.#slots.keys()]) {
      if (present.has(id) || this.#pendingCreate.has(id)) continue;
      this.#drop(id);
      changed = true;
    }
    if (changed) this.#emit();
  }

  async #fetchHtml(slot: ArtboardSlot, version: number): Promise<string> {
    const { storage, workspaceId, queryClient } = this.#deps;
    const content = await queryClient.fetchQuery(fileTextQuery(storage, workspaceId, slot.nodeId, version));
    return sanitizeFor(slot.id, content.text);
  }

  async #load(slot: ArtboardSlot, version: number): Promise<void> {
    slot.loading = true;
    try {
      const html = await this.#fetchHtml(slot, version);
      if (this.#slots.get(slot.id) !== slot) return;
      slot.edits = slot.edits ? rebaseEdits(slot.edits, html, version, engineFor(slot.id)).edits : loadedEdits(html, version);
      slot.error = false;
    } catch {
      slot.error = true;
    } finally {
      slot.loading = false;
      this.#emit();
    }
    // A newer version may have arrived while this one loaded.
    if (slot.edits && slot.version !== null && slot.version > slot.edits.baseVersion) void this.#incoming(slot, slot.version);
  }

  /** Someone else saved the artboard: reload it, and apply the unsaved edits again on top. */
  async #incoming(slot: ArtboardSlot, version: number): Promise<void> {
    if (!slot.edits || slot.loading || slot.saving) return;
    slot.loading = true;
    try {
      const html = await this.#fetchHtml(slot, version);
      if (this.#slots.get(slot.id) !== slot || !slot.edits) return;
      if (version <= slot.edits.baseVersion) return;
      const { edits, dropped } = rebaseEdits(slot.edits, html, version, engineFor(slot.id));
      slot.edits = edits;
      if (dropped > 0) toast(droppedNote(dropped));
      if (isDirty(edits)) this.#schedule(slot.id);
    } catch {
      // The next change event tries again.
    } finally {
      slot.loading = false;
      this.#emit();
    }
  }

  #syncManifest(files: DesignFiles): void {
    const manifest = this.#manifest;
    const node = files.manifest;
    if (!node) {
      if (!manifest.loaded) {
        manifest.loaded = true;
        this.#emit();
      }
      return;
    }
    manifest.nodeId = node.id;
    const version = node.version ?? null;
    if (version === null || version === manifest.version || manifest.saving) return;
    manifest.version = version;
    const { storage, workspaceId, queryClient } = this.#deps;
    void queryClient
      .fetchQuery(fileTextQuery(storage, workspaceId, node.id, version))
      .then((content) => {
        if (this.#manifest.version !== version) return;
        const parsed = parseManifest(content.text);
        this.#manifest.base = parsed;
        if (this.#manifest.changes === 0) {
          this.#manifest.mine = parsed;
          this.#manifest.ancestor = parsed;
        }
        this.#manifest.loaded = true;
        this.#emit();
      })
      .catch(() => {
        this.#manifest.loaded = true;
        this.#emit();
      });
  }

  // Editing ----------------------------------------------------------------------------------

  /** Applies operations to one artboard: undo history, the canvas, and autosave. */
  apply(artboard: string, ops: readonly DesignOp[]): ApplyOutcome | null {
    const slot = this.#slots.get(artboard);
    if (!slot?.edits || ops.length === 0) return null;
    const outcome = applyEdit(slot.edits, ops, engineFor(artboard));
    if (outcome.edits === slot.edits) return outcome;
    slot.edits = outcome.edits;
    this.#pushUndo(artboard);
    this.#schedule(artboard);
    this.#emit();
    return outcome;
  }

  /** The HTML view's edit: the whole artboard, sanitized. */
  replaceHtml(artboard: string, html: string): void {
    const slot = this.#slots.get(artboard);
    if (!slot?.edits) return;
    const next = replaceHtml(slot.edits, sanitizeFor(artboard, html));
    if (next === slot.edits) return;
    slot.edits = next;
    this.#pushUndo(artboard);
    this.#schedule(artboard);
    this.#emit();
  }

  #pushUndo(artboard: string): void {
    this.#undoOrder = [...this.#undoOrder.filter((id) => id !== artboard), artboard];
    this.#redoOrder = [];
  }

  /** ⌘Z: the artboard edited last (or `prefer`, when it has something to undo). */
  undo(prefer?: string | null): string | null {
    const id = this.#pick(this.#undoOrder, (slot) => canUndo(slot.edits ?? undefined), prefer);
    const slot = id ? this.#slots.get(id) : undefined;
    if (!id || !slot?.edits) return null;
    slot.edits = undoEdit(slot.edits, engineFor(id));
    if (!canUndo(slot.edits)) this.#undoOrder = this.#undoOrder.filter((each) => each !== id);
    this.#redoOrder = [...this.#redoOrder.filter((each) => each !== id), id];
    this.#schedule(id);
    this.#emit();
    return id;
  }

  redo(prefer?: string | null): string | null {
    const id = this.#pick(this.#redoOrder, (slot) => canRedo(slot.edits ?? undefined), prefer);
    const slot = id ? this.#slots.get(id) : undefined;
    if (!id || !slot?.edits) return null;
    slot.edits = redoEdit(slot.edits, engineFor(id));
    if (!canRedo(slot.edits)) this.#redoOrder = this.#redoOrder.filter((each) => each !== id);
    this.#undoOrder = [...this.#undoOrder.filter((each) => each !== id), id];
    this.#schedule(id);
    this.#emit();
    return id;
  }

  #pick(order: readonly string[], ok: (slot: ArtboardSlot) => boolean, prefer?: string | null): string | null {
    if (prefer) {
      const slot = this.#slots.get(prefer);
      if (slot && ok(slot) && order.includes(prefer)) return prefer;
    }
    for (let index = order.length - 1; index >= 0; index -= 1) {
      const slot = this.#slots.get(order[index]!);
      if (slot && ok(slot)) return slot.id;
    }
    return null;
  }

  // Saving -----------------------------------------------------------------------------------

  #clearTimer(id: string): void {
    const timer = this.#timers.get(id);
    if (timer) clearTimeout(timer);
    this.#timers.delete(id);
  }

  #schedule(id: string, delay?: number): void {
    if (this.#disposed) return;
    this.#clearTimer(id);
    const slot = this.#slots.get(id);
    this.#timers.set(id, setTimeout(() => void this.#save(id), delay ?? (slot && slot.failures > 0 ? retryDelay(slot.failures) : AUTOSAVE_MS)));
  }

  async #save(id: string): Promise<void> {
    this.#timers.delete(id);
    const slot = this.#slots.get(id);
    if (!slot?.edits || slot.saving || !isDirty(slot.edits)) return;
    slot.saving = true;
    this.#emit();
    const sent = slot.edits.pending.length;
    const html = slot.edits.html;
    const outcome = await this.#deps.actions.save(slot.nodeId, html, slot.edits.baseVersion, HTML, { quiet: slot.failures > 0 });
    slot.saving = false;
    if (this.#slots.get(id) !== slot || !slot.edits) return;
    if (outcome.result) {
      slot.edits = savedEdits(slot.edits, html, outcome.result.version.version, sent);
      slot.version = Math.max(slot.version ?? 0, outcome.result.version.version);
      slot.failures = 0;
    } else if (outcome.conflict) {
      // Someone saved first: their version, with these edits again on top, then save that.
      const latest = outcome.conflict.current.version;
      try {
        const theirs = await this.#fetchHtml(slot, latest);
        const { edits, dropped } = rebaseEdits(slot.edits, theirs, latest, engineFor(id));
        slot.edits = edits;
        slot.version = Math.max(slot.version ?? 0, latest);
        if (dropped > 0) toast(droppedNote(dropped));
      } catch {
        slot.failures += 1;
      }
    } else {
      slot.failures += 1;
    }
    this.#emit();
    if (isDirty(slot.edits)) this.#schedule(id, slot.failures > 0 ? retryDelay(slot.failures) : outcome.conflict ? 0 : AUTOSAVE_MS);
    else if (slot.version !== null && slot.version > slot.edits.baseVersion) void this.#incoming(slot, slot.version);
  }

  /** Saves what's waiting now, instead of after the pause: leaving the design, or "Retry". */
  flush(): void {
    for (const [id, slot] of this.#slots) {
      if (isDirty(slot.edits ?? undefined) && !slot.saving) {
        this.#clearTimer(id);
        void this.#save(id);
      }
    }
    if (this.#manifest.changes > 0 && !this.#manifest.saving) {
      if (this.#manifestTimer) clearTimeout(this.#manifestTimer);
      void this.#saveManifest();
    }
  }

  get dirty(): boolean {
    return [...this.#slots.values()].some((slot) => isDirty(slot.edits ?? undefined) || slot.saving) || this.#manifest.changes > 0;
  }

  // The manifest -----------------------------------------------------------------------------

  /** Changes design.json; the write merges onto the newest version (contracts/design.md). */
  updateManifest(change: (manifest: DesignManifest) => DesignManifest): void {
    const next = change(this.#manifest.mine);
    if (next === this.#manifest.mine) return;
    this.#manifest.mine = next;
    this.#manifest.changes += 1;
    if (this.#manifestTimer) clearTimeout(this.#manifestTimer);
    this.#manifestTimer = setTimeout(() => void this.#saveManifest(), AUTOSAVE_MS);
    this.#emit();
  }

  /** The panel's order now: what `order` would be with every artboard listed. */
  currentOrder(): string[] {
    return this.#snapshot.artboards.map((artboard) => artboard.id);
  }

  async #saveManifest(): Promise<void> {
    const manifest = this.#manifest;
    if (manifest.saving || manifest.changes === 0) return;
    manifest.saving = true;
    this.#emit();
    const changes = manifest.changes;
    const { storage, actions, folderId } = this.#deps;
    let done = false;
    for (let attempt = 0; attempt < 4 && !done; attempt += 1) {
      try {
        let base = manifest.base;
        let version = manifest.version;
        if (manifest.nodeId) {
          const latest = await storage.getText(manifest.nodeId);
          base = parseManifest(latest.text);
          version = latest.version;
        }
        const merged = mergeManifest(base, manifest.mine, manifest.ancestor);
        const text = serializeManifest(merged);
        if (manifest.nodeId && version !== null) {
          const outcome = await actions.save(manifest.nodeId, text, version, JSON_TYPE, { quiet: true });
          if (outcome.conflict) continue;
          if (!outcome.result) break;
          manifest.version = outcome.result.version.version;
        } else {
          const result = await storage.createFile({ parentId: folderId, name: MANIFEST_NAME, body: text, mediaType: JSON_TYPE });
          this.#deps.applyNode(result.node);
          manifest.nodeId = result.node.id;
          manifest.version = result.version.version;
        }
        manifest.base = merged;
        manifest.ancestor = merged;
        if (manifest.changes === changes) manifest.mine = merged;
        done = true;
      } catch (error) {
        // Another tab made design.json first: read it and merge onto it.
        if (isApiError(error, "name_taken")) continue;
        break;
      }
    }
    manifest.saving = false;
    if (done) {
      manifest.failures = 0;
      manifest.changes = Math.max(0, manifest.changes - changes);
    } else {
      manifest.failures += 1;
    }
    this.#emit();
    if (manifest.changes > 0) {
      this.#manifestTimer = setTimeout(() => void this.#saveManifest(), done ? AUTOSAVE_MS : retryDelay(manifest.failures));
    }
  }

  // Artboards as files -----------------------------------------------------------------------

  async #folder(name: string, existing: TreeNode | null): Promise<string | null> {
    if (existing) return existing.id;
    const { storage, folderId } = this.#deps;
    try {
      const node = await storage.createNode({ parentId: folderId, name, kind: "folder" });
      this.#deps.applyNode(node);
      return node.id;
    } catch (error) {
      if (isApiError(error, "name_taken")) {
        const tree = this.#deps.tree();
        const files = tree ? designFiles(tree, folderId) : null;
        return (name === ARTBOARDS_FOLDER ? files?.artboardsFolder?.id : files?.assetsFolder?.id) ?? null;
      }
      throw error;
    }
  }

  /** The design's files as the tree has them now, with the ids this session reads. */
  #files(tree: TreeState): DesignFiles {
    return designFiles(tree, this.#deps.folderId, { manifest: this.#manifest.mine, known: this.#known });
  }

  /**
   * Makes an artboard: its file in `artboards/`, named after it (`instagram-post.html`, then
   * `instagram-post-2.html`), and its id at the end of the manifest's order (or `at` its place)
   * with its file in `files` (contracts/design.md, "Marked by design.json"). Without `html`, a white
   * artboard of the size. Answers its id.
   */
  async createArtboard(input: {
    name: string;
    width: number;
    height: number;
    x: number;
    y: number;
    preset?: string | null;
    html?: string;
    id?: string;
    at?: number;
  }): Promise<string | null> {
    const tree = this.#deps.tree();
    if (!tree) return null;
    const files = this.#files(tree);
    const taken = new Set([...this.#slots.keys(), ...files.artboards.map((file) => file.id)]);
    const id = input.id && !taken.has(input.id) ? input.id : freeArtboardId(taken, newId);
    const source =
      input.html ??
      `<div data-artboard data-oid="${id}" data-name="${escapeAttr(input.name)}"${input.preset ? ` data-preset="${escapeAttr(input.preset)}"` : ""} data-x="${Math.round(input.x)}" data-y="${Math.round(input.y)}" style="width: ${Math.round(input.width)}px; height: ${Math.round(input.height)}px; background: #FFFFFF;"></div>`;
    let html = sanitizeFor(id, source);
    if (input.html) {
      html = engineFor(id).applyOps(html, [{ op: "attrs", oid: id, attrs: { x: Math.round(input.x), y: Math.round(input.y) } }]).html;
    }
    this.#pendingCreate.add(id);
    try {
      const parentId = await this.#folder(ARTBOARDS_FOLDER, files.artboardsFolder);
      if (!parentId) throw new Error("The artboards folder is missing.");
      const names = new Set(files.artboardsFolder ? childrenOf(tree, files.artboardsFolder.id).map((child) => child.name) : []);
      // Named after the artboard as saved: pasted HTML may name it otherwise than `input.name`.
      const artboardName = engineFor(id).parseArtboard(html).name ?? input.name;
      let result: Awaited<ReturnType<StorageClient["createFile"]>> | null = null;
      for (let attempt = 0; !result; attempt += 1) {
        const name = freeArtboardFileName(artboardName, names);
        try {
          result = await this.#deps.storage.createFile({ parentId, name, body: html, mediaType: HTML });
        } catch (error) {
          // Someone named a file that way a moment ago: the next number.
          if (!isApiError(error, "name_taken") || attempt >= 5) throw error;
          names.add(name);
        }
      }
      const fileName = result.node.name;
      this.#known.set(result.node.id, id);
      const version = result.version.version;
      this.#slots.set(id, {
        id,
        nodeId: result.node.id,
        version,
        edits: loadedEdits(html, version),
        view: null,
        loading: false,
        saving: false,
        failures: 0,
        error: false,
      });
      this.#deps.applyNode(result.node);
      this.#list(id, fileName, input.at);
      this.#emit();
      return id;
    } catch (error) {
      this.#pendingCreate.delete(id);
      toast.error("Couldn't add the artboard", { description: error instanceof Error ? error.message : undefined });
      return null;
    }
  }

  /** Puts an artboard in design.json: its place in the order (the end without one) and its file. */
  #list(id: string, fileName: string, at?: number): void {
    const order = orderWith(this.currentOrder(), id, at);
    this.updateManifest((manifest) => ({ ...manifest, order, files: { ...manifest.files, [id]: fileName } }));
  }

  /** A copy of an artboard at a place on the canvas (⌘D on an artboard). */
  async duplicateArtboard(id: string, place: Point): Promise<string | null> {
    const view = this.#slots.get(id)?.view;
    if (!view) return null;
    const { name, width, height } = view.tree;
    return this.createArtboard({ name: name ?? "Artboard", width: width ?? 1080, height: height ?? 1080, ...place, html: view.html });
  }

  /** Deletes an artboard's file (softly). Answers how to bring it back, for Undo. */
  async deleteArtboard(id: string): Promise<(() => Promise<void>) | null> {
    const slot = this.#slots.get(id);
    if (!slot?.view) return null;
    const at = this.currentOrder().indexOf(id);
    this.#clearTimer(id);
    const ok = await this.#deps.actions.remove(slot.nodeId);
    if (!ok) return null;
    this.#drop(id);
    this.#undoOrder = this.#undoOrder.filter((each) => each !== id);
    this.#redoOrder = this.#redoOrder.filter((each) => each !== id);
    this.updateManifest((manifest) => {
      const { [id]: _gone, ...files } = manifest.files ?? {};
      return { ...manifest, order: manifest.order.filter((each) => each !== id), ...(manifest.files ? { files } : {}) };
    });
    this.#emit();
    return () => this.#bringBack(slot, at);
  }

  /** The same file again, with its history, its comments and what can be undone in it, at its place in the order. */
  async #bringBack(slot: ArtboardSlot, at: number): Promise<void> {
    const { id, nodeId } = slot;
    if (this.#slots.has(id)) return;
    let node: StorageNode;
    try {
      node = await this.#deps.storage.undelete(nodeId);
    } catch {
      // The file can't come back (its folder went too): a new one with what it held.
      const { html, tree } = slot.view!;
      await this.createArtboard({ id, at, name: tree.name ?? "Artboard", width: tree.width ?? 1080, height: tree.height ?? 1080, x: tree.x, y: tree.y, html });
      return;
    }
    this.#pendingCreate.add(id);
    this.#known.set(nodeId, id);
    this.#slots.set(id, { ...slot, loading: false, saving: false });
    if (canUndo(slot.edits ?? undefined)) this.#undoOrder = [...this.#undoOrder, id];
    this.#deps.applyNode(node);
    this.#emit();
    this.#list(id, node.name, at);
    if (isDirty(slot.edits ?? undefined)) this.#schedule(id);
  }

  /** Puts an image into `assets/` (⇧⌘K, or with a question): its `../assets/<name>`, and its file. */
  async uploadAsset(file: File): Promise<{ src: string; nodeId: string } | null> {
    const tree = this.#deps.tree();
    if (!tree) return null;
    const files = designFiles(tree, this.#deps.folderId);
    try {
      const parentId = await this.#folder(ASSETS_FOLDER, files.assetsFolder);
      if (!parentId) throw new Error("The assets folder is missing.");
      const name = freeAssetName(
        files.assets.map((asset) => asset.name),
        file.name,
      );
      const result = await this.#deps.storage.createFile({ parentId, name, body: file, mediaType: file.type || "application/octet-stream" });
      this.#deps.applyNode(result.node);
      return { src: `../assets/${name}`, nodeId: result.node.id };
    } catch (error) {
      toast.error(`Couldn't add “${file.name}”`, { description: error instanceof Error ? error.message : undefined });
      return null;
    }
  }

  /** The artboard's edits, for the HTML view and review. */
  edits(id: string): ArtboardEdits | null {
    return this.#slots.get(id)?.edits ?? null;
  }

  /** The view mounted (again: React's strict mode mounts twice in development). */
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
    // The manifest's timer may still fire once: its write merges, so it is safe to finish.
  }
}

/**
 * The kit's font files as document fonts (`blob:` URLs), for as long as the design is open.
 * Answers a number that grows as fonts finish loading, so the canvas measures again.
 */
function useKitFonts(kit: BrandKit | null, urls: ReadonlyMap<string, string>): number {
  const [loaded, setLoaded] = useState(0);
  useEffect(() => {
    if (!kit || typeof FontFace === "undefined" || !document.fonts) return;
    const faces: FontFace[] = [];
    for (const font of kit.fonts) {
      for (const file of font.files ?? []) {
        const url = urls.get(file);
        if (!url) continue;
        try {
          const face = new FontFace(font.family, `url("${url}")`, { weight: String(font.weight ?? 400), display: "block" });
          document.fonts.add(face);
          faces.push(face);
          void face.load().then(
            () => setLoaded((count) => count + 1),
            () => undefined,
          );
        } catch {
          // A family name the browser won't take: the artboard falls back to the next family.
        }
      }
    }
    return () => {
      for (const face of faces) document.fonts.delete(face);
    };
  }, [kit, urls]);
  return loaded;
}

export interface UseDesign {
  session: DesignSession;
  state: DesignState;
  design: LoadedDesign;
  /** The kit's variables, for each artboard's shadow root. */
  css: string;
  /** Grows as the kit's fonts load: text sizes change, so the canvas measures again. */
  fontsLoaded: number;
  readOnly: boolean;
  /** Every file in the design, by what it is. */
  files: DesignFiles;
}

/** Opens the design `node` (a folder holding design.json, or a legacy `.design` one) for the canvas. */
export function useDesign(node: TreeNode): UseDesign {
  const { workspace } = useActiveWorkspace();
  const storageSession = useWorkspaceStorage();
  const tree = useTreeState();
  const queryClient = useQueryClient();
  const actions = useFileActions();
  const canWrite = useCanWrite();
  const storage = storageSession?.storage ?? null;

  const deps = useMemo<SessionDeps | null>(() => {
    if (!storageSession) return null;
    return {
      folderId: node.id,
      workspaceId: workspace.id,
      storage: storageSession.storage,
      queryClient,
      actions,
      tree: () => storageSession.tree.getState(),
      applyNode: (stored) => {
        const delta = nodeDelta(storageSession.tree.getState(), stored);
        if (delta) storageSession.tree.load(delta);
      },
      dropNode: (nodeId) => {
        const delta = removedDelta(storageSession.tree.getState(), nodeId);
        if (delta) storageSession.tree.load(delta);
      },
    };
  }, [storageSession, node.id, workspace.id, queryClient, actions]);

  const [session] = useState(() => (deps ? new DesignSession(deps) : null));
  // The storage session exists before a design can open (the tree is how it opened).
  if (!session) throw new Error("The design opened before the workspace's storage.");
  useEffect(() => {
    if (deps) session.setDeps(deps);
  }, [session, deps]);
  useEffect(() => {
    session.start();
    return () => session.dispose();
  }, [session]);

  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);

  // Artboard ids come from design.json's `files`, and stay with their files across a rename.
  const files = useMemo(() => designFiles(tree, node.id, { manifest: state.manifest, known: session.knownIds() }), [tree, node.id, state.manifest, session]);
  useEffect(() => session.sync(files), [session, files]);

  // Warn before leaving with edits that haven't saved.
  const dirty = state.saveState !== "saved";
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      session.flush();
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty, session]);

  // The brand kit: tokens.json in the kit folder, and its font files.
  const kitPath = state.manifest.brandKit ?? DEFAULT_KIT_PATH;
  const kitNodes = useMemo(() => kitFiles(tree, kitPath), [tree, kitPath]);
  const tokens = useQuery({
    ...fileTextQuery(storage as StorageClient, workspace.id, kitNodes.tokens?.id ?? "", kitNodes.tokens?.version ?? null),
    enabled: Boolean(storage && kitNodes.tokens),
  });
  const kit = useMemo<BrandKit | null>(() => {
    if (!kitNodes.tokens || !tokens.data) return null;
    try {
      return parseTokens(tokens.data.text) ?? null;
    } catch {
      return null;
    }
  }, [kitNodes.tokens, tokens.data]);

  const fontSources = useMemo<BlobSource[]>(() => {
    if (!kit || !kitNodes.folder) return [];
    const sources: BlobSource[] = [];
    for (const font of kit.fonts) {
      for (const path of font.files ?? []) {
        const file = kitFile(tree, kitNodes.folder.id, path);
        if (file) sources.push({ key: path, nodeId: file.id, version: file.version ?? null });
      }
    }
    return sources;
  }, [kit, kitNodes.folder, tree]);
  const fontUrls = useBlobUrls(storage, workspace.id, fontSources);

  const assetSources = useMemo<BlobSource[]>(
    () => files.assets.map((asset) => ({ key: asset.name, nodeId: asset.id, version: asset.version ?? null })),
    [files.assets],
  );
  const assetUrls = useBlobUrls(storage, workspace.id, assetSources);

  // Variables go in each artboard's shadow root; fonts go on the document, since browsers don't
  // read @font-face inside a shadow root.
  const css = useMemo(() => (kit ? brandCss(kit) : ""), [kit]);
  const fontsLoaded = useKitFonts(kit, fontUrls);

  const path = pathOf(tree, node.id) ?? node.path;
  const design = useMemo<LoadedDesign>(
    () => ({
      nodeId: node.id,
      path,
      name: node.name,
      manifestNodeId: state.manifestNodeId,
      manifest: state.manifest,
      artboards: state.artboards,
      kit,
      kitPath,
      assetUrl: (name: string) => assetUrls.get(name),
    }),
    [node.id, path, node.name, state.manifestNodeId, state.manifest, state.artboards, kit, kitPath, assetUrls],
  );

  return { session, state, design, css, fontsLoaded, readOnly: !canWrite(node.rootId, node.id), files };
}
