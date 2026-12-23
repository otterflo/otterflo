import type { TreeState } from "@/lib/tree/tree-state";
import { MAX_ITEMS, pathsIn, taskKeyOf, taskKeysIn, workspacePathOf } from "./item-links";
import { parseTaskRange, RANGE_DASH, type TaskRange } from "./records/range";

/*
 * A rehype step for chat answers: it marks where the workspace's records are, before the Markdown
 * parts draw (./chat-items.tsx). Only where things stand is decided here; whether each is a record
 * the person can see is asked when it draws, and anything that isn't stays as written.
 *
 * - A list whose every item starts with a link to one of the workspace's records is a record list
 *   (`data-record-list` on the `ul`/`ol`, its links in `data-record-key`): one card, a row per item.
 *   Each item gets `data-record-row` (its link) and two children: the link as written
 *   (`data-record-head`) and what follows it, the agent's note about it (`data-record-note`), with
 *   the dash or colon that joined them taken off. Two task links of one team joined by a dash
 *   (`[GEN-2](…) – [GEN-5](…)`) are one row for the range: `data-record-end` is the second link.
 *   A list with any other kind of item stays a list.
 * - A paragraph (outside a list) whose every line is one record link becomes a record list too,
 *   one row per line, with no notes.
 * - When the whole answer has one record row, its list is `data-record-open`: it opens by default.
 * - Any other link to a record, in a sentence or a note: `data-item="mention"`.
 * - Inline code that is a workspace path (`data-item-path`) or one task key (`data-item-key`).
 * - A task key in running text (`MKT-1`, with a team's prefix): a span with `data-item-key`.
 * - With `tree`, a workspace path in running text: a span with `data-item-path`.
 * - Without `lists`, only mentions: every list and paragraph stays as it was written (a comment).
 *
 * At most MAX_ITEMS per answer, in reading order (a range counts each of its tasks); the rest stay
 * as they were. A list goes whole or not at all.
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
  /** Whether a link's URL is one of the workspace's records (./item-links.ts, itemFromHref). */
  isItem: (href: string) => boolean;
  /** The task a link's URL is, by its key (`MKT-1`), for ranges; null for any other link. */
  taskKey?: (href: string) => string | null;
  /** The workspace's teams' task prefixes, upper case: `MKT`. */
  prefixes: ReadonlySet<string>;
  /** Whether lists of record links become record lists. Yes unless told otherwise. */
  lists?: boolean;
  /** The workspace's tree, to find paths written in sentences. */
  tree?: TreeState;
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

/** What joins a record's link to its note: a dash, a colon or a dot, with its spaces. */
const SEPARATOR = /^\s*(?:[–—:·|]|-(?=\s))?\s*/;

/** Block elements: a note holding one is a block of its own. */
const BLOCKS = new Set(["p", "ul", "ol", "pre", "blockquote", "table", "h1", "h2", "h3", "h4", "h5", "h6", "hr"]);

const hrefOf = (link: HastElement) => link.properties.href as string;

/** A list item read as a record row: its head (the link, or a range's two links and the dash), its note. */
interface Row {
  item: HastElement;
  head: HastElement[] | HastNode[];
  link: HastElement;
  end: HastElement | null;
  range: TaskRange | null;
  note: HastNode[];
  /** The note holds blocks (a loose item's paragraphs, a nested list). */
  block: boolean;
}

/** The note's nodes, the separator at its start taken off; none when nothing is left. */
function noteNodes(inline: HastNode[]): HastNode[] {
  const nodes = [...inline];
  const first = nodes[0];
  if (first?.type === "text") {
    const value = (first as HastText).value.replace(SEPARATOR, "");
    if (value) nodes[0] = { type: "text", value };
    else nodes.shift();
  }
  return nodes.some((node) => !isBlank(node)) ? nodes : [];
}

/** A task's key or a path that running text names, and where. */
export interface NamedItem {
  start: number;
  end: number;
  key?: string;
  path?: string;
  /** The path's node. */
  nodeId?: string;
}

/**
 * The tasks and, with the tree, the files and folders running text names, in order. A key inside a
 * path (`/Marketing/Tasks/MKT-1 Launch.md`) is the path's.
 */
export function namesIn(text: string, prefixes: ReadonlySet<string>, tree?: TreeState): NamedItem[] {
  const paths = tree ? pathsIn(text, tree) : [];
  const keys = taskKeysIn(text, prefixes).filter((key) => !paths.some((path) => key.start < path.end && key.end > path.start));
  return [...paths.map(({ start, end, path, node }) => ({ start, end, path, nodeId: node.id })), ...keys].sort((a, b) => a.start - b.start);
}

export function markItems(options: MarkOptions) {
  const max = options.max ?? MAX_ITEMS;
  return (tree: HastParent) => {
    let count = 0;
    const room = () => count < max;
    const lists: HastElement[] = [];
    let rows = 0;
    const itemLink = (node: HastNode | undefined): node is HastElement =>
      isElement(node, "a") && typeof node.properties.href === "string" && options.isItem(node.properties.href);

    /** An item that starts with a record link: its row; null for any other item. */
    const rowOf = (item: HastElement): Row | null => {
      const shown = meaningful(item);
      const loose = isElement(shown[0], "p");
      const first = loose ? (shown[0] as HastElement) : null;
      const holder = first ? first.children : item.children;
      const start = holder.findIndex((node) => !isBlank(node));
      const link = holder[start];
      if (!itemLink(link)) return null;
      let after = start + 1;
      let end: HastElement | null = null;
      let range: TaskRange | null = null;
      const dash = holder[after];
      const second = holder[after + 1];
      if (options.taskKey && dash?.type === "text" && RANGE_DASH.test((dash as HastText).value) && itemLink(second)) {
        const from = options.taskKey(hrefOf(link));
        const to = options.taskKey(hrefOf(second));
        range = from && to ? parseTaskRange(from, to) : null;
        if (range) {
          end = second;
          after += 2;
        }
      }
      const head = holder.slice(start, after);
      const inline = noteNodes(holder.slice(after));
      if (first) {
        // A loose item: the rest of its first paragraph, then its other blocks.
        const rest = shown.slice(1);
        const note: HastNode[] = [...(inline.length ? [{ type: "element", tagName: "p", properties: {}, children: inline } as HastElement] : []), ...rest];
        return { item, head, link, end, range, note, block: true };
      }
      return { item, head, link, end, range, note: inline, block: inline.some((node) => isElement(node) && BLOCKS.has(node.tagName)) };
    };

    /** Marks a record list and its rows; returns the notes, still to be read for mentions. */
    const markList = (list: HastElement, found: Row[]): HastElement[] => {
      list.properties.dataRecordList = "";
      list.properties.dataRecordKey = found.map((row) => [hrefOf(row.link), row.end ? hrefOf(row.end) : null].filter(Boolean).join("–")).join(" ");
      lists.push(list);
      const notes: HastElement[] = [];
      for (const row of found) {
        count += row.range ? row.range.keys.length : 1;
        rows += 1;
        row.link.properties.dataRecord = "row";
        if (row.end) row.end.properties.dataRecord = "end";
        row.item.properties.dataRecordRow = hrefOf(row.link);
        if (row.end) row.item.properties.dataRecordEnd = hrefOf(row.end);
        const head: HastElement = { type: "element", tagName: "span", properties: { dataRecordHead: "" }, children: row.head as HastNode[] };
        row.item.children = [head];
        if (row.note.length) {
          const note: HastElement = { type: "element", tagName: row.block ? "div" : "span", properties: { dataRecordNote: "" }, children: row.note };
          row.item.children.push(note);
          notes.push(note);
        }
      }
      return notes;
    };

    /** A list whose every item starts with a record link, when it fits: marked. */
    const recordList = (list: HastElement): HastElement[] | null => {
      const items = meaningful(list);
      if (!items.length || !items.every((item) => isElement(item, "li"))) return null;
      const found: Row[] = [];
      for (const item of items as HastElement[]) {
        const row = rowOf(item);
        if (!row) return null;
        found.push(row);
      }
      const cost = found.reduce((sum, row) => sum + (row.range ? row.range.keys.length : 1), 0);
      if (cost > max - count) return null;
      return markList(list, found);
    };

    /** A paragraph whose every line is one record link: a list of them, made in its place. */
    const paragraphList = (paragraph: HastElement): boolean => {
      const all = lines(paragraph);
      if (!all.length || all.length > max - count || !all.every((line) => line.length === 1 && itemLink(line[0]))) return false;
      paragraph.tagName = "ul";
      paragraph.properties = {};
      paragraph.children = all.map((line) => ({ type: "element", tagName: "li", properties: {}, children: line }) as HastElement);
      markList(
        paragraph,
        (paragraph.children as HastElement[]).map((item) => ({ item, head: item.children, link: item.children[0] as HastElement, end: null, range: null, note: [], block: false })),
      );
      return true;
    };

    /** `records`: lists here may become record lists (not inside a list item, nor inside a note). */
    const visit = (parent: HastParent, records: boolean) => {
      const out: HastNode[] = [];
      for (const child of parent.children) {
        if (child.type === "text") {
          out.push(...splitNames(child as HastText));
          continue;
        }
        out.push(child);
        if (!isElement(child)) continue;
        if (records && room() && (child.tagName === "ul" || child.tagName === "ol")) {
          const notes = recordList(child);
          if (notes) {
            for (const note of notes) visit(note, false);
            continue;
          }
        }
        if (records && room() && child.tagName === "p" && paragraphList(child)) continue;
        if (child.tagName === "a") {
          if (room() && itemLink(child)) {
            child.properties.dataItem = "mention";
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
        visit(child, records && child.tagName !== "li");
      }
      parent.children = out;
    };

    /** A text node, its task keys and paths taken out as spans while there is room. */
    const splitNames = (text: HastText): HastNode[] => {
      if (!room()) return [text];
      const names = namesIn(text.value, options.prefixes, options.tree);
      if (!names.length) return [text];
      const out: HastNode[] = [];
      let at = 0;
      for (const { start, end, key, path } of names) {
        if (!room()) break;
        if (start > at) out.push({ type: "text", value: text.value.slice(at, start) });
        const properties = key ? { dataItemKey: key } : { dataItemPath: path };
        out.push({ type: "element", tagName: "span", properties, children: [{ type: "text", value: text.value.slice(start, end) }] });
        count += 1;
        at = end;
      }
      if (at < text.value.length) out.push({ type: "text", value: text.value.slice(at) });
      return out;
    };

    visit(tree, options.lists ?? true);
    if (rows === 1) lists[0]!.properties.dataRecordOpen = "";
  };
}
