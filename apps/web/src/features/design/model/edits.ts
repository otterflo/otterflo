import type { ApplyOpsResult, DesignOp, ParsedArtboard, ParsedNode, Removal } from "@otterflo/design";

/*
 * One artboard's edits in the web app (contracts/design.md, "Saving and conflicts"):
 *
 * - `base` is the version on the server, sanitized; `html` is what the person sees: the base
 *   with their unsaved edits (`pending`) on top.
 * - Every change is a list of operations, so when someone else saves first, the app reloads the
 *   artboard and applies the pending operations again on top. Those whose layer is gone are
 *   dropped, and the app says so.
 * - Undo and redo work per artboard. Each step keeps the operations that undo it, worked out
 *   from the artboard before the change, so undoing is an edit like any other: it saves, and it
 *   applies again over someone else's newer version.
 * - Operations that make layers (insert, duplicate, replace) are kept as the HTML they made,
 *   with its oids, so redoing and rebasing make the same layers again.
 *
 * The HTML view's edits replace the whole artboard: they are kept as `{ html }`.
 */

/** What `@otterflo/design` does for this module. The web app passes the package; tests pass fakes. */
export interface DesignEngine {
  applyOps(html: string, ops: DesignOp[]): ApplyOpsResult;
  parseArtboard(html: string): ParsedArtboard;
}

export type Edit = { ops: DesignOp[] } | { html: string };

export interface Step {
  forward: Edit[];
  inverse: Edit[];
}

export interface ArtboardEdits {
  baseHtml: string;
  baseVersion: number;
  html: string;
  pending: Edit[];
  undo: Step[];
  redo: Step[];
}

/** The most steps undo remembers per artboard. */
export const UNDO_LIMIT = 200;

export function loadedEdits(html: string, version: number): ArtboardEdits {
  return { baseHtml: html, baseVersion: version, html, pending: [], undo: [], redo: [] };
}

export interface ApplyOutcome {
  edits: ArtboardEdits;
  created: string[];
  missing: string[];
  removed: Removal[];
}

/** One operation, or null when the artboard can't take it (the package throws for the root's own actions). */
function tryApply(engine: DesignEngine, html: string, op: DesignOp): ApplyOpsResult | null {
  try {
    return engine.applyOps(html, [op]);
  } catch {
    return null;
  }
}

/** Applies a person's operations: a new undo step, and edits waiting to save. */
export function applyEdit(state: ArtboardEdits, ops: readonly DesignOp[], engine: DesignEngine): ApplyOutcome {
  let html = state.html;
  const forward: DesignOp[] = [];
  const inverse: DesignOp[][] = [];
  const created: string[] = [];
  const missing: string[] = [];
  const removed: Removal[] = [];
  for (const op of ops) {
    const before = engine.parseArtboard(html);
    const result = tryApply(engine, html, op);
    if (!result) continue;
    missing.push(...result.missing);
    removed.push(...result.removed);
    if (result.html === html) continue;
    const after = engine.parseArtboard(result.html);
    const resolved = resolveOp(op, before, after, result.created);
    forward.push(...resolved.forward);
    inverse.push(resolved.inverse);
    created.push(...result.created);
    html = result.html;
  }
  if (forward.length === 0) return { edits: state, created, missing, removed };
  const step: Step = { forward: [{ ops: forward }], inverse: [{ ops: inverse.reverse().flat() }] };
  return {
    edits: {
      ...state,
      html,
      pending: [...state.pending, ...step.forward],
      undo: [...state.undo, step].slice(-UNDO_LIMIT),
      redo: [],
    },
    created,
    missing,
    removed,
  };
}

/** Replaces the whole artboard with HTML the person wrote (the HTML view). `html` is sanitized already. */
export function replaceHtml(state: ArtboardEdits, html: string): ArtboardEdits {
  if (html === state.html) return state;
  const step: Step = { forward: [{ html }], inverse: [{ html: state.html }] };
  return { ...state, html, pending: [...state.pending, { html }], undo: [...state.undo, step].slice(-UNDO_LIMIT), redo: [] };
}

export function canUndo(state: ArtboardEdits | undefined): boolean {
  return Boolean(state && state.undo.length > 0);
}

export function canRedo(state: ArtboardEdits | undefined): boolean {
  return Boolean(state && state.redo.length > 0);
}

export function undoEdit(state: ArtboardEdits, engine: DesignEngine): ArtboardEdits {
  const step = state.undo[state.undo.length - 1];
  if (!step) return state;
  const html = replay(state.html, step.inverse, engine).html;
  return { ...state, html, pending: [...state.pending, ...step.inverse], undo: state.undo.slice(0, -1), redo: [...state.redo, step] };
}

export function redoEdit(state: ArtboardEdits, engine: DesignEngine): ArtboardEdits {
  const step = state.redo[state.redo.length - 1];
  if (!step) return state;
  const html = replay(state.html, step.forward, engine).html;
  return { ...state, html, pending: [...state.pending, ...step.forward], undo: [...state.undo, step], redo: state.redo.slice(0, -1) };
}

/** Applies edits in order. Operations whose layers are gone are skipped and counted. */
export function replay(html: string, edits: readonly Edit[], engine: DesignEngine): { html: string; kept: Edit[]; dropped: number } {
  let current = html;
  let dropped = 0;
  const kept: Edit[] = [];
  for (const edit of edits) {
    if ("html" in edit) {
      current = edit.html;
      kept.push(edit);
      continue;
    }
    const applied: DesignOp[] = [];
    for (const op of edit.ops) {
      const result = tryApply(engine, current, op);
      if (!result || (result.missing.length > 0 && result.html === current)) {
        dropped += 1;
        continue;
      }
      current = result.html;
      applied.push(op);
    }
    if (applied.length > 0) kept.push({ ops: applied });
  }
  return { html: current, kept, dropped };
}

/**
 * A newer version arrived from someone else (or a save hit a conflict): it becomes the base, and
 * the unsaved edits apply again on top. `dropped` counts the operations whose layers are gone.
 */
export function rebaseEdits(state: ArtboardEdits, html: string, version: number, engine: DesignEngine): { edits: ArtboardEdits; dropped: number } {
  if (state.pending.length === 0) return { edits: { ...state, baseHtml: html, baseVersion: version, html }, dropped: 0 };
  const result = replay(html, state.pending, engine);
  return { edits: { ...state, baseHtml: html, baseVersion: version, html: result.html, pending: result.kept }, dropped: result.dropped };
}

/** A save of `html` went through as `version`. The edits sent with it (`sent` of them) are saved. */
export function savedEdits(state: ArtboardEdits, html: string, version: number, sent: number): ArtboardEdits {
  return { ...state, baseHtml: html, baseVersion: version, pending: state.pending.slice(sent) };
}

export function isDirty(state: ArtboardEdits | undefined): boolean {
  return Boolean(state && state.pending.length > 0);
}

// The undo of each operation ---------------------------------------------------------------

interface Place {
  node: ParsedNode;
  parent: ParsedNode | null;
  /** Among the parent's elements. */
  index: number;
}

function elementChildren(node: ParsedNode): ParsedNode[] {
  return node.children.filter((child): child is ParsedNode => child.type === "element");
}

export function indexArtboard(tree: ParsedArtboard): Map<string, Place> {
  const places = new Map<string, Place>();
  const visit = (node: ParsedNode, parent: ParsedNode | null, index: number) => {
    places.set(node.oid, { node, parent, index });
    elementChildren(node).forEach((child, at) => visit(child, node, at));
  };
  visit(tree.root, null, 0);
  return places;
}

const VOID = new Set(["img", "br", "hr"]);

const escapeText = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** An element as HTML, with its oids, for inserting it again. */
export function nodeHtml(node: ParsedNode): string {
  const attrs = [`data-oid="${escapeAttr(node.oid)}"`];
  if (node.name !== null) attrs.push(`data-name="${escapeAttr(node.name)}"`);
  if (node.bind !== null) attrs.push(`data-bind="${escapeAttr(node.bind)}"`);
  for (const [name, value] of Object.entries(node.attrs)) attrs.push(`${name}="${escapeAttr(value)}"`);
  const style = Object.entries(node.styles)
    .map(([property, value]) => `${property}: ${value};`)
    .join(" ");
  if (style) attrs.push(`style="${escapeAttr(style)}"`);
  const open = `<${node.tag} ${attrs.join(" ")}>`;
  if (VOID.has(node.tag.toLowerCase())) return open;
  const inner = node.children.map((child) => (child.type === "text" ? escapeText(child.text) : nodeHtml(child))).join("");
  return `${open}${inner}</${node.tag}>`;
}

/** The new layers among `created` that aren't inside another new one. */
function createdRoots(created: readonly string[], after: Map<string, Place>): Place[] {
  const set = new Set(created);
  return created
    .map((oid) => after.get(oid))
    .filter((place): place is Place => Boolean(place && !(place.parent && set.has(place.parent.oid))));
}

/** Inserts that put `places` back where they are, in an order that keeps their indexes right. */
function insertsFor(places: readonly Place[]): DesignOp[] {
  // Within one parent, lower indexes first; parents don't affect each other's indexes.
  return [...places]
    .filter((place) => place.parent !== null)
    .sort((a, b) => a.index - b.index)
    .map((place) => ({ op: "insert" as const, parent: place.parent!.oid, index: place.index, html: nodeHtml(place.node) }));
}

function textOnly(node: ParsedNode): string | null {
  if (node.children.some((child) => child.type !== "text")) return null;
  return node.children.map((child) => (child.type === "text" ? child.text : "")).join("");
}

/**
 * An operation as it is kept (`forward`, with made layers spelled out) and the operations that
 * undo it, given the artboard before and after.
 */
export function resolveOp(
  op: DesignOp,
  beforeTree: ParsedArtboard,
  afterTree: ParsedArtboard,
  created: readonly string[],
): { forward: DesignOp[]; inverse: DesignOp[] } {
  const before = indexArtboard(beforeTree);
  const after = indexArtboard(afterTree);
  switch (op.op) {
    case "styles": {
      const node = before.get(op.oid)?.node;
      if (!node) return { forward: [op], inverse: [] };
      const previous: Record<string, string | null> = {};
      for (const property of Object.keys(op.styles)) previous[property] = node.styles[property] ?? null;
      return { forward: [op], inverse: [{ op: "styles", oid: op.oid, styles: previous }] };
    }
    case "text": {
      const node = before.get(op.oid)?.node;
      if (!node) return { forward: [op], inverse: [] };
      const text = textOnly(node);
      return {
        forward: [op],
        inverse: [text === null ? { op: "replace", oid: op.oid, html: nodeHtml(node) } : { op: "text", oid: op.oid, text }],
      };
    }
    case "attrs": {
      const node = before.get(op.oid)?.node;
      if (!node) return { forward: [op], inverse: [] };
      const isRoot = node.oid === beforeTree.root.oid;
      const previous: Extract<DesignOp, { op: "attrs" }>["attrs"] = {};
      if ("name" in op.attrs) previous.name = node.name;
      if ("bind" in op.attrs) previous.bind = node.bind;
      if ("x" in op.attrs && isRoot) previous.x = beforeTree.x;
      if ("y" in op.attrs && isRoot) previous.y = beforeTree.y;
      if ("preset" in op.attrs && isRoot) previous.preset = beforeTree.preset;
      if ("alt" in op.attrs) previous.alt = node.attrs.alt ?? "";
      if ("src" in op.attrs && node.attrs.src !== undefined) previous.src = node.attrs.src;
      return { forward: [op], inverse: [{ op: "attrs", oid: op.oid, attrs: previous }] };
    }
    case "delete": {
      const set = new Set(op.oids);
      const places = op.oids
        .map((oid) => before.get(oid))
        .filter((place): place is Place => {
          if (!place || !place.parent) return false;
          // A layer inside another deleted one comes back with it.
          let parent: ParsedNode | null = place.parent;
          while (parent) {
            if (set.has(parent.oid)) return false;
            parent = before.get(parent.oid)?.parent ?? null;
          }
          return true;
        });
      return { forward: [op], inverse: insertsFor(places) };
    }
    case "move": {
      const parents: string[] = [];
      for (const oid of op.oids) {
        const parent = before.get(oid)?.parent?.oid;
        if (parent && !parents.includes(parent)) parents.push(parent);
      }
      if (!parents.includes(op.parent)) parents.push(op.parent);
      const inverse: DesignOp[] = parents
        .map((parent) => before.get(parent)?.node)
        .filter((node): node is ParsedNode => Boolean(node))
        .map((node) => ({ op: "move" as const, oids: elementChildren(node).map((child) => child.oid), parent: node.oid, index: 0 }))
        .filter((move) => move.oids.length > 0);
      return { forward: [op], inverse };
    }
    case "insert":
    case "duplicate": {
      const roots = createdRoots(created, after);
      if (roots.length === 0) return { forward: [op], inverse: [] };
      return { forward: insertsFor(roots), inverse: [{ op: "delete", oids: roots.map((place) => place.node.oid) }] };
    }
    case "replace": {
      const old = before.get(op.oid)?.node;
      const roots = createdRoots(created, after);
      const made = roots[0]?.node ?? after.get(op.oid)?.node;
      if (!old || !made) return { forward: [op], inverse: [] };
      return {
        forward: [{ op: "replace", oid: op.oid, html: nodeHtml(made) }],
        inverse: [{ op: "replace", oid: made.oid, html: nodeHtml(old) }],
      };
    }
  }
}
