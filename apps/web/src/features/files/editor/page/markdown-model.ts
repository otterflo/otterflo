import type { JSONContent } from "@tiptap/core";
import type { MarkdownManager } from "@tiptap/markdown";
import { Fragment, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { Marked } from "marked";

/*
 * Markdown in, Markdown out, without rewriting what nobody touched (W64, "fidelity").
 *
 * Agents and people's own editors share these files, so the page must never reformat them:
 *
 * 1. Opening a file splits it into top-level blocks with the same lexer @tiptap/markdown uses
 *    (marked, with the editor's tokenizers), keeping each block's exact text and the exact text
 *    between blocks (the "gaps"). Front matter and a byte-order mark stay aside, verbatim.
 * 2. The editor loads the blocks' nodes. Its top-level nodes right after loading are the
 *    baseline, each one knowing the block it came from.
 * 3. On a change, the new top-level nodes are matched to the baseline (common prefix and suffix,
 *    then a longest common subsequence on node equality). A block whose nodes all match, in
 *    order, writes back its original text; a changed or new node goes through the serializer.
 *    Joins between untouched neighbors are the original gaps.
 * 4. Inside a changed list or table, untouched items and rows keep their text too, and a ticked
 *    checkbox only flips its `[ ]`.
 *
 * Line endings: the lexer sees LF; blocks and gaps are cut from the original text, so CRLF (or
 * a mix) survives, and new text uses the file's own line ending. The trailing newline (or its
 * absence) is kept.
 */

export interface SourceSpan {
  /** The text from the file, its trailing line breaks left out (those belong to the gap). */
  raw: string;
  /** 1-based lines in the whole file. */
  startLine: number;
  endLine: number;
}

export interface SourceBlock extends SourceSpan {
  /** What the block reads as. One node, or two for a list that mixes to-dos and bullets. */
  nodes: JSONContent[];
  /** A list's items, when they could be told apart: for item-level writes and to mark what changed. */
  items?: SourceItems;
  /** A table's rows (header first, the delimiter row left out). */
  rows?: SourceSpan[];
}

export interface SourceItems {
  spans: SourceSpan[];
  /** The text between items. */
  gaps: string[];
  /** The first item's marker (`-`, `*`, `+`, `1.`, `1)`), for new items. */
  marker: string;
}

export interface PageSource {
  /** A byte-order mark and front matter, kept verbatim and out of the page. */
  head: string;
  /** The front matter's text, without its `---` lines, or null. */
  frontMatter: string | null;
  /** Text before the first block (blank lines). */
  leading: string;
  blocks: SourceBlock[];
  /** `gaps[i]` is the text between `blocks[i]` and `blocks[i + 1]`. */
  gaps: string[];
  /** Text after the last block: usually the final newline. */
  trailing: string;
  /** The file's line ending, for new text. */
  eol: "\n" | "\r\n";
}

export interface MarkdownKit {
  manager: MarkdownManager;
  schema: Schema;
}

const FRONT_MATTER = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
const TRAILING_BREAKS = /(?:\n[ \t]*)+$/;

/** A marked instance of the editor's own: @tiptap/markdown registers tokenizers on it. */
export function createPageMarked(): Marked {
  return new Marked({ gfm: true });
}

/** The ending most lines use; LF when there are none. */
export function lineEndingOf(text: string): "\n" | "\r\n" {
  const crlf = text.match(/\r\n/g)?.length ?? 0;
  const lf = (text.match(/\n/g)?.length ?? 0) - crlf;
  return crlf > lf ? "\r\n" : "\n";
}

/** The text with LF endings, and where each of its offsets falls in the original. */
function normalize(text: string): { norm: string; original: (offset: number) => number } {
  if (!text.includes("\r")) return { norm: text, original: (offset) => offset };
  const positions: number[] = [];
  let norm = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    positions.push(i);
    if (ch === "\r") {
      norm += "\n";
      if (text[i + 1] === "\n") i++;
    } else {
      norm += ch;
    }
  }
  positions.push(text.length);
  return { norm, original: (offset) => positions[offset] ?? text.length };
}

function countLines(text: string, end: number): number {
  let lines = 0;
  for (let i = 0; i < end; i++) if (text.charCodeAt(i) === 10) lines++;
  return lines;
}

interface Lexed {
  type: string;
  raw: string;
  [key: string]: unknown;
}

type InternalManager = {
  parseTokens?: (tokens: unknown[], implicitEmptyParagraphs?: boolean) => JSONContent[];
  activeParseLexer?: unknown;
};

/** A token's nodes through the editor's parse handlers, or null when it doesn't read cleanly. */
function parseToken(kit: MarkdownKit, token: Lexed, lexer: unknown): JSONContent[] | null {
  const internal = kit.manager as unknown as InternalManager;
  let nodes: JSONContent[];
  try {
    if (typeof internal.parseTokens === "function") {
      const previous = internal.activeParseLexer;
      internal.activeParseLexer = lexer;
      try {
        nodes = internal.parseTokens.call(kit.manager, [token], false);
      } finally {
        internal.activeParseLexer = previous;
      }
    } else {
      nodes = kit.manager.parse(token.raw).content ?? [];
    }
  } catch {
    return null;
  }
  nodes = nodes.map((node) => joinSoftBreaks(kit.schema, wrapStrayInlines(kit.schema, node, true)));
  if (nodes.length === 0) return null;
  try {
    for (const node of nodes) kit.schema.nodeFromJSON(node).check();
  } catch {
    return null;
  }
  return nodes;
}

/**
 * A line break inside a paragraph that isn't a hard break (two spaces or a backslash before it)
 * is a soft break: the file wrapped a long line. Markdown reads it as a space, so the page does
 * too; the editor's pre-wrap would show it as a new line. Code keeps its lines. An untouched
 * block still writes back its exact text, line breaks included (the baseline is these nodes).
 */
function joinSoftBreaks(schema: Schema, node: JSONContent): JSONContent {
  if (node.type && schema.nodes[node.type]?.spec.code) return node;
  if (node.type === "text") return node.text?.includes("\n") ? { ...node, text: node.text.replace(/[ \t]*\n[ \t]*/g, " ") } : node;
  if (!node.content) return node;
  return { ...node, content: node.content.map((child) => joinSoftBreaks(schema, child)) };
}

/**
 * The document with its soft breaks joined, as a page loads now. A live room's document seeded
 * before then keeps them as newlines; joined, its untouched blocks still match the baseline and
 * keep their bytes, instead of being written again on the next save.
 */
function withSoftBreaksJoined(doc: PMNode, schema: Schema): PMNode {
  let found = false;
  doc.descendants((node) => {
    if (found || node.type.spec.code) return false;
    if (node.isText && node.text!.includes("\n")) found = true;
    return !found;
  });
  return found ? schema.nodeFromJSON(joinSoftBreaks(schema, doc.toJSON() as JSONContent)) : doc;
}

/**
 * Markdown puts a lone image in its own paragraph; the paragraph parser unwraps it. Images are
 * inline here, so wrap any inline node that lands where blocks go.
 */
function wrapStrayInlines(schema: Schema, node: JSONContent, topLevel = false): JSONContent {
  const type = node.type ? schema.nodes[node.type] : undefined;
  if (topLevel && type?.isInline) return { type: "paragraph", content: [node] };
  if (!node.content || !type || type.isTextblock) return node;
  const content: JSONContent[] = [];
  let run: JSONContent[] | null = null;
  for (const child of node.content) {
    const childType = child.type ? schema.nodes[child.type] : undefined;
    if (childType?.isInline && type.contentMatch.matchType(schema.nodes.paragraph!)) {
      run ??= [];
      run.push(child);
      continue;
    }
    if (run) content.push({ type: "paragraph", content: run });
    run = null;
    content.push(wrapStrayInlines(schema, child));
  }
  if (run) content.push({ type: "paragraph", content: run });
  return { ...node, content };
}

const ITEM_MARKER = /^( {0,3})([-+*]|\d{1,9}[.)])(?=[ \t]|$)/;

/** A list block's items: each starts at a marker with the first item's indent. */
function splitItems(raw: string, firstLine: number): SourceItems | undefined {
  const lines = raw.split("\n");
  const first = ITEM_MARKER.exec(lines[0] ?? "");
  if (!first) return undefined;
  const indent = first[1]!.length;
  const starts: number[] = [];
  lines.forEach((line, index) => {
    const match = ITEM_MARKER.exec(line);
    if (match && match[1]!.length === indent) starts.push(index);
  });
  const spans: SourceSpan[] = [];
  const gaps: string[] = [];
  starts.forEach((start, index) => {
    const end = index + 1 < starts.length ? starts[index + 1]! : lines.length;
    const text = lines.slice(start, end).join("\n");
    const body = text.replace(TRAILING_BREAKS, "");
    spans.push({ raw: body, startLine: firstLine + start, endLine: firstLine + start + Math.max(0, body.split("\n").length - 1) });
    if (index + 1 < starts.length) gaps.push(text.slice(body.length) + "\n");
  });
  return { spans, gaps, marker: first[2]! };
}

/** Opens a file's text as blocks (see the top of this file). */
export function parsePage(text: string, kit: MarkdownKit): PageSource {
  let head = text.startsWith("﻿") ? "﻿" : "";
  let frontMatter: string | null = null;
  const front = FRONT_MATTER.exec(text.slice(head.length));
  if (front) {
    head += front[0];
    frontMatter = front[1] ?? "";
  }
  const body = text.slice(head.length);
  const eol = lineEndingOf(text);
  const headLines = countLines(head.replace(/\r\n?/g, "\n"), head.length);
  const { norm, original } = normalize(body);
  const cut = (from: number, to: number) => body.slice(original(from), original(to));

  const marked = kit.manager.instance;
  const lexer = new marked.Lexer(marked.defaults);
  let tokens: Lexed[];
  try {
    tokens = lexer.lex(norm) as unknown as Lexed[];
  } catch {
    tokens = [];
  }

  const blocks: SourceBlock[] = [];
  const gaps: string[] = [];
  let leading = "";
  let gapStart = 0;
  let position = 0;
  let consistent = true;

  for (const token of tokens) {
    if (!norm.startsWith(token.raw, position)) {
      consistent = false;
      break;
    }
    const tokenStart = position;
    position += token.raw.length;
    if (token.type === "space" || token.raw.trim() === "") continue;

    // Blank lines a tokenizer took in at either end belong to the gaps.
    const lead = /^(?:[ \t]*\n)*/.exec(token.raw)![0].length;
    const start = tokenStart + lead;
    const content = token.raw.slice(lead).replace(TRAILING_BREAKS, "");
    const end = start + content.length;
    const gap = cut(gapStart, start);
    if (blocks.length === 0) leading = gap;
    else gaps.push(gap);
    gapStart = end;

    const startLine = headLines + countLines(norm, start) + 1;
    const endLine = headLines + countLines(norm, Math.max(start, end - 1)) + 1;
    const raw = cut(start, end);
    const nodes = parseToken(kit, token, lexer) ?? [rawBlockNode(content, "unknown")];
    const block: SourceBlock = { raw, startLine, endLine, nodes };
    if (nodes.length === 1 && isListNode(nodes[0]!.type)) {
      const items = splitItems(content, startLine);
      if (items && items.spans.length === (nodes[0]!.content?.length ?? -1)) block.items = items;
    }
    if (nodes.length === 1 && nodes[0]!.type === "table") {
      const lines = content.split("\n");
      const rows = lines
        .map((line, index) => ({ raw: line, startLine: startLine + index, endLine: startLine + index }))
        .filter((_, index) => index !== 1);
      if (rows.length === (nodes[0]!.content?.length ?? -1)) block.rows = rows;
    }
    blocks.push(block);
  }

  if (!consistent || position !== norm.length) {
    // The lexer's tokens don't add up to the text: keep the whole body as one raw block, so
    // nothing is ever lost. Never seen in practice; here so a lexer change can't hurt a file.
    const start = /^(?:[ \t]*\n)*/.exec(norm)![0].length;
    const end = norm.replace(TRAILING_BREAKS, "").length;
    if (end <= start) return { head, frontMatter, leading: body, blocks: [], gaps: [], trailing: "", eol };
    const block: SourceBlock = {
      raw: cut(start, end),
      startLine: headLines + countLines(norm, start) + 1,
      endLine: headLines + countLines(norm, end - 1) + 1,
      nodes: [rawBlockNode(norm.slice(start, end), "unknown")],
    };
    return { head, frontMatter, leading: cut(0, start), blocks: [block], gaps: [], trailing: cut(end, norm.length), eol };
  }

  const trailing = blocks.length ? cut(gapStart, norm.length) : "";
  if (!blocks.length) leading = body;
  return { head, frontMatter, leading, blocks, gaps, trailing, eol };
}

function rawBlockNode(raw: string, kind: string): JSONContent {
  return { type: "rawBlock", attrs: { raw: raw.replace(/\n+$/, ""), kind } };
}

const LIST_TYPES = new Set(["bulletList", "orderedList", "taskList"]);
const isListNode = (type: string | undefined) => Boolean(type && LIST_TYPES.has(type));

/** The document to load: every block's nodes, in order. */
export function pageContent(source: PageSource): JSONContent {
  const content = source.blocks.flatMap((block) => block.nodes);
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

/** What a change is compared against: the editor's nodes right after loading. */
export interface PageBaseline {
  source: PageSource;
  nodes: readonly PMNode[];
  /** The block each baseline node came from. */
  blockOf: readonly number[];
  /** Each block's first node. */
  firstNodeOf: readonly number[];
}

/**
 * Pairs the loaded document's top-level nodes with the source's blocks. Null when the editor
 * changed the number of nodes while loading (then the page stays read-only).
 */
export function createBaseline(source: PageSource, doc: PMNode): PageBaseline | null {
  const nodes: PMNode[] = [];
  doc.forEach((node) => nodes.push(node));
  const blockOf: number[] = [];
  const firstNodeOf: number[] = [];
  source.blocks.forEach((block, index) => {
    firstNodeOf.push(blockOf.length);
    for (let i = 0; i < block.nodes.length; i++) blockOf.push(index);
  });
  if (source.blocks.length === 0) {
    // An empty file loads as one empty paragraph, which belongs to no block.
    return nodes.length === 1 && nodes[0]!.content.size === 0 ? { source, nodes: [], blockOf: [], firstNodeOf: [] } : null;
  }
  if (blockOf.length !== nodes.length) return null;
  return { source, nodes, blockOf, firstNodeOf };
}

const same = (a: PMNode, b: PMNode) => a === b || a.eq(b);

/** Matches two node lists in order: prefix, suffix, then an LCS in between. */
function matchNodes(old: readonly PMNode[], next: readonly PMNode[]): Int32Array {
  const oldToNew = new Int32Array(old.length).fill(-1);
  let head = 0;
  while (head < old.length && head < next.length && same(old[head]!, next[head]!)) {
    oldToNew[head] = head;
    head++;
  }
  let oldEnd = old.length;
  let newEnd = next.length;
  while (oldEnd > head && newEnd > head && same(old[oldEnd - 1]!, next[newEnd - 1]!)) {
    oldEnd--;
    newEnd--;
    oldToNew[oldEnd] = newEnd;
  }
  const n = oldEnd - head;
  const m = newEnd - head;
  if (n === 0 || m === 0) return oldToNew;

  if (n * m <= 250_000) {
    // Longest common subsequence, by table.
    const width = m + 1;
    const table = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        table[i * width + j] = same(old[head + i]!, next[head + j]!)
          ? table[(i + 1) * width + j + 1]! + 1
          : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (same(old[head + i]!, next[head + j]!) && table[i * width + j] === table[(i + 1) * width + j + 1]! + 1) {
        oldToNew[head + i] = head + j;
        i++;
        j++;
      } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) i++;
      else j++;
    }
    return oldToNew;
  }

  // Very large changes: ProseMirror keeps untouched nodes as the same objects, so match by
  // identity and keep the longest run in order.
  const index = new Map<PMNode, number>();
  for (let i = head; i < oldEnd; i++) index.set(old[i]!, i);
  const pairs: Array<[number, number]> = [];
  for (let j = head; j < newEnd; j++) {
    const i = index.get(next[j]!);
    if (i !== undefined) pairs.push([i, j]);
  }
  for (const [i, j] of longestIncreasing(pairs)) oldToNew[i] = j;
  return oldToNew;
}

function longestIncreasing(pairs: Array<[number, number]>): Array<[number, number]> {
  const tails: number[] = [];
  const previous = new Int32Array(pairs.length).fill(-1);
  pairs.forEach(([value], index) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (pairs[tails[mid]!]![0] < value) low = mid + 1;
      else high = mid;
    }
    if (low > 0) previous[index] = tails[low - 1]!;
    tails[low] = index;
  });
  const out: Array<[number, number]> = [];
  for (let k = tails.length ? tails[tails.length - 1]! : -1; k >= 0; k = previous[k]!) out.unshift(pairs[k]!);
  return out;
}

interface Piece {
  text: string;
  /** The block this piece stands for, when it has one. */
  origin?: number;
  kept: boolean;
  /** The node's type, and whether it still is its block's type (for reusing gaps). */
  type: string;
  sameType: boolean;
}

/** Turns the document back into the file's text (see the top of this file). */
export function serializePage(baseline: PageBaseline, doc: PMNode, kit: MarkdownKit): string {
  const { source } = baseline;
  const next: PMNode[] = [];
  withSoftBreaksJoined(doc, kit.schema).forEach((node) => next.push(node));
  const old = baseline.nodes;
  const oldToNew = matchNodes(old, next);
  const newToOld = new Int32Array(next.length).fill(-1);
  oldToNew.forEach((j, i) => {
    if (j >= 0) newToOld[j] = i;
  });

  const blockKept = source.blocks.map((block, b) => {
    const first = baseline.firstNodeOf[b]!;
    const at = oldToNew[first]!;
    if (at < 0) return false;
    for (let k = 1; k < block.nodes.length; k++) if (oldToNew[first + k] !== at + k) return false;
    return true;
  });

  // Changed nodes stand where the unmatched old nodes stood, in order.
  const replaces = new Int32Array(next.length).fill(-1);
  let previousAnchor = -1;
  let runStart = 0;
  for (let j = 0; j <= next.length; j++) {
    const anchor = j < next.length ? newToOld[j]! : old.length;
    if (j < next.length && anchor < 0) continue;
    let t = runStart;
    for (let i = previousAnchor + 1; i < anchor && t < j; i++) if (oldToNew[i]! < 0) replaces[t++] = i;
    previousAnchor = anchor;
    runStart = j + 1;
  }

  const eol = source.eol;
  const toEol = (text: string) => (eol === "\n" ? text : text.replace(/\n/g, eol));
  const pieces: Piece[] = [];
  for (let j = 0; j < next.length; j++) {
    const node = next[j]!;
    const matched = newToOld[j]!;
    if (matched >= 0) {
      const b = baseline.blockOf[matched]!;
      if (blockKept[b] && baseline.firstNodeOf[b] === matched) {
        const block = source.blocks[b]!;
        pieces.push({ text: block.raw, origin: b, kept: true, type: node.type.name, sameType: true });
        j += block.nodes.length - 1;
        continue;
      }
    }
    if (node.type.name === "paragraph" && node.content.size === 0) continue;
    const oldIndex = matched >= 0 ? matched : replaces[j]!;
    const origin = oldIndex >= 0 ? baseline.blockOf[oldIndex] : undefined;
    const oldNode = oldIndex >= 0 ? old[oldIndex] : undefined;
    const block = origin !== undefined ? source.blocks[origin] : undefined;
    const text =
      block && oldNode && block.nodes.length === 1 ? (rewriteBlock(block, oldNode, node, kit) ?? renderNode(node, kit)) : renderNode(node, kit);
    pieces.push({
      text: toEol(text),
      origin,
      kept: false,
      type: node.type.name,
      sameType: Boolean(oldNode && oldNode.type === node.type),
    });
  }

  const blank = eol + eol;
  let out = source.head + source.leading;
  pieces.forEach((piece, index) => {
    if (index > 0) out += separator(pieces[index - 1]!, piece, source, blank, eol);
    out += piece.text;
  });
  if (source.blocks.length === 0) {
    return pieces.length ? out + eol : out;
  }
  return out + source.trailing;
}

function separator(previous: Piece, piece: Piece, source: PageSource, blank: string, eol: string): string {
  const a = previous.origin;
  const b = piece.origin;
  if (a !== undefined && b !== undefined) {
    if (b > a) {
      const gap = b === a + 1 ? source.gaps[a]! : source.gaps[b - 1]!;
      if (b === a + 1 && previous.kept && piece.kept) return gap;
      if (/\n[ \t]*\r?\n/.test(gap)) return gap;
      if (b === a + 1 && previous.sameType && piece.sameType) return gap;
    }
  }
  // Lists written next to each other stay tight: Markdown reads them as one list either way, and
  // a list split by "Turn into" (bullets, then a to-do) shouldn't become a loose one.
  if (LIST_TYPES.has(previous.type) && LIST_TYPES.has(piece.type) && !(previous.kept && piece.kept)) return eol;
  return blank;
}

/** One node as Markdown, on its own. */
export function renderNode(node: PMNode, kit: MarkdownKit): string {
  const json = node.toJSON() as JSONContent;
  return kit.manager.renderNodes(json, { type: "doc", content: [json] }).replace(/^\n+|\n+$/g, "");
}

/**
 * A changed block, rewritten as little as possible: a ticked checkbox flips its `[ ]`; in a
 * list or a table, untouched items and rows keep their text. Null to serialize it whole.
 */
function rewriteBlock(block: SourceBlock, oldNode: PMNode, node: PMNode, kit: MarkdownKit): string | null {
  if (oldNode.type !== node.type) return null;
  const raw = block.raw.replace(/\r\n?/g, "\n");
  const ticked = flipCheckboxes(raw, oldNode, node);
  if (ticked !== null) return ticked;
  if (block.items && isListNode(node.type.name)) return rewriteList(block.items, oldNode, node, kit);
  if (block.rows && node.type.name === "table") return rewriteTable(block.rows, raw, oldNode, node, kit);
  return null;
}

/** Task items in document order, with their `checked`. */
function taskStates(node: PMNode): boolean[] {
  const states: boolean[] = [];
  node.descendants((child) => {
    if (child.type.name === "taskItem") states.push(Boolean(child.attrs.checked));
    return true;
  });
  return states;
}

/** The two nodes with every task item's `checked` set the same, to compare the rest. */
function withoutChecks(node: PMNode): PMNode {
  if (node.type.name === "taskItem" && node.attrs.checked) {
    node = node.type.create({ ...node.attrs, checked: false }, node.content, node.marks);
  }
  if (node.childCount === 0) return node;
  const children: PMNode[] = [];
  let changed = false;
  node.forEach((child) => {
    const copy = withoutChecks(child);
    if (copy !== child) changed = true;
    children.push(copy);
  });
  return changed ? node.copy(Fragment.from(children)) : node;
}

const TASK_MARKER = /^([ \t]*(?:>[ \t]?)*[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+\[)([ xX])(\])/;

/** Only checkboxes changed: flip their `[ ]` / `[x]` in the original text. */
function flipCheckboxes(raw: string, oldNode: PMNode, node: PMNode): string | null {
  const before = taskStates(oldNode);
  const after = taskStates(node);
  if (before.length === 0 || before.length !== after.length) return null;
  if (before.every((state, index) => state === after[index])) return null;
  if (!withoutChecks(oldNode).eq(withoutChecks(node))) return null;
  const lines = raw.split("\n");
  const markers: number[] = [];
  let inFence: string | null = null;
  lines.forEach((line, index) => {
    const fence = /^[ \t]*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (!inFence) inFence = fence;
      else if (fence.startsWith(inFence)) inFence = null;
      return;
    }
    if (!inFence && TASK_MARKER.test(line)) markers.push(index);
  });
  if (markers.length !== before.length) return null;
  markers.forEach((lineIndex, k) => {
    if (before[k] === after[k]) return;
    lines[lineIndex] = lines[lineIndex]!.replace(TASK_MARKER, (_, open: string, _mark: string, close: string) => `${open}${after[k] ? "x" : " "}${close}`);
  });
  return lines.join("\n");
}

/** A list with untouched items kept as written. */
function rewriteList(items: SourceItems, oldNode: PMNode, node: PMNode, kit: MarkdownKit): string | null {
  const oldItems: PMNode[] = [];
  const newItems: PMNode[] = [];
  oldNode.forEach((child) => oldItems.push(child));
  node.forEach((child) => newItems.push(child));
  if (oldItems.length !== items.spans.length) return null;
  const oldToNew = matchNodes(oldItems, newItems);
  const newToOld = new Int32Array(newItems.length).fill(-1);
  oldToNew.forEach((j, i) => {
    if (j >= 0) newToOld[j] = i;
  });
  const tight = items.gaps.every((gap) => !/\n[ \t]*\n/.test(gap));
  const ordered = /^\d/.test(items.marker);
  const start = ordered ? Number.parseInt(items.marker, 10) : 1;
  let out = "";
  newItems.forEach((item, j) => {
    const i = newToOld[j]!;
    if (j > 0) {
      const previous = newToOld[j - 1]!;
      out += previous >= 0 && i === previous + 1 ? items.gaps[previous]! : tight ? "\n" : "\n\n";
    }
    if (i >= 0) {
      out += items.spans[i]!.raw.replace(/\r\n?/g, "\n");
      return;
    }
    out += renderItem(item, node, ordered ? `${start + j}${items.marker.slice(-1)}` : items.marker, kit);
  });
  return out;
}

/** One list item, with the list's own marker. */
function renderItem(item: PMNode, list: PMNode, marker: string, kit: MarkdownKit): string {
  const wrapper = list.type.create(list.type.name === "orderedList" ? { ...list.attrs, start: 1 } : list.attrs, [item]);
  const text = renderNode(wrapper, kit);
  return text.replace(/^(?:[-+*]|\d{1,9}[.)])/, marker);
}

/** A table with untouched rows kept as written, while its columns stay the same. */
function rewriteTable(rows: SourceSpan[], raw: string, oldNode: PMNode, node: PMNode, kit: MarkdownKit): string | null {
  const oldRows: PMNode[] = [];
  const newRows: PMNode[] = [];
  oldNode.forEach((row) => oldRows.push(row));
  node.forEach((row) => newRows.push(row));
  const columns = (table: PMNode[]) => table.map((row) => row.childCount);
  const width = oldRows[0]?.childCount ?? 0;
  if (!width || [...columns(oldRows), ...columns(newRows)].some((count) => count !== width)) return null;
  if (!oldRows[0]!.eq(newRows[0]!)) return null;
  const alignOf = (row: PMNode) => {
    const out: unknown[] = [];
    row.forEach((cell) => out.push(cell.attrs.align ?? null));
    return JSON.stringify(out);
  };
  if (newRows.some((row) => alignOf(row) !== alignOf(newRows[0]!))) return null;
  const oldToNew = matchNodes(oldRows, newRows);
  const newToOld = new Int32Array(newRows.length).fill(-1);
  oldToNew.forEach((j, i) => {
    if (j >= 0) newToOld[j] = i;
  });
  const delimiter = raw.split("\n")[1] ?? "";
  const lines = newRows.map((row, j) => {
    const i = newToOld[j]!;
    if (i >= 0) return rows[i]!.raw.replace(/\r\n?/g, "\n");
    const pair = node.type.create(node.attrs, [newRows[0]!, row]);
    return tidyRow(renderNode(pair, kit).split("\n")[2] ?? "");
  });
  return [lines[0], delimiter, ...lines.slice(1)].join("\n");
}

/** A table row without the column padding the serializer adds: `| a | b |`. */
function tidyRow(line: string): string {
  const cells = line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
  return `| ${cells.join(" | ")} |`;
}

/**
 * Plain text as Markdown: escape only what would read as syntax, so an edited sentence keeps
 * its `&`, `>` and snake_case words as they were typed. Replaces @tiptap/markdown's encoder,
 * which turns every `&` into `&amp;`.
 */
export function escapeMarkdownText(text: string, atLineStart: boolean): string {
  let out = "";
  const word = /[\p{L}\p{N}]/u;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const prev = text[i - 1] ?? "";
    const next = text[i + 1] ?? "";
    switch (ch) {
      case "\\":
      case "`":
      case "[":
      case "]":
      case "~":
        out += `\\${ch}`;
        break;
      case "*":
        out += /\s/.test(prev || " ") && /\s/.test(next || " ") ? "*" : "\\*";
        break;
      case "_":
        out += word.test(prev) && word.test(next) ? "_" : "\\_";
        break;
      case "&":
        out += /^&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i.test(text.slice(i)) ? "&amp;" : "&";
        break;
      case "<":
        out += /^<[A-Za-z/!?]/.test(text.slice(i)) ? "&lt;" : "<";
        break;
      default:
        out += ch;
    }
  }
  return out
    .split("\n")
    .map((line, index) => (index === 0 && !atLineStart ? line : escapeLineStart(line)))
    .join("\n");
}

function escapeLineStart(line: string): string {
  const match = /^([ \t]*)(.*)$/.exec(line)!;
  const [, indent, rest] = match as unknown as [string, string, string];
  if (/^#{1,6}(?:[ \t]|$)/.test(rest)) return `${indent}\\${rest}`;
  if (/^>/.test(rest)) return `${indent}\\${rest}`;
  if (/^[-+](?:[ \t]|$)/.test(rest)) return `${indent}\\${rest}`;
  if (/^(?:-{3,}|={3,})[ \t]*$/.test(rest)) return `${indent}\\${rest}`;
  const ordered = /^(\d{1,9})([.)])(?=[ \t]|$)/.exec(rest);
  if (ordered) return `${indent}${ordered[1]}\\${rest.slice(ordered[1]!.length)}`;
  return line;
}

/** Swaps in `escapeMarkdownText` for @tiptap/markdown's text encoder (once per manager). */
export function tuneMarkdownManager(manager: MarkdownManager): void {
  const target = manager as unknown as {
    encodeTextForMarkdown?: (text: string, node: JSONContent, parent?: JSONContent) => string;
    codeTypes?: Set<string>;
    otterfloTuned?: boolean;
  };
  if (target.otterfloTuned || typeof target.encodeTextForMarkdown !== "function") return;
  const codeTypes = target.codeTypes ?? new Set(["code", "codeBlock"]);
  target.encodeTextForMarkdown = (text, node, parent) => {
    const inCode =
      (parent?.type !== undefined && codeTypes.has(parent.type)) ||
      (node.marks ?? []).some((mark) => codeTypes.has(typeof mark === "string" ? mark : mark.type));
    if (inCode) return text;
    const siblings = parent?.content ?? [];
    const index = siblings.indexOf(node);
    const atLineStart = index <= 0 || siblings[index - 1]?.type === "hardBreak";
    return escapeMarkdownText(text, atLineStart);
  };
  target.otterfloTuned = true;
}

/**
 * One page's link between the file's text and the editor (W64): what to load, what to report
 * after an edit, and which outside values are the page's own echo.
 */
export class PageSync {
  #kit: MarkdownKit;
  #baseline: PageBaseline | null = null;
  #reported: string;
  source: PageSource;

  constructor(kit: MarkdownKit, text: string) {
    this.#kit = kit;
    this.#reported = text;
    this.source = parsePage(text, kit);
  }

  /** The document to load into the editor. */
  get content(): JSONContent {
    return pageContent(this.source);
  }

  /** The text the page last reported (or loaded). */
  get reported(): string {
    return this.#reported;
  }

  /**
   * Call once the editor holds `content`: its nodes become the baseline. False when the editor
   * changed the block structure while loading; the page should then stay read-only.
   */
  settle(doc: PMNode): boolean {
    this.#baseline = createBaseline(this.source, doc);
    return this.#baseline !== null;
  }

  /** The file's text after an edit, or null when nothing changed since the last report. */
  change(doc: PMNode): string | null {
    if (!this.#baseline) return null;
    const text = serializePage(this.#baseline, doc, this.#kit);
    if (text === this.#reported) return null;
    this.#reported = text;
    return text;
  }

  /** True for a value that is the page's own last report coming back. */
  isEcho(value: string): boolean {
    return value === this.#reported;
  }

  /** Starts over from text that changed outside (an agent's save, "Show theirs", an undo). */
  reload(text: string): void {
    this.#reported = text;
    this.#baseline = null;
    this.source = parsePage(text, this.#kit);
  }
}
