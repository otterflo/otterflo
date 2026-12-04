import type { FC } from "react";
import type { BrandKit, DesignManifest, DesignOp, ParsedArtboard } from "@otterflo/design";

/*
 * The seam between the design canvas and the pieces that plug into it (contracts/design.md).
 * The canvas (design-view and canvas/, inspector/, layers/, activity/) owns this file and may add
 * to it, but never breaks it. Each folder that plugs in (brand-kit/, export/, present/,
 * live-data/, comments/, …) has a register.ts that calls registerDesignExtension. The design
 * view loads them all with import.meta.glob("./*\/register.ts", { eager: true }), so no file is
 * shared between them.
 */

/** One artboard as the canvas holds it. */
export type CanvasArtboard = {
  /** Its id: the root's data-oid, and design.json's for its file (`files`; a legacy file is `artboards/<id>.html`). */
  id: string;
  /** Its file's node id. */
  nodeId: string;
  version: number;
  /** Sanitized HTML, with any unsaved operations applied. */
  html: string;
  tree: ParsedArtboard;
};

export type LoadedDesign = {
  /** The design folder's node id. */
  nodeId: string;
  /** Its workspace path, such as /Marketing/Spring launch/Social posts. */
  path: string;
  /** The folder's name (a legacy design's ends in .design). */
  name: string;
  /** design.json's node id; null until the first write makes one. */
  manifestNodeId: string | null;
  manifest: DesignManifest;
  /** In the Artboards panel's order. */
  artboards: CanvasArtboard[];
  /** The brand kit, or null when the kit folder has no readable tokens.json. */
  kit: BrandKit | null;
  /** The kit folder's workspace path. */
  kitPath: string;
  /** A blob: URL for an asset (its name in assets/), once loaded. */
  assetUrl(name: string): string | undefined;
};

export type DesignSelection = { artboard: string | null; oids: string[] };

export type DesignTool = "move" | "frame" | "text" | "rectangle" | "image" | "comment";

/** A box in artboard pixels. */
export type ArtboardBox = { x: number; y: number; width: number; height: number };

export type DesignApi = {
  design: LoadedDesign;
  selection: DesignSelection;
  select(selection: DesignSelection): void;
  tool: DesignTool;
  setTool(tool: DesignTool): void;
  /** Applies operations to one artboard: undo history, render and autosave. */
  apply(artboard: string, ops: DesignOp[]): void;
  /** Changes design.json (merged on write, contracts/design.md "Saving and conflicts"). */
  updateManifest(change: (manifest: DesignManifest) => DesignManifest): void;
  /** Canvas zoom: 1 is 100%. */
  zoom: number;
  /** A point in an artboard's pixels, in the canvas viewport's pixels. */
  toViewport(artboard: string, x: number, y: number): { x: number; y: number };
  /** An element's box in its artboard's pixels, measured from what is drawn. Null when it isn't drawn. */
  measure(artboard: string, oid: string): ArtboardBox | null;
  /** The right panel showing: "inspector", or a RightPanel's id. */
  rightPanel: string;
  setRightPanel(id: string): void;
  /** True when the person can't write to the design. */
  readOnly: boolean;
  /** Brings an artboard, or one of its layers, into view on the canvas (it doesn't select it). */
  reveal(artboard: string, oid?: string | null): void;
  /** The layers an agent is setting now (W106), so a plug-in can mark them too. Empty when none is. */
  agentTargets: ReadonlyArray<{ artboard: string | null; oids: readonly string[]; agent: { id: string; name: string } }>;
};

/** A section of the inspector, shown for the selection when `applies` says so. */
export type InspectorSection = {
  id: string;
  /** Sections sort by order. The canvas's own: position 10, auto layout 20, fill 30, stroke 40, radius 50, typography 60, brand kit 70. */
  order: number;
  applies(api: DesignApi): boolean;
  Component: FC<{ api: DesignApi }>;
};

/** Drawn over one artboard, in that artboard's pixels (the canvas scales it). Comment pins, live layer badges, brand warnings. */
export type ArtboardOverlay = { id: string; order: number; Component: FC<{ api: DesignApi; artboard: string }> };

/** A floating bar at the bottom of the canvas, such as the live layers bar. Render null to hide. The Keep and Rewind bar goes first. */
export type BottomBar = { id: string; order: number; Component: FC<{ api: DesignApi }> };

/** A panel that takes the inspector's place while it is open, such as Comments. */
export type RightPanel = { id: string; title: string; Component: FC<{ api: DesignApi }> };

/** A control at the right end of the toolbar, such as Present and Export. */
export type ToolbarAction = { id: string; order: number; Component: FC<{ api: DesignApi }> };

/**
 * What a click on the canvas does while a tool is active, for tools a plug-in owns (the comment tool).
 * `oid` is the layer under the pointer (null on the artboard itself), and `x`/`y` are relative to
 * that layer's top-left corner, or the artboard's when `oid` is null.
 */
export type CanvasClick = {
  tool: DesignTool;
  onClick(api: DesignApi, hit: { artboard: string; oid: string | null; x: number; y: number }): void;
};

/**
 * Changes what an artboard shows, never what is saved: live data swaps in values for the viewer.
 * The canvas calls each `useTransform` once per render, at the top level and always in the same
 * order (registration happens once, at load), then applies the function it returns to each
 * artboard's sanitized HTML before drawing. Return null to leave artboards as they are.
 */
export type RenderTransform = {
  id: string;
  order: number;
  useTransform(api: DesignApi): ((artboard: string, html: string) => string) | null;
};

export type DesignExtension = {
  renderTransforms?: RenderTransform[];
  inspectorSections?: InspectorSection[];
  overlays?: ArtboardOverlay[];
  bottomBars?: BottomBar[];
  rightPanels?: RightPanel[];
  toolbarActions?: ToolbarAction[];
  canvasClicks?: CanvasClick[];
};

const registered: DesignExtension[] = [];

export function registerDesignExtension(extension: DesignExtension): void {
  registered.push(extension);
}

const byOrder = <T extends { order: number }>(list: T[]): T[] => [...list].sort((a, b) => a.order - b.order);

/**
 * One of each id, the last registered winning: a register.ts that runs again (hot reload in
 * development) replaces what it registered before instead of adding a second copy.
 */
const latest = <T,>(list: T[], key: (item: T) => string): T[] => [...new Map(list.map((item) => [key(item), item])).values()];

/** Everything registered, each list in order. */
export function designExtensions() {
  const id = (item: { id: string }) => item.id;
  return {
    renderTransforms: byOrder(latest(registered.flatMap((e) => e.renderTransforms ?? []), id)),
    inspectorSections: byOrder(latest(registered.flatMap((e) => e.inspectorSections ?? []), id)),
    overlays: byOrder(latest(registered.flatMap((e) => e.overlays ?? []), id)),
    bottomBars: byOrder(latest(registered.flatMap((e) => e.bottomBars ?? []), id)),
    rightPanels: latest(registered.flatMap((e) => e.rightPanels ?? []), id),
    toolbarActions: byOrder(latest(registered.flatMap((e) => e.toolbarActions ?? []), id)),
    canvasClicks: latest(registered.flatMap((e) => e.canvasClicks ?? []), (click) => click.tool),
  };
}
