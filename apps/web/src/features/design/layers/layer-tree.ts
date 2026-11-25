import type { LayerKind, ParsedArtboard, ParsedNode } from "@otterflo/design";

/*
 * The Layers panel's rows (W105): the artboard, then its layers depth first, children of open
 * frames only. Names come from the parser (`label`: `data-name`, else one made from the element).
 */

export interface LayerRow {
  node: ParsedNode;
  depth: number;
  parent: string | null;
  /** Whether it has layers inside it (text keeps its inline elements to itself). */
  expandable: boolean;
  expanded: boolean;
}

export function elementChildren(node: ParsedNode): ParsedNode[] {
  return node.children.filter((child): child is ParsedNode => child.type === "element");
}

/** A layer shows children in the panel when it is a frame (or the artboard) with element children. */
export function hasLayerChildren(node: ParsedNode): boolean {
  return (node.kind === "frame" || node.kind === "artboard" || node.kind === "vector") && elementChildren(node).length > 0;
}

/**
 * The rows for one artboard. `expanded` holds the open layers; the root is always open.
 * `search` keeps the layers whose name matches, with their ancestors.
 */
export function layerRows(tree: ParsedArtboard, expanded: ReadonlySet<string>, search = ""): LayerRow[] {
  const rows: LayerRow[] = [];
  const query = search.trim().toLowerCase();
  const matches = (node: ParsedNode): boolean =>
    node.label.toLowerCase().includes(query) || elementChildren(node).some(matches);
  const visit = (node: ParsedNode, depth: number, parent: string | null) => {
    if (query && !matches(node)) return;
    const expandable = hasLayerChildren(node);
    const open = expandable && (depth === 0 || expanded.has(node.oid) || Boolean(query));
    rows.push({ node, depth, parent, expandable, expanded: open });
    if (!open) return;
    for (const child of elementChildren(node)) visit(child, depth + 1, node.oid);
  };
  visit(tree.root, 0, null);
  return rows;
}

/** Every layer's parent, by oid, for hit testing and selection. */
export function parentMap(tree: ParsedArtboard): Map<string, string | null> {
  const parents = new Map<string, string | null>();
  const visit = (node: ParsedNode, parent: string | null) => {
    parents.set(node.oid, parent);
    for (const child of elementChildren(node)) visit(child, node.oid);
  };
  visit(tree.root, null);
  return parents;
}

export function findNode(tree: ParsedArtboard, oid: string): ParsedNode | null {
  const stack: ParsedNode[] = [tree.root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.oid === oid) return node;
    stack.push(...elementChildren(node));
  }
  return null;
}

/** The layers above `oid`, nearest last; for opening them in the panel when a layer is picked on the canvas. */
export function ancestorOids(parents: ReadonlyMap<string, string | null>, oid: string): string[] {
  const chain: string[] = [];
  let parent = parents.get(oid) ?? null;
  while (parent !== null) {
    chain.unshift(parent);
    parent = parents.get(parent) ?? null;
  }
  return chain;
}

/** A frame laid out by flex or grid: the inspector calls it "auto layout". */
export function isAutoLayout(node: Pick<ParsedNode, "styles">): boolean {
  const display = node.styles.display?.trim();
  return display === "flex" || display === "inline-flex" || display === "grid" || display === "inline-grid";
}

const KIND_NAMES: Record<LayerKind, string> = {
  artboard: "Artboard",
  text: "Text",
  image: "Image",
  vector: "Vector",
  frame: "Frame",
  shape: "Rectangle",
};

/** The inspector's line under the name: "Frame · auto layout", "Text", "Artboard · 1080×1080". */
export function kindLine(node: ParsedNode, size?: { width: number; height: number } | null): string {
  const kind = KIND_NAMES[node.kind];
  if (node.kind === "artboard" && size) return `${kind} · ${Math.round(size.width)}×${Math.round(size.height)}`;
  if ((node.kind === "frame" || node.kind === "artboard") && isAutoLayout(node)) return `${kind} · auto layout`;
  if (node.bind) return `${kind} · live`;
  return kind;
}

/** Whether a layer is positioned with `left` and `top` (dragged by offset) rather than in the flow (reordered). */
export function isAbsolute(node: Pick<ParsedNode, "styles">): boolean {
  return node.styles.position?.trim() === "absolute";
}
