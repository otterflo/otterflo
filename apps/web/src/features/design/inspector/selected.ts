import type { DesignOp, ParsedNode } from "@otterflo/design";
import type { CanvasArtboard, DesignApi } from "../extensions";
import { findNode } from "../layers/layer-tree";

/** The layer the inspector shows: the first selected one, with its artboard. */
export interface Selected {
  artboard: CanvasArtboard;
  node: ParsedNode;
  /** Every selected layer in that artboard: edits apply to all of them. */
  oids: string[];
  root: boolean;
}

export function selectedLayer(api: Pick<DesignApi, "design" | "selection">): Selected | null {
  const { artboard: id, oids } = api.selection;
  if (!id || oids.length === 0) return null;
  const artboard = api.design.artboards.find((each) => each.id === id);
  if (!artboard) return null;
  const node = findNode(artboard.tree, oids[0]!);
  if (!node) return null;
  return { artboard, node, oids, root: node.oid === artboard.tree.root.oid };
}

/** Sets styles on every selected layer. */
export function setStyles(api: Pick<DesignApi, "apply">, selected: Selected, styles: Record<string, string | null>): void {
  const ops: DesignOp[] = selected.oids.map((oid) => ({ op: "styles", oid, styles }));
  api.apply(selected.artboard.id, ops);
}
