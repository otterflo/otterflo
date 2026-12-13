import type { ParsedArtboard, ParsedNode } from "@otterflo/design";

/*
 * What an agent changed in a design, in one sentence for the Keep bar under the canvas (First
 * Light, "Design canvas"): "Otterflo updated the headline", "Otterflo updated 3 layers",
 * "Otterflo added “Story”", and "Otterflo changed this design" when it can't tell (yet).
 *
 * Layers are told apart by `data-oid`: one the agent added, took out or changed (its own styles,
 * attributes, name, words or place, not its children's), comparing the artboard before the
 * agent's versions with the artboard now.
 */

export interface LayerChange {
  oid: string;
  change: "added" | "removed" | "updated";
  /** What the sentence calls it: "the headline", “Hearth & Co.”, “Home for the holidays”, "the image". */
  phrase: string;
}

const elements = (node: ParsedNode): ParsedNode[] => node.children.filter((child): child is ParsedNode => child.type === "element");

function walk(node: ParsedNode, parent: string | null, visit: (node: ParsedNode, parent: string | null) => void) {
  visit(node, parent);
  for (const child of elements(node)) walk(child, node.oid, visit);
}

/** Its own words, not its children's (a child added or taken out isn't a change to its words). */
const ownText = (node: ParsedNode) =>
  node.children
    .flatMap((child) => (child.type === "text" ? [child.text.replace(/\s+/g, " ").trim()] : []))
    .filter(Boolean)
    .join(" ");

function sameRecord(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => b[key] === a[key]);
}

/** The children both versions have, in a different order. */
function reordered(before: ParsedNode, after: ParsedNode): boolean {
  const now = new Set(elements(after).map((child) => child.oid));
  const kept = elements(before)
    .map((child) => child.oid)
    .filter((oid) => now.has(oid));
  const was = new Set(kept);
  const order = elements(after)
    .map((child) => child.oid)
    .filter((oid) => was.has(oid));
  return kept.join(",") !== order.join(",");
}

/** A name that reads as words ("Headline", "Folded star") takes "the"; any other is quoted. */
const PLAIN_NAME = /^\p{Lu}?\p{Ll}+(?: \p{Ll}+)*$/u;

/** What the sentence calls a layer. */
export function layerPhrase(node: Pick<ParsedNode, "kind" | "name" | "label">): string {
  if (node.kind === "artboard") return node.name ? `“${node.name}”` : "the artboard";
  if (node.name) return PLAIN_NAME.test(node.name) ? `the ${node.name.charAt(0).toLowerCase()}${node.name.slice(1)}` : `“${node.name}”`;
  // Unnamed: a text layer by its words, anything else by its kind ("the image").
  if (node.kind === "text" && node.label !== "Text") return `“${node.label}”`;
  return `the ${node.label.toLowerCase()}`;
}

/**
 * The layers that differ between two versions of an artboard: added (not their children, which
 * came with them), taken out (the outermost of each), and changed in themselves or moved to
 * another parent or place. The artboard itself counts when its own styles or name changed.
 */
export function changedLayers(before: ParsedArtboard, after: ParsedArtboard): LayerChange[] {
  const old = new Map<string, { node: ParsedNode; parent: string | null }>();
  walk(before.root, null, (node, parent) => old.set(node.oid, { node, parent }));
  const now = new Set<string>();
  walk(after.root, null, (node) => now.add(node.oid));

  const changes: LayerChange[] = [];
  const visit = (node: ParsedNode, parent: string | null) => {
    const was = old.get(node.oid);
    if (!was) {
      changes.push({ oid: node.oid, change: "added", phrase: layerPhrase(node) });
      return;
    }
    const before = was.node;
    const differs =
      was.parent !== parent ||
      before.tag !== node.tag ||
      before.name !== node.name ||
      before.bind !== node.bind ||
      !sameRecord(before.attrs, node.attrs) ||
      !sameRecord(before.styles, node.styles) ||
      ownText(before) !== ownText(node) ||
      reordered(before, node);
    if (differs) changes.push({ oid: node.oid, change: "updated", phrase: layerPhrase(node) });
    for (const child of elements(node)) visit(child, node.oid);
  };
  visit(after.root, null);

  const removed = (node: ParsedNode, parentGone: boolean) => {
    const gone = !now.has(node.oid);
    if (gone && !parentGone) changes.push({ oid: node.oid, change: "removed", phrase: layerPhrase(node) });
    for (const child of elements(node)) removed(child, gone);
  };
  removed(before.root, false);
  return changes;
}

export interface DesignChangeSummary {
  /** The agent's name: "Otterflo", "Claude Code". */
  agent: string;
  /** The artboards it made, by name (null for one without a name). */
  created: readonly (string | null)[];
  /** The layers it changed in the artboards it changed; null while they aren't known. */
  layers: readonly LayerChange[] | null;
}

/** The Keep bar's sentence for a design. */
export function reviewSentence({ agent, created, layers }: DesignChangeSummary): string {
  if (layers === null) return `${agent} changed this design`;
  const parts: string[] = [];
  if (created.length === 1) parts.push(`added ${created[0] ? `“${created[0]}”` : "an artboard"}`);
  else if (created.length > 1) parts.push(`added ${created.length} artboards`);
  if (layers.length === 1) parts.push(`${layers[0]!.change} ${layers[0]!.phrase}`);
  else if (layers.length > 1) {
    const verbs = new Set(layers.map((layer) => layer.change));
    parts.push(`${verbs.size === 1 ? layers[0]!.change : "updated"} ${layers.length} layers`);
  }
  return parts.length > 0 ? `${agent} ${parts.join(" and ")}` : `${agent} changed this design`;
}
