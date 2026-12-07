// sanitizeArtboard and parseArtboard (contracts/design.md, "What an artboard may hold" and
// "Layer kinds"). Artboard HTML comes from people, agents, sync clients and uploads, so nothing
// that reads an artboard trusts it: this keeps only what is on the lists, and every reader runs it.
import { type DefaultTreeAdapterTypes, html as parse5Html, parseFragment } from "parse5";
import { assetUrl, checkDeclaration, pxValue, splitDeclarations } from "./css.js";
import { isArtboardId, isBindingId, isElementId, newUniqueId, stableId } from "./ids.js";
import { serializeArtboard } from "./serialize.js";
import type { LayerKind, ParsedArtboard, ParsedChild, ParsedNode, Removal } from "./types.js";

type P5Node = DefaultTreeAdapterTypes.ChildNode;
type P5Element = DefaultTreeAdapterTypes.Element;

const { NS } = parse5Html;

/** Dropped with everything inside them. */
const DROP_HTML = new Set([
  "script", "style", "iframe", "frame", "frameset", "object", "embed", "link", "meta", "base", "form", "input", "textarea",
  "select", "option", "video", "audio", "source", "track", "canvas", "template", "slot", "noscript", "portal", "math",
]);
const DROP_SVG = new Set(["foreignobject", "use", "image", "animate", "animatemotion", "animatetransform", "set", "script", "style"]);

const KEEP_HTML = new Set([
  "div", "span", "p", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "em", "b", "i", "u", "s", "small", "sup", "sub", "br", "hr",
  "ul", "ol", "li", "img", "figure", "figcaption", "section", "header", "footer", "main", "article", "aside", "nav", "blockquote",
  "button", "label", "table", "thead", "tbody", "tr", "th", "td",
]);
/** By lower-case name, with the spelling SVG uses. */
const KEEP_SVG = new Map(
  ["svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "text", "tspan", "defs", "linearGradient", "radialGradient", "stop", "clipPath", "mask", "title"].map(
    (tag) => [tag.toLowerCase(), tag] as const,
  ),
);

/** Elements written without a closing tag. */
export const VOID_ELEMENTS: ReadonlySet<string> = new Set(["img", "br", "hr"]);
/** Elements a `text` layer may hold besides text. */
export const INLINE_ELEMENTS: ReadonlySet<string> = new Set(["span", "strong", "em", "b", "i", "u", "s", "small", "sup", "sub", "br"]);
/** SVG elements whose text is drawn; text anywhere else in an SVG is dropped. */
const SVG_TEXT = new Set(["text", "tspan", "title"]);

const SVG_ATTRIBUTES = new Set([
  "viewBox", "xmlns", "d", "fill", "fill-rule", "fill-opacity", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin",
  "stroke-dasharray", "stroke-opacity", "clip-rule", "clip-path", "mask", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2",
  "points", "transform", "opacity", "offset", "stop-color", "stop-opacity", "gradientUnits", "gradientTransform",
  "preserveAspectRatio", "font-size", "font-family", "font-weight", "text-anchor", "dominant-baseline",
]);
/** SVG paint and reference attributes, which may also be `url(#id)`. */
const SVG_REFERENCES = new Set(["fill", "stroke", "clip-path", "mask"]);
const SVG_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
/** SVG elements drawn by their own `width` and `height`: without them a rect is nothing. */
const SVG_SIZED = new Set(["svg", "rect", "mask"]);
/** `width`, `height`: a number, in px or %. */
const DIMENSION = /^\d{1,6}(\.\d{1,4})?(px|%)?$/;
const WHOLE = /^-?\d{1,9}$/;
const PRESET = /^[a-z0-9-]{1,40}$/;
/** In any attribute value, these drop it. */
const UNSAFE_VALUE = /(javascript:|vbscript:|data:|expression\(|\\)/i;

export const MAX_NAME_LENGTH = 200;
const MAX_ALT_LENGTH = 1000;

export interface SanitizeOptions {
  /** The artboard's id (its file name): the root gets it whatever the HTML says. */
  id?: string;
  /**
   * How elements without a valid id get one. `stable` (the default) names them from where they
   * sit, so reading the same file again gives the same ids until it is saved; `fresh` makes new
   * random ones, for HTML that is about to be saved.
   */
  ids?: "stable" | "fresh";
}

interface Context {
  removed: Removal[];
  /** Every valid id the input holds, and every id given out: new ids avoid them. */
  taken: Set<string>;
  /** Ids already used by an element kept so far. */
  used: Set<string>;
  ids: "stable" | "fresh";
  seed: string;
  count: number;
  /** The root's own attributes. */
  root: { preset: string | null; x: number; y: number };
}

const attr = (element: P5Element, name: string): string | undefined =>
  element.attrs.find((a) => !a.prefix && a.name.toLowerCase() === name)?.value;

const isElement = (node: P5Node): node is P5Element => "tagName" in node;

/** The tag as the artboard spells it, and how the sanitizer treats it. */
function classify(element: P5Element): { tag: string; svg: boolean; action: "keep" | "drop" | "unwrap" } {
  const lower = element.tagName.toLowerCase();
  if (element.namespaceURI === NS.SVG) {
    if (DROP_SVG.has(lower)) return { tag: element.tagName, svg: true, action: "drop" };
    const tag = KEEP_SVG.get(lower);
    return tag ? { tag, svg: true, action: "keep" } : { tag: element.tagName, svg: true, action: "unwrap" };
  }
  if (element.namespaceURI !== NS.HTML) return { tag: lower, svg: false, action: "drop" };
  if (DROP_HTML.has(lower)) return { tag: lower, svg: false, action: "drop" };
  return { tag: lower, svg: false, action: KEEP_HTML.has(lower) ? "keep" : "unwrap" };
}

/** Every valid element id in the input, so new ids never take one. */
function collectIds(nodes: P5Node[], into: Set<string>): void {
  for (const node of nodes) {
    if (!isElement(node)) continue;
    const oid = attr(node, "data-oid");
    if (oid && (isElementId(oid) || isArtboardId(oid))) into.add(oid);
    collectIds(node.childNodes, into);
  }
}

function giveId(ctx: Context, wanted: string | undefined, path: string, length: 6 | 8): string {
  const valid = length === 8 ? isArtboardId(wanted) : isElementId(wanted);
  if (valid && !ctx.used.has(wanted!)) {
    ctx.used.add(wanted!);
    return wanted!;
  }
  const id = ctx.ids === "fresh" ? newUniqueId(length, ctx.taken) : stableId(`${ctx.seed}/${path}`, length, ctx.taken);
  ctx.used.add(id);
  return id;
}

/** The style attribute, declaration by declaration. */
function cleanStyle(text: string | undefined, oid: string, ctx: Context): Record<string, string> {
  const styles: Record<string, string> = {};
  if (!text) return styles;
  for (const [property, value] of splitDeclarations(text)) {
    const checked = checkDeclaration(property, value);
    if (checked.ok) styles[checked.property] = checked.value;
    else ctx.removed.push({ what: checked.what, name: checked.name, oid });
  }
  return styles;
}

/** An SVG attribute's value, or null when it can't be kept (with what to report). */
function svgValue(name: string, value: string): { value: string } | { removal: "attribute" | "url" } {
  if (/url\s*\(/i.test(value)) {
    const match = /^\s*url\(\s*(["']?)#([A-Za-z][A-Za-z0-9_-]{0,63})\1\s*\)\s*$/i.exec(value);
    if (SVG_REFERENCES.has(name) && match) return { value: `url(#${match[2]})` };
    return { removal: "url" };
  }
  if (UNSAFE_VALUE.test(value) || /[<>]/.test(value)) return { removal: "attribute" };
  return { value };
}

interface CleanedAttributes {
  name: string | null;
  bind: string | null;
  attrs: Record<string, string>;
  styles: Record<string, string>;
  preset: string | null;
  x: number;
  y: number;
}

function cleanAttributes(element: P5Element, tag: string, svg: boolean, root: boolean, oid: string, ctx: Context): CleanedAttributes {
  const out: CleanedAttributes = { name: null, bind: null, attrs: {}, styles: {}, preset: null, x: 0, y: 0 };
  const drop = (name: string, what: "attribute" | "url" = "attribute", reported = name) =>
    ctx.removed.push({ what, name: what === "url" ? reported.slice(0, 200) : name, oid });
  for (const attribute of element.attrs) {
    const name = attribute.prefix ? `${attribute.prefix}:${attribute.name}` : attribute.name;
    const lower = name.toLowerCase();
    const value = attribute.value;
    if (lower === "data-oid") continue;
    if (lower === "data-name") {
      const trimmed = value.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
      out.name = trimmed || null;
      continue;
    }
    if (lower === "style") {
      out.styles = cleanStyle(value, oid, ctx);
      continue;
    }
    if (root && lower === "data-artboard") continue;
    if (root && lower === "data-preset") {
      if (PRESET.test(value.trim())) out.preset = value.trim();
      else drop(name);
      continue;
    }
    if (root && (lower === "data-x" || lower === "data-y")) {
      if (WHOLE.test(value.trim())) out[lower === "data-x" ? "x" : "y"] = Number(value.trim());
      else drop(name);
      continue;
    }
    if (!root && lower === "data-bind") {
      if (isBindingId(value.trim())) out.bind = value.trim();
      else drop(name);
      continue;
    }
    if (tag === "img" && lower === "src") {
      const asset = assetUrl(value);
      if (asset) out.attrs.src = asset;
      else drop(name, "url", value.trim() || "src");
      continue;
    }
    if (tag === "img" && lower === "alt") {
      out.attrs.alt = value.slice(0, MAX_ALT_LENGTH);
      continue;
    }
    if ((tag === "img" || (svg && SVG_SIZED.has(tag.toLowerCase()))) && (lower === "width" || lower === "height")) {
      if (DIMENSION.test(value.trim())) out.attrs[lower] = value.trim();
      else drop(name);
      continue;
    }
    if ((tag === "th" || tag === "td") && (lower === "colspan" || lower === "rowspan")) {
      const n = Number(value.trim());
      if (/^\d{1,4}$/.test(value.trim()) && n >= 1 && n <= 1000) out.attrs[lower] = String(n);
      else drop(name);
      continue;
    }
    if (svg && !attribute.prefix) {
      if (name === "id") {
        if (SVG_ID.test(value)) out.attrs.id = value;
        else drop(name);
        continue;
      }
      if (name === "xmlns") {
        if (tag === "svg" && value === SVG_NAMESPACE) out.attrs.xmlns = value;
        else drop(name);
        continue;
      }
      if (SVG_ATTRIBUTES.has(name)) {
        const checked = svgValue(name, value);
        if ("value" in checked) out.attrs[name] = checked.value;
        else drop(name, checked.removal, value.trim());
        continue;
      }
    }
    drop(name);
  }
  return out;
}

/** Text alone and inline elements make a text layer; anything else a frame. */
function isInlineContent(children: ParsedChild[]): boolean {
  return children.every((child) => child.type === "text" || INLINE_ELEMENTS.has(child.tag));
}

/**
 * Children as kept: adjacent text joined; in an element holding other elements, text that is only
 * spaces is layout and goes. Inside SVG, only `text`, `tspan` and `title` keep text.
 */
export function normalizeChildren(children: ParsedChild[], tag: string, svg: boolean): ParsedChild[] {
  const joined: ParsedChild[] = [];
  for (const child of children) {
    if (child.type === "text" && svg && !SVG_TEXT.has(tag)) continue;
    const last = joined[joined.length - 1];
    if (child.type === "text" && last?.type === "text") last.text += child.text;
    else joined.push(child.type === "text" ? { type: "text", text: child.text } : child);
  }
  const kept = isInlineContent(joined) ? joined : joined.filter((child) => child.type !== "text" || child.text.trim() !== "");
  return kept.filter((child) => child.type !== "text" || child.text !== "");
}

export function kindOf(node: Pick<ParsedNode, "tag" | "children">, root: boolean): LayerKind {
  if (root) return "artboard";
  if (node.tag === "img") return "image";
  if (node.tag === "svg") return "vector";
  if (!node.children.length) return "shape";
  return isInlineContent(node.children) ? "text" : "frame";
}

/** The text an element shows, spaces collapsed. */
export function textOf(node: ParsedChild): string {
  if (node.type === "text") return node.text;
  if (node.tag === "br") return " ";
  return node.children.map(textOf).join("");
}

const KIND_LABELS: Record<LayerKind, string> = {
  artboard: "Artboard",
  text: "Text",
  image: "Image",
  vector: "Vector",
  frame: "Frame",
  shape: "Rectangle",
};

/** What the Layers panel calls an element without a name: its first words for text, "Image", "Frame" and so on. */
export function labelOf(node: Pick<ParsedNode, "name" | "kind" | "tag" | "children">): string {
  if (node.name) return node.name;
  if (node.kind === "text") {
    const words = node.children.map(textOf).join("").replace(/\s+/g, " ").trim();
    if (words) return words.length > 40 ? `${words.slice(0, 40).trimEnd()}…` : words;
  }
  if (node.tag === "hr" || node.tag === "line") return "Line";
  return KIND_LABELS[node.kind];
}

function cleanNodes(nodes: P5Node[], ctx: Context, path: string): ParsedChild[] {
  const out: ParsedChild[] = [];
  nodes.forEach((node, index) => {
    if (node.nodeName === "#text") {
      out.push({ type: "text", text: (node as DefaultTreeAdapterTypes.TextNode).value });
      return;
    }
    if (!isElement(node)) return; // Comments and anything else.
    const cleaned = cleanElement(node, ctx, `${path}.${index}`);
    if (Array.isArray(cleaned)) out.push(...cleaned);
    else if (cleaned) out.push(cleaned);
  });
  return out;
}

/** A kept element, the children of an unwrapped one, or null for a dropped one. */
function cleanElement(element: P5Element, ctx: Context, path: string, rootId?: string): ParsedNode | ParsedChild[] | null {
  const root = rootId !== undefined;
  const { tag, svg, action } = classify(element);
  const ownId = attr(element, "data-oid");
  if (action === "drop") {
    ctx.removed.push({ what: "element", name: tag, ...(isElementId(ownId) ? { oid: ownId } : {}) });
    return null;
  }
  if (action === "unwrap") {
    ctx.removed.push({ what: "element", name: tag, ...(isElementId(ownId) ? { oid: ownId } : {}) });
    return cleanNodes(element.childNodes, ctx, path);
  }
  const oid = rootId ?? giveId(ctx, ownId, `${path}:${tag}`, 6);
  ctx.count++;
  const cleaned = cleanAttributes(element, tag, svg, root, oid, ctx);
  if (root) ctx.root = { preset: cleaned.preset, x: cleaned.x, y: cleaned.y };
  const children = normalizeChildren(cleanNodes(element.childNodes, ctx, path), tag, svg);
  const node: ParsedNode = {
    type: "element",
    oid,
    tag,
    kind: "shape",
    name: cleaned.name,
    label: "",
    bind: cleaned.bind,
    attrs: cleaned.attrs,
    styles: cleaned.styles,
    children: VOID_ELEMENTS.has(tag) ? [] : children,
  };
  node.kind = kindOf(node, root);
  node.label = labelOf(node);
  return node;
}

function isRootElement(node: P5Node): node is P5Element {
  return isElement(node) && node.namespaceURI === NS.HTML && node.tagName === "div" && attr(node, "data-artboard") !== undefined;
}

function newContext(fragment: DefaultTreeAdapterTypes.DocumentFragment, ids: "stable" | "fresh", seed: string, taken: Set<string>): Context {
  collectIds(fragment.childNodes, taken);
  return { removed: [], taken, used: new Set(), ids, seed, count: 0, root: { preset: null, x: 0, y: 0 } };
}

/**
 * Sanitizes and parses an artboard. The root is the first top-level `div` with `data-artboard`;
 * anything outside it is dropped. HTML with no root at all (an empty file, a hand-written page)
 * is put inside a new one, so nothing written by hand is lost.
 */
export function cleanArtboard(html: string, options: SanitizeOptions = {}): { tree: ParsedArtboard; removed: Removal[] } {
  const fragment = parseFragment(html);
  const forcedId = isArtboardId(options.id) ? options.id : undefined;
  const rootIndex = fragment.childNodes.findIndex(isRootElement);
  const ownRootId = rootIndex >= 0 ? attr(fragment.childNodes[rootIndex] as P5Element, "data-oid") : undefined;
  // Ids for elements without one come from where they sit and the artboard's id, so reading the
  // file with or without its id names them the same way.
  const seed = forcedId ?? (isArtboardId(ownRootId) ? ownRootId : "");
  const ctx = newContext(fragment, options.ids ?? "stable", seed, new Set(forcedId ? [forcedId] : []));
  const newRootId = () => forcedId ?? (ctx.ids === "fresh" ? newUniqueId(8, ctx.taken) : stableId(`${ctx.seed}/root`, 8, ctx.taken));

  let root: ParsedNode;
  if (rootIndex >= 0) {
    const element = fragment.childNodes[rootIndex] as P5Element;
    // Anything outside the root is dropped: a second root too.
    fragment.childNodes.forEach((node, index) => {
      if (index !== rootIndex && isElement(node)) ctx.removed.push({ what: "element", name: node.tagName.toLowerCase() });
    });
    const own = attr(element, "data-oid");
    const rootId = forcedId ?? (isArtboardId(own) ? own : newRootId());
    ctx.used.add(rootId);
    ctx.taken.add(rootId);
    root = cleanElement(element, ctx, "r", rootId) as ParsedNode;
  } else {
    const rootId = newRootId();
    ctx.used.add(rootId);
    ctx.taken.add(rootId);
    ctx.count++;
    root = {
      type: "element",
      oid: rootId,
      tag: "div",
      kind: "artboard",
      name: null,
      label: "Artboard",
      bind: null,
      attrs: {},
      styles: {},
      children: normalizeChildren(cleanNodes(fragment.childNodes, ctx, "r"), "div", false),
    };
  }
  const tree: ParsedArtboard = {
    id: root.oid,
    name: root.name,
    preset: ctx.root.preset,
    x: ctx.root.x,
    y: ctx.root.y,
    width: pxValue(root.styles.width),
    height: pxValue(root.styles.height),
    root,
    elementCount: ctx.count,
  };
  return { tree, removed: ctx.removed };
}

/**
 * HTML to put inside an artboard (an insert or a replace): sanitized as content, never as a root,
 * with fresh ids for elements without one and for any whose id is in `taken` (ids already in the
 * artboard). Ids given out are added to `taken`.
 */
export function cleanFragment(html: string, taken: Set<string>): { nodes: ParsedChild[]; removed: Removal[]; count: number } {
  const fragment = parseFragment(html);
  const inUse = new Set(taken);
  const ctx = newContext(fragment, "fresh", "", taken);
  // Ids the artboard already uses count as used, so an element that brings one gets a new one.
  ctx.used = inUse;
  const nodes = normalizeChildren(cleanNodes(fragment.childNodes, ctx, "f"), "div", false);
  return { nodes, removed: ctx.removed, count: ctx.count };
}

/**
 * Keeps only what an artboard may hold, and answers what it took out. The HTML comes back
 * serialized the stable way (serializeArtboard), with an id on every element.
 */
export function sanitizeArtboard(html: string, options: SanitizeOptions = {}): { html: string; removed: Removal[] } {
  const { tree, removed } = cleanArtboard(html, options);
  return { html: serializeArtboard(tree), removed };
}

/**
 * The artboard as a tree: each element's oid, kind, name, styles and children, and the root's id,
 * name, preset, x, y, width and height. The HTML is sanitized first, so the tree holds only what
 * an artboard may.
 */
export function parseArtboard(html: string, options: SanitizeOptions = {}): ParsedArtboard {
  return cleanArtboard(html, options).tree;
}
