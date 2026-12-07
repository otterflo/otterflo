import { MAX_ITEMS, taskKeyOf, taskKeysIn, workspacePathOf } from "./item-links";

/*
 * A rehype step for chat answers: it marks what may become an item's card or chip, before the
 * Markdown parts draw (./chat-items.tsx). Only where things stand is decided here; whether each
 * is an item the person can see is asked when it draws, and anything that isn't stays as written.
 *
 * - A link to one of the workspace's items: `data-item="card"` when it is alone in its paragraph
 *   or list item (or each line of its paragraph is one such link), else `data-item="chip"`. A
 *   paragraph of cards is marked `data-item-holder` so it draws as a block, and so is a list item
 *   holding one, with its list's tag (`ul` items lose their bullet).
 * - Inline code that is a workspace path (`data-item-path`) or one task key (`data-item-key`).
 * - A task key in running text (`MKT-1`, with a team's prefix): a span with `data-item-key`.
 *
 * At most MAX_ITEMS per answer, in reading order; the rest stay as they were.
 */

interface HastText {
  type: "text";
  value: string;
}

interface HastElement {
  type: "element";
  tagName: string;
  properties: Record<string, unknown>;
  children: HastNode[];
}

type HastNode = HastText | HastElement | { type: "comment" | "doctype" | "raw"; value?: string };

interface HastParent {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children: HastNode[];
}

export interface MarkOptions {
  /** Whether a link's URL is one of the workspace's items (./item-links.ts, itemFromHref). */
  isItem: (href: string) => boolean;
  /** The workspace's teams' task prefixes, upper case: `MKT`. */
  prefixes: ReadonlySet<string>;
  max?: number;
}

const isElement = (node: HastNode | undefined, tagName?: string): node is HastElement =>
  node?.type === "element" && (tagName === undefined || (node as HastElement).tagName === tagName);

const isBlank = (node: HastNode) => node.type === "text" && !(node as HastText).value.trim();

/** The children that show something: no whitespace between them. */
const meaningful = (parent: HastParent) => parent.children.filter((child) => !isBlank(child));

/** Text split into lines at its line breaks (`\n` in text, or `<br>`), each line's own nodes. */
function lines(parent: HastParent): HastNode[][] {
  const out: HastNode[][] = [[]];
  for (const child of parent.children) {
    if (isElement(child, "br") || (child.type === "text" && (child as HastText).value.includes("\n"))) {
      if (child.type === "text" && (child as HastText).value.trim()) out[out.length - 1]!.push(child);
      out.push([]);
      continue;
    }
    out[out.length - 1]!.push(child);
  }
  return out.map((line) => line.filter((node) => !isBlank(node))).filter((line) => line.length > 0);
}

const textOf = (node: HastNode): string =>
  node.type === "text" ? (node as HastText).value : isElement(node) ? node.children.map(textOf).join("") : "";

export function markItems(options: MarkOptions) {
  const max = options.max ?? MAX_ITEMS;
  return (tree: HastParent) => {
    let count = 0;
    const room = () => count < max;
    const itemLink = (node: HastNode): node is HastElement =>
      isElement(node, "a") && typeof node.properties.href === "string" && options.isItem(node.properties.href);

    /** A paragraph whose every line is one item link: its links are cards. */
    const cardParagraph = (paragraph: HastParent) => {
      const all = lines(paragraph);
      return all.length > 0 && all.length <= max - count && all.every((line) => line.length === 1 && itemLink(line[0]));
    };

    const markCards = (paragraph: HastElement, holder: HastParent | null, list: string | undefined) => {
      paragraph.children = meaningful(paragraph).filter((child) => !isElement(child, "br"));
      paragraph.properties.dataItemHolder = "";
      for (const link of paragraph.children as HastElement[]) {
        link.properties.dataItem = "card";
        count += 1;
      }
      if (holder?.properties && list) holder.properties.dataItemHolder = list;
    };

    const visit = (parent: HastParent, ancestors: HastParent[]) => {
      const above = ancestors[ancestors.length - 1];
      // A paragraph of cards: alone in a list item, the item is the holder too.
      if (isElement(parent as HastNode, "p") && room() && cardParagraph(parent)) {
        const item = above && isElement(above as HastNode, "li") && meaningful(above).length === 1 ? above : null;
        const list = item ? ancestors[ancestors.length - 2]?.tagName : undefined;
        markCards(parent as HastElement, item, list);
        return;
      }
      // A tight list item that is one link: a card, in place of the paragraph it would have.
      if (isElement(parent as HastNode, "li") && room()) {
        const shown = meaningful(parent);
        if (shown.length === 1 && itemLink(shown[0])) {
          (shown[0] as HastElement).properties.dataItem = "card";
          parent.properties!.dataItemHolder = above?.tagName ?? "ul";
          count += 1;
          return;
        }
      }
      const out: HastNode[] = [];
      for (const child of parent.children) {
        if (child.type === "text") {
          out.push(...splitKeys(child as HastText));
          continue;
        }
        out.push(child);
        if (!isElement(child)) continue;
        if (child.tagName === "a") {
          if (room() && itemLink(child)) {
            child.properties.dataItem = "chip";
            count += 1;
          }
          // Text inside a link stays the link's.
          continue;
        }
        if (child.tagName === "pre") continue;
        if (child.tagName === "code") {
          if (!room()) continue;
          const text = textOf(child);
          const key = taskKeyOf(text, options.prefixes);
          const path = key ? null : workspacePathOf(text);
          if (key) child.properties.dataItemKey = key;
          else if (path) child.properties.dataItemPath = path;
          if (key || path) count += 1;
          continue;
        }
        visit(child, [...ancestors, parent]);
      }
      parent.children = out;
    };

    /** A text node, its task keys taken out as spans while there is room. */
    const splitKeys = (text: HastText): HastNode[] => {
      if (!room()) return [text];
      const keys = taskKeysIn(text.value, options.prefixes);
      if (!keys.length) return [text];
      const out: HastNode[] = [];
      let at = 0;
      for (const { start, end, key } of keys) {
        if (!room()) break;
        if (start > at) out.push({ type: "text", value: text.value.slice(at, start) });
        out.push({ type: "element", tagName: "span", properties: { dataItemKey: key }, children: [{ type: "text", value: text.value.slice(start, end) }] });
        count += 1;
        at = end;
      }
      if (at < text.value.length) out.push({ type: "text", value: text.value.slice(at) });
      return out;
    };

    visit(tree, []);
  };
}
