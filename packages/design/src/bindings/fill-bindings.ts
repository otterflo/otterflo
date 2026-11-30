// An artboard with its bound elements drawn (contracts/design.md, "Live data"): each element with
// `data-bind` gets renderBinding's HTML in place of what the file holds there. Screenshots draw
// placeholders (no results); exports draw the caller's results.
import { cleanArtboard, cleanFragment, type SanitizeOptions } from "../sanitize.js";
import { serializeArtboard } from "../serialize.js";
import type { Binding, BindingResult, ParsedChild, ParsedNode } from "../types.js";
import { renderBinding } from "./render-binding.js";

/** Elements that hold no children, so a binding can't be drawn in them. */
const EMPTY = new Set(["img", "br", "hr"]);

/**
 * The artboard, sanitized, with every bound element filled: with its binding's result when
 * `results` has one, else with the placeholder. An element whose binding the manifest doesn't
 * have keeps what it holds. The answer is serialized the stable way.
 */
export function fillBindings(
  html: string,
  bindings: Readonly<Record<string, Binding>>,
  results?: ReadonlyMap<string, BindingResult> | null,
  options: SanitizeOptions = {},
): string {
  const { tree } = cleanArtboard(html, options);
  const taken = new Set<string>();
  const collect = (node: ParsedNode) => {
    taken.add(node.oid);
    for (const child of node.children) if (child.type === "element") collect(child);
  };
  collect(tree.root);
  const fill = (node: ParsedNode, root: boolean) => {
    const binding = !root && node.bind ? bindings[node.bind] : undefined;
    if (binding && !EMPTY.has(node.tag.toLowerCase())) {
      const drawn = renderBinding(binding, results?.get(node.bind!) ?? null);
      node.children = cleanFragment(drawn, taken).nodes as ParsedChild[];
      return;
    }
    for (const child of node.children) if (child.type === "element") fill(child, false);
  };
  fill(tree.root, true);
  return serializeArtboard(tree);
}
