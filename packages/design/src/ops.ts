// applyOps (contracts/design.md, "Editing"): every change to an artboard, a person's or an
// agent's, is a list of operations naming elements by data-oid, so the same list can be applied
// again on a newer version of the file.
import { assetUrl, checkDeclaration, propertyName } from "./css.js";
import { isBindingId, newUniqueId } from "./ids.js";
import { cleanArtboard, cleanFragment, MAX_NAME_LENGTH } from "./sanitize.js";
import { serializeArtboard } from "./serialize.js";
import type { ApplyOpsResult, DesignOp, ParsedArtboard, ParsedChild, ParsedNode, Removal } from "./types.js";

/** An operation the artboard can't take: on the root, deleting, moving, replacing or duplicating it are artboard actions. */
export class DesignOpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DesignOpError";
  }
}

interface Found {
  node: ParsedNode;
  parent: ParsedNode | null;
}

/** Every element by oid, with its parent. */
function indexTree(root: ParsedNode): Map<string, Found> {
  const index = new Map<string, Found>();
  const walk = (node: ParsedNode, parent: ParsedNode | null) => {
    index.set(node.oid, { node, parent });
    for (const child of node.children) if (child.type === "element") walk(child, node);
  };
  walk(root, null);
  return index;
}

const elementsOf = (nodes: ParsedChild[]) => nodes.filter((child): child is ParsedNode => child.type === "element");

function allOids(nodes: ParsedChild[], into: string[] = []): string[] {
  for (const node of nodes) {
    if (node.type !== "element") continue;
    into.push(node.oid);
    allOids(node.children, into);
  }
  return into;
}

/** Where the `index`-th element child sits among all children (text included); the end when past the last. */
function childPosition(parent: ParsedNode, index: number | undefined): number {
  if (index === undefined) return parent.children.length;
  const wanted = Math.max(0, Math.floor(index));
  let seen = 0;
  for (let i = 0; i < parent.children.length; i++) {
    if (parent.children[i]!.type !== "element") continue;
    if (seen === wanted) return i;
    seen++;
  }
  return parent.children.length;
}

/** A deep copy with fresh ids for every element in it. */
function copyWithNewIds(node: ParsedNode, taken: Set<string>): ParsedNode {
  return {
    ...node,
    oid: newUniqueId(6, taken),
    attrs: { ...node.attrs },
    styles: { ...node.styles },
    children: node.children.map((child) => (child.type === "text" ? { ...child } : copyWithNewIds(child, taken))),
  };
}

function isInside(node: ParsedNode, ancestor: ParsedNode): boolean {
  if (node === ancestor) return true;
  return ancestor.children.some((child) => child.type === "element" && isInside(node, child));
}

class Editor {
  readonly created: string[] = [];
  readonly missing = new Set<string>();
  readonly removed: Removal[] = [];
  private readonly taken: Set<string>;

  constructor(private readonly tree: ParsedArtboard) {
    this.taken = new Set(this.index().keys());
  }

  private index() {
    return indexTree(this.tree.root);
  }

  private find(oid: string): Found | null {
    const found = this.index().get(oid);
    if (!found) this.missing.add(oid);
    return found ?? null;
  }

  private notRoot(oid: string, action: string): void {
    if (oid === this.tree.root.oid) {
      throw new DesignOpError(`The artboard itself can't be ${action} here: that is an artboard action (its file).`);
    }
  }

  /** New HTML, sanitized, with fresh ids; what the sanitizer took out is reported. */
  private fragment(html: string): ParsedChild[] {
    const { nodes, removed } = cleanFragment(html, this.taken);
    this.removed.push(...removed);
    return nodes;
  }

  apply(op: DesignOp): void {
    switch (op.op) {
      case "insert": {
        const parent = this.find(op.parent);
        if (!parent) return;
        const nodes = this.fragment(op.html);
        parent.node.children.splice(childPosition(parent.node, op.index), 0, ...nodes);
        this.created.push(...allOids(nodes));
        return;
      }
      case "replace": {
        this.notRoot(op.oid, "replaced");
        const found = this.find(op.oid);
        if (!found?.parent) return;
        const nodes = this.fragment(op.html);
        const elements = elementsOf(nodes);
        // One element in place of one keeps its id, so comments and bindings still point at it.
        if (elements.length === 1) {
          const replacement = elements[0]!;
          this.taken.delete(replacement.oid);
          replacement.oid = op.oid;
        }
        const siblings = found.parent.children;
        siblings.splice(siblings.indexOf(found.node), 1, ...nodes);
        this.created.push(...allOids(nodes));
        return;
      }
      case "styles": {
        const found = this.find(op.oid);
        if (!found) return;
        for (const [rawProperty, value] of Object.entries(op.styles ?? {})) {
          const property = propertyName(rawProperty);
          if (value === null || value === undefined || value === "") {
            delete found.node.styles[property];
            continue;
          }
          const checked = checkDeclaration(rawProperty, String(value));
          if (checked.ok) found.node.styles[checked.property] = checked.value;
          else this.removed.push({ what: checked.what, name: checked.name, oid: op.oid });
        }
        return;
      }
      case "text": {
        const found = this.find(op.oid);
        if (!found) return;
        found.node.children = op.text ? [{ type: "text", text: String(op.text) }] : [];
        return;
      }
      case "attrs":
        this.attrs(op);
        return;
      case "delete": {
        for (const oid of op.oids) this.notRoot(oid, "deleted");
        // Found first, so deleting an element and one inside it reports neither missing.
        const targets = op.oids.map((oid) => this.find(oid));
        for (const found of targets) {
          if (!found?.parent) continue;
          const siblings = found.parent.children;
          const at = siblings.indexOf(found.node);
          if (at >= 0) siblings.splice(at, 1);
        }
        return;
      }
      case "move": {
        for (const oid of op.oids) this.notRoot(oid, "moved");
        const parent = this.find(op.parent);
        if (!parent) return;
        const moving: ParsedNode[] = [];
        for (const oid of op.oids) {
          const found = this.find(oid);
          if (!found?.parent) continue;
          // An element can't go inside itself.
          if (isInside(parent.node, found.node)) {
            this.missing.add(oid);
            continue;
          }
          const siblings = found.parent.children;
          siblings.splice(siblings.indexOf(found.node), 1);
          moving.push(found.node);
        }
        parent.node.children.splice(childPosition(parent.node, op.index), 0, ...moving);
        return;
      }
      case "duplicate": {
        for (const oid of op.oids) this.notRoot(oid, "duplicated");
        for (const oid of op.oids) {
          const found = this.find(oid);
          if (!found?.parent) continue;
          const copy = copyWithNewIds(found.node, this.taken);
          const siblings = found.parent.children;
          siblings.splice(siblings.indexOf(found.node) + 1, 0, copy);
          this.created.push(...allOids([copy]));
        }
        return;
      }
      default:
        throw new DesignOpError(`Unknown operation ${JSON.stringify((op as { op?: unknown }).op)}.`);
    }
  }

  private attrs(op: Extract<DesignOp, { op: "attrs" }>): void {
    const found = this.find(op.oid);
    if (!found) return;
    const { node } = found;
    const isRoot = node === this.tree.root;
    const attrs = op.attrs ?? {};
    const refuse = (name: string) => this.removed.push({ what: "attribute", name, oid: op.oid });
    if (attrs.name !== undefined) {
      const name = attrs.name === null ? null : String(attrs.name).replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH) || null;
      node.name = name;
      if (isRoot) this.tree.name = name;
    }
    if (attrs.bind !== undefined) {
      if (isRoot) refuse("data-bind");
      else if (attrs.bind === null) node.bind = null;
      else if (isBindingId(attrs.bind)) node.bind = attrs.bind;
      else refuse("data-bind");
    }
    for (const key of ["x", "y"] as const) {
      if (attrs[key] === undefined) continue;
      if (!isRoot || !Number.isFinite(attrs[key])) refuse(`data-${key}`);
      else this.tree[key] = Math.round(attrs[key]!);
    }
    if (attrs.preset !== undefined) {
      if (!isRoot) refuse("data-preset");
      else if (attrs.preset === null) this.tree.preset = null;
      else if (/^[a-z0-9-]{1,40}$/.test(attrs.preset)) this.tree.preset = attrs.preset;
      else refuse("data-preset");
    }
    if (attrs.alt !== undefined) {
      if (node.tag === "img") node.attrs.alt = String(attrs.alt).slice(0, 1000);
      else refuse("alt");
    }
    if (attrs.src !== undefined) {
      const asset = node.tag === "img" ? assetUrl(String(attrs.src)) : null;
      if (asset) node.attrs.src = asset;
      else if (node.tag !== "img") refuse("src");
      else this.removed.push({ what: "url", name: String(attrs.src).slice(0, 200), oid: op.oid });
    }
  }
}

/**
 * Applies operations to an artboard. New HTML is sanitized and given fresh oids (an oid already
 * used elsewhere in the artboard is replaced). Operations naming elements that aren't there are
 * skipped and listed in `missing`. The root can't be deleted, moved, replaced or duplicated:
 * those throw DesignOpError. The result is sanitized and serialized.
 */
export function applyOps(html: string, ops: DesignOp[], options: { id?: string } = {}): ApplyOpsResult {
  const { tree } = cleanArtboard(html, options);
  const editor = new Editor(tree);
  for (const op of ops) editor.apply(op);
  // The HTML parser decides some structure itself (a `p` closes before a `div`): what is saved is
  // what a reader will parse, so ids that didn't survive aren't reported as created.
  const final = cleanArtboard(serializeArtboard(tree), { id: tree.id });
  const kept = new Set(indexTree(final.tree.root).keys());
  return {
    html: serializeArtboard(final.tree),
    created: editor.created.filter((oid) => kept.has(oid)),
    missing: [...editor.missing],
    removed: editor.removed,
  };
}

/** Applies operations to a parsed artboard and answers the new tree with the result. */
export function applyOpsToTree(tree: ParsedArtboard, ops: DesignOp[]): ApplyOpsResult & { tree: ParsedArtboard } {
  const result = applyOps(serializeArtboard(tree), ops, { id: tree.id });
  return { ...result, tree: cleanArtboard(result.html, { id: tree.id }).tree };
}
