// serializeArtboard (contracts/design.md, "Editing"): stable HTML, so diffs stay small and an agent
// can edit a synced artboard by hand. serialize(parse(serialize(x))) equals serialize(x).
import { serializeStyles } from "./css.js";
import type { ParsedArtboard, ParsedChild, ParsedNode } from "./types.js";

const VOID = new Set(["img", "br", "hr"]);
/** Elements a text layer may hold besides text (sanitize.ts, INLINE_ELEMENTS). */
const INLINE = new Set(["span", "strong", "em", "b", "i", "u", "s", "small", "sup", "sub", "br"]);
const INDENT = "  ";

const escapeText = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\u00a0/g, "&nbsp;");
const escapeAttribute = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/\u00a0/g, "&nbsp;");

/** Attributes in the fixed order: the root's, `data-bind`, the others alphabetically, `style` last. */
function attributes(node: ParsedNode, tree: ParsedArtboard | null): string {
  const parts: string[] = [];
  const add = (name: string, value?: string | null) => {
    if (value === undefined || value === null) return;
    parts.push(value === "" && name === "data-artboard" ? name : `${name}="${escapeAttribute(value)}"`);
  };
  if (tree) {
    add("data-artboard", "");
    add("data-oid", tree.id);
    add("data-name", tree.name);
    add("data-preset", tree.preset);
    add("data-x", String(Math.round(tree.x)));
    add("data-y", String(Math.round(tree.y)));
  } else {
    add("data-oid", node.oid);
    add("data-name", node.name);
    add("data-bind", node.bind);
  }
  const reserved = new Set(["data-artboard", "data-oid", "data-name", "data-preset", "data-x", "data-y", "data-bind", "style"]);
  for (const name of Object.keys(node.attrs).sort()) {
    if (!reserved.has(name.toLowerCase())) add(name, node.attrs[name]);
  }
  const style = serializeStyles(node.styles);
  if (style) add("style", style);
  return parts.length ? ` ${parts.join(" ")}` : "";
}

function inline(child: ParsedChild): string {
  if (child.type === "text") return escapeText(child.text);
  const open = `<${child.tag}${attributes(child, null)}>`;
  if (VOID.has(child.tag)) return open;
  return `${open}${child.children.map(inline).join("")}</${child.tag}>`;
}

function block(node: ParsedNode, depth: number, tree: ParsedArtboard | null): string {
  const open = `<${node.tag}${attributes(node, tree)}>`;
  if (VOID.has(node.tag)) return open;
  const close = `</${node.tag}>`;
  if (!node.children.length) return `${open}${close}`;
  // An element holding text (or only inline elements, where spaces would be text) stays on one line.
  if (node.children.every((child) => child.type === "text" || INLINE.has(child.tag)) || node.children.some((child) => child.type === "text")) {
    return `${open}${node.children.map(inline).join("")}${close}`;
  }
  // An element whose children are all elements puts each on its own line.
  const inner = (node.children as ParsedNode[]).map((child) => `${INDENT.repeat(depth + 1)}${block(child, depth + 1, null)}`);
  return `${open}\n${inner.join("\n")}\n${INDENT.repeat(depth)}${close}`;
}

/** The artboard as stable HTML: one root, each attribute in its place, ending with a newline. */
export function serializeArtboard(tree: ParsedArtboard): string {
  return `${block({ ...tree.root, tag: "div" }, 0, tree)}\n`;
}

/** One element (and what is inside it) as the artboard file holds it. */
export function serializeNode(node: ParsedNode, depth = 0): string {
  return block(node, depth, null);
}
