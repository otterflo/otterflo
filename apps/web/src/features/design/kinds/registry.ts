import type { FC } from "react";
import type { DesignManifest } from "@otterflo/design";
import type { MessageAboutPart } from "@/lib/api/types";
import type { KindRunner } from "./sandbox";
import { ChipIcon, CubeIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";

/*
 * The seam between Design and its kinds (contracts/design.md, "Kinds"): a design whose design.json
 * says `"kind": "cad"` or `"kind": "pcb"` opens in KindView (./kind-view.tsx), with the kind's own
 * View, instead of the artboard canvas. Each kind registers itself from
 * `features/design/kinds/<id>/register.ts`, loaded by ./load-kinds.ts with import.meta.glob, as
 * the canvas's plug-ins are (../extensions.ts). Its folder is its own; this file, the sandbox
 * (./sandbox), KindView and the Code view are the seam's.
 */

export type DesignKindId = "cad" | "pcb";

/**
 * Runs the kind's ops (`evaluate`, `export`, `route`…) on the design's sandbox: an opaque-origin
 * iframe with no network (./sandbox). Typed arrays in `input` go across as `transfer`.
 */
export type { KindRunner } from "./sandbox";

/** One of a kind's views, in the header's view switch. */
export interface KindViewOption {
  id: string;
  label: string;
  icon?: IconSvgElement;
}

export interface DesignKind {
  id: DesignKindId;
  /** "CAD model", "PCB". */
  label: string;
  /** Hugeicons. */
  icon: IconSvgElement;
  /** The first is how the design opens. KindView adds Code last. */
  views: KindViewOption[];
  /** The Code view's tabs, in order: ["model.js", "params.json"]. */
  sourceFiles: string[];
  /** A new design's files (from @otterflo/<kind>/starter). */
  starter(name: string): Record<string, string>;
  /** Every view but Code. */
  View: FC<KindViewProps>;
  /** The files Share makes of it ("STL", "3MF", "GLB"). The one picked is `context.format`. */
  exportFormats: readonly KindExportFormat[];
  onExport?(context: KindExportContext): Promise<void>;
}

export interface KindExportFormat {
  id: string;
  label: string;
  /** What it is for, in a few words. */
  note?: string;
}

/** What is picked in a View, for the message box beside it: bodies, components, a net. */
export interface KindPicked {
  parts: MessageAboutPart[];
  /** Nothing is picked anymore. */
  clear: () => void;
}

export interface KindViewProps {
  design: KindDesign;
  /** The view showing, one of the kind's `views` ids. */
  view: string;
  runner: KindRunner;
  /** Saves a file at the design's top through storage, with the usual conflict handling; makes it when it isn't there yet. */
  write(file: string, text: string): Promise<void>;
  canEdit: boolean;
  /** The 500px panel beside a chat. */
  narrow: boolean;
  /**
   * Switches the header's view (a build error's Open Code). With `at`, the Code view opens that
   * file with the cursor on its line.
   */
  openView?(view: string, at?: { file: string; line?: number; column?: number }): void;
  /** Says what is picked in it, null for nothing. The same function on every render. */
  onPicked?(picked: KindPicked | null): void;
}

export interface KindDesign {
  /** The design folder's node id. */
  nodeId: string;
  /** Its workspace path. */
  path: string;
  name: string;
  manifest: DesignManifest;
  /** The text files at the design's top by name, with what this tab hasn't saved yet. A file that isn't there yet has no node, empty text and version 0. */
  files: Record<string, { nodeId: string | null; text: string; version: number }>;
}

/** What Export gets. */
export interface KindExportContext {
  design: KindDesign;
  runner: KindRunner;
  /** One of `exportFormats`' ids, or null. */
  format: string | null;
  /**
   * Writes a file into the design folder (`exports/bracket.stl`, `fab/gerbers.zip`), making its
   * folders, as a new version when it is there already.
   */
  writeFile(path: string, data: Uint8Array | string, mediaType?: string): Promise<void>;
  /** Hands the person a file to save, as Download does. */
  download(name: string, data: Uint8Array | string, mediaType?: string): void;
}

/** The Code view's id, which KindView adds after the kind's own views. */
export const CODE_VIEW = "code";

/**
 * What the rest of the app shows for each kind before its package is wired (new-design's choice,
 * the Designs list, icons in the tree): the registered kind's own label and icon win.
 */
export const KIND_BASICS: Readonly<Record<DesignKindId, { label: string; short: string; plural: string; icon: IconSvgElement }>> = {
  cad: { label: "CAD model", short: "CAD", plural: "CAD models", icon: CubeIcon },
  pcb: { label: "PCB", short: "PCB", plural: "PCB designs", icon: ChipIcon },
};

export const KIND_IDS = Object.keys(KIND_BASICS) as DesignKindId[];

export const isKindId = (value: unknown): value is DesignKindId => typeof value === "string" && (KIND_IDS as string[]).includes(value);

const registered = new Map<string, DesignKind>();
const listeners = new Set<() => void>();

/** Called by each kind's register.ts. The last registration of an id wins (hot reload in development). */
export function registerDesignKind(kind: DesignKind): void {
  registered.set(kind.id, kind);
  for (const listener of listeners) listener();
}

/** The kind registered for `id`, or null. */
export function designKind(id: string | null | undefined): DesignKind | null {
  return (id && registered.get(id)) || null;
}

/** Every registered kind. */
export function designKinds(): DesignKind[] {
  return [...registered.values()];
}

/** For the gallery and tests: hears registrations. */
export function onDesignKindsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A kind's label and icon: the registered kind's, else the basics. */
export function kindBasics(id: DesignKindId): { label: string; short: string; plural: string; icon: IconSvgElement } {
  const kind = designKind(id);
  const basics = KIND_BASICS[id];
  return kind ? { ...basics, label: kind.label, icon: kind.icon } : basics;
}

/** The views KindView offers for a kind: its own, then Code. An unknown kind has Code alone. */
export function viewsOf(kind: Pick<DesignKind, "views"> | null): KindViewOption[] {
  return [...(kind?.views ?? []).filter((view) => view.id !== CODE_VIEW), { id: CODE_VIEW, label: "Code" }];
}
