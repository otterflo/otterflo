import type { JSONContent } from "@tiptap/core";
import { lineDiff } from "@/features/changes/line-diff";
import type { Sheet } from "@/features/changes/sheet-match";
import { editsOf, type Edit } from "@/features/changes/merge-units";
import { sheetDiff } from "@/features/changes/picture-sheet";
import { editsBetween, wordsOf, type Word } from "@/features/changes/word-diff";
import { listText } from "@/features/chats/change-lines";
import { parsePage, type MarkdownKit } from "../page/markdown-model";

/*
 * One change to a page, as the page: what went and what came stands where it was, words in their
 * line, and what nobody touched is folded away under the names of its sections. The two texts are
 * read block by block, as the editor does, so a change looks like the page it was made to.
 *
 * It gives back a document for the page's own schema with a little more in it (./page-change-view.tsx
 * draws that): `change` on a block, the marks `went` and `came` on words, `lines` on a block of code,
 * `number` on an item of a numbered list, and `fold` for a part that is folded.
 */

export type Did = "removed" | "added";

export interface PageChange {
  doc: JSONContent;
  /** What is behind each fold, by the `index` in its node. */
  folded: JSONContent[][];
}

/** A block with both sides in it. */
interface Woven {
  node: JSONContent;
  changed: boolean;
  /** A list's items or a table's rows, so that a long one can be folded too. */
  parts?: Woven[];
}

/** The page as it was, without anything marked in it: a page that is new, or whose version before can't be read. */
export const wholePage = (text: string, kit: MarkdownKit): PageChange => ({ doc: documentOf(blocksOf(text, kit)), folded: [] });

/** What a change did to a page. Null when a reader wouldn't see any of it: only how it is written changed. */
export function pageChange(before: string, after: string, kit: MarkdownKit): PageChange | null {
  const blocks = weave(blocksOf(before, kit), blocksOf(after, kit), { left: MOST_LOOKS });
  return blocks.some(({ changed }) => changed) ? folding(blocks) : null;
}

const documentOf = (content: JSONContent[]): JSONContent => ({ type: "doc", content: content.length > 0 ? content : [{ type: "paragraph" }] });

// What is compared --------------------------------------------------------------------------------

/** How a page's Markdown is written, which nobody sees on the page: a code block's fence, the marks around bold words. */
const UNSEEN = new Set(["fence", "delimiter"]);
const isUnseen = ([name, value]: [string, unknown]) => UNSEEN.has(name) || value === null || value === undefined;
const keyOf = (node: unknown): string =>
  JSON.stringify(node, (name, value: unknown) => (isUnseen([name, value]) || (name === "attrs" && Object.entries(value as object).every(isUnseen)) ? undefined : value));

const isComment = ({ type, attrs }: JSONContent) => (type === "rawBlock" || type === "rawInline") && String(attrs?.raw ?? "").startsWith("<!--");

/** Without the comments in it, which a page doesn't show. */
function withoutComments(node: JSONContent): JSONContent[] {
  if (isComment(node)) return [];
  return [node.content ? { ...node, content: node.content.flatMap(withoutComments) } : node];
}

const blocksOf = (text: string, kit: MarkdownKit): JSONContent[] =>
  parsePage(text, kit).blocks.flatMap(({ nodes }) =>
    nodes.flatMap((node) => {
      const seen = withoutComments(node);
      // A line that was only a comment would leave a gap.
      return seen[0]?.type === "paragraph" && seen[0].content?.length === 0 && node.content?.length ? [] : seen;
    }),
  );

// Block by block ----------------------------------------------------------------------------------

/** So far down a block is looked for among the new ones, and so often in one page. After that what changed is shown as replaced. */
const REACH = 20;
const MOST_LOOKS = 2_000;

interface Looks {
  left: number;
}

/** Both sides' blocks in one list. At one place, what went comes before what came. */
function weave(was: readonly JSONContent[], is: readonly JSONContent[], looks: Looks): Woven[] {
  const out: Woven[] = [];
  let at = 0;
  const keepTo = (end: number) => {
    for (; at < end; at++) out.push({ node: is[at]!, changed: false });
  };
  for (const { from, to, start, end } of editsOf(was.map(keyOf), is.map(keyOf))) {
    keepTo(start);
    out.push(...paired(was.slice(from, to), is.slice(start, end), looks));
    at = end;
  }
  keepTo(is.length);
  return out;
}

/** Nothing to see in it: a bullet nobody wrote at yet, a cell that is empty. */
const isEmpty = (node: JSONContent): boolean => (node.type === "text" ? !node.text?.trim() : BOXES.has(node.type ?? "") && (node.content ?? []).every(isEmpty));

const did = (node: JSONContent, change: Did): Woven => ({ node: { ...node, attrs: { ...node.attrs, change } }, changed: true });

/** Each old block with the new one it became, in order. */
function paired(was: readonly JSONContent[], is: readonly JSONContent[], looks: Looks): Woven[] {
  const out: Woven[] = [];
  let next = 0;
  const addTo = (end: number) => {
    for (; next < end; next++) if (!isEmpty(is[next]!)) out.push(did(is[next]!, "added"));
  };
  for (const old of was) {
    let both: Woven | null = null;
    let at = next;
    for (; at < Math.min(is.length, next + REACH) && looks.left > 0; at++) {
      looks.left -= 1;
      both = together(old, is[at]!, looks);
      if (both) break;
    }
    if (!both) {
      if (!isEmpty(old)) out.push(did(old, "removed"));
      continue;
    }
    addTo(at);
    out.push(both);
    next++;
  }
  addTo(is.length);
  return out;
}

const INSIDE = new Set(["bulletList", "orderedList", "taskList", "listItem", "taskItem", "blockquote", "callout"]);
const BOXES = new Set([...INSIDE, "paragraph", "heading"]);

/** Everything about a block but its text: a heading's level, a to-do's tick, a callout's kind. Where a numbered list starts is no other list. */
const kindOf = ({ type, attrs }: JSONContent) => keyOf({ type, ...attrs, start: undefined });

/** One block that shows what it was and what it is. Null when they have too little in common for that. */
function together(was: JSONContent, is: JSONContent, looks: Looks): Woven | null {
  if (kindOf(was) !== kindOf(is)) return null;
  if (is.type === "paragraph" || is.type === "heading") return words(was, is);
  if (is.type === "codeBlock") return lines(was, is);
  if (is.type === "table") return table(was, is, looks);
  return is.type && INSIDE.has(is.type) ? inside(was, is, looks) : null;
}

function inside(was: JSONContent, is: JSONContent, looks: Looks): Woven | null {
  const parts = weave(was.content ?? [], is.content ?? [], looks);
  if (parts.every(({ node }) => node.attrs?.change)) return null;
  const changed = parts.some((part) => part.changed);
  if (changed && is.type === "orderedList") number(parts, was, is);
  return { node: { ...is, content: parts.map(({ node }) => node) }, changed, parts };
}

/** Each item of a numbered list keeps its number: one that went the number it had. */
function number(items: Woven[], was: JSONContent, is: JSONContent): void {
  let old = Number(was.attrs?.start ?? 1);
  let now = Number(is.attrs?.start ?? 1);
  for (const item of items) {
    const { change } = item.node.attrs ?? {};
    item.node = { ...item.node, attrs: { ...item.node.attrs, number: change === "removed" ? old : now } };
    if (change !== "added") old++;
    if (change !== "removed") now++;
  }
}

// Words -------------------------------------------------------------------------------------------

/** Stands for what is no word in a line: an image, a formula. */
const THING = "\ufffc";

/** A line's text, the pieces it is set in, and its words. */
interface Line {
  text: string;
  pieces: { start: number; end: number; node: JSONContent }[];
  words: Word[];
}

function lineOf({ content = [] }: JSONContent): Line {
  let text = "";
  const pieces = content.map((node) => {
    const start = text.length;
    text += node.type === "text" ? (node.text ?? "") : node.type === "hardBreak" ? "\n" : THING;
    return { start, end: text.length, node };
  });
  let first = 0;
  const words = wordsOf(text).map((word) => {
    while (pieces[first] && pieces[first]!.end <= word.start) first++;
    let key = word.text;
    // A word that became bold, or that links somewhere else, is another word.
    for (let index = first; pieces[index] && pieces[index]!.start < word.end; index++) {
      const { type, marks, attrs } = pieces[index]!.node;
      if (type !== "text" || marks?.length) key += `\u0000${keyOf({ type, marks, attrs })}`;
    }
    return { ...word, key };
  });
  return { text, pieces, words };
}

/** With less than this of the longer line still there, words in a line would be harder to read than the two lines. */
const STILL_THERE = 1 / 3;

const letters = (words: readonly Word[]) => words.reduce((sum, { text }) => sum + text.length, 0);

/** Nearly nothing of the line stayed. One that only got longer, or shorter, stays one line. */
function isAnother(was: Line, is: Line, edits: readonly Edit[]): boolean {
  const [first] = edits;
  if (first && first.from === 0 && first.to === was.words.length && first.start === 0 && first.end === is.words.length) return true;
  if (edits.every(({ from, to }) => from === to) || edits.every(({ start, end }) => start === end)) return false;
  const gone = edits.reduce((sum, { from, to }) => sum + letters(was.words.slice(from, to)), 0);
  return letters(was.words) - gone < STILL_THERE * Math.max(letters(was.words), letters(is.words));
}

function words(before: JSONContent, after: JSONContent): Woven | null {
  const [was, is] = [lineOf(before), lineOf(after)];
  const edits = editsBetween(was.words, is.words);
  // Only the spaces between the words.
  if (edits.length === 0) return { node: after, changed: false };
  if (isAnother(was, is, edits)) return null;
  return { node: { ...after, content: inLine(was, is, edits) }, changed: true };
}

const MARK = { removed: "went", added: "came" } as const;

/** The line with the old words and the new ones in it. The spaces around them are nobody's change. */
function inLine(was: Line, is: Line, edits: readonly Edit[]): JSONContent[] {
  const out: JSONContent[] = [];
  const add = ({ pieces }: Line, from: number, to: number, change?: Did) => {
    for (const { start, end, node } of pieces) {
      const [at, until] = [Math.max(start, from), Math.min(end, to)];
      if (at >= until) continue;
      const marks = change ? [...(node.marks ?? []), { type: MARK[change] }] : node.marks;
      out.push({ ...node, ...(node.type === "text" ? { text: node.text!.slice(at - start, until - start) } : {}), ...(marks ? { marks } : {}) });
    }
  };
  /** The space in front of a word. */
  const before = ({ text, words }: Line, index: number) => ({ from: words[index - 1]?.end ?? 0, to: words[index]?.start ?? text.length });
  const isSpace = ({ from, to }: { from: number; to: number }) => from < to;

  let at = 0;
  for (const { from, to, start, end } of edits) {
    if (start > at) add(is, is.words[at]!.start, is.words[start - 1]!.end);
    const [old, now] = [before(was, from), before(is, start)];
    const [goes, comes] = [from < to, start < end];
    if (goes && comes && !isSpace(old) && isSpace(now)) {
      add(was, was.words[from]!.start, was.words[to - 1]!.end, "removed");
      add(is, now.from, now.to);
    } else {
      if (comes && isSpace(now)) add(is, now.from, now.to);
      else if (goes && isSpace(old)) add(was, old.from, old.to);
      if (goes) add(was, was.words[from]!.start, was.words[to - 1]!.end, "removed");
    }
    if (comes) add(is, is.words[start]!.start, is.words[end - 1]!.end, "added");
    if (end < is.words.length) {
      const next = comes ? before(is, end) : before(was, to);
      add(comes ? is : was, next.from, next.to);
    }
    at = end;
  }
  if (at < is.words.length) add(is, is.words[at]!.start, is.words[is.words.length - 1]!.end);
  return out;
}

// Code --------------------------------------------------------------------------------------------

const textOf = ({ content = [] }: JSONContent) => content.map(({ text = "" }) => text).join("");

/** `lines` has a sign for each line of the code: "-" for one that went, "+" for one that came. */
function lines(was: JSONContent, is: JSONContent): Woven | null {
  const both = lineDiff(textOf(was), textOf(is));
  if (both.every(({ mark }) => mark)) return null;
  const text = both.map((line) => line.text).join("\n");
  const signs = both.map(({ mark }) => (mark === "removed" ? "-" : mark === "added" ? "+" : " ")).join("");
  return { node: { ...is, attrs: { ...is.attrs, lines: signs }, content: text ? [{ type: "text", text }] : [] }, changed: true };
}

// Tables ------------------------------------------------------------------------------------------

/** Everything in a node as text, for telling which row and which column is which. */
const saidIn = (node: JSONContent): string => (node.type === "text" ? (node.text ?? "") : (node.content ?? []).map(saidIn).join(" ")).trim();

const sheetOf = ({ content = [] }: JSONContent): Sheet => ({
  mark: "",
  rows: content.map((row) => ({ cells: (row.content ?? []).map(saidIn), quoted: [], raw: "", ending: "" })),
  width: content.reduce((most, row) => Math.max(most, row.content?.length ?? 0), 0),
});

/** Every row and every column there was or is, so that one that went still stands where it was. */
function table(was: JSONContent, is: JSONContent, looks: Looks): Woven | null {
  const diff = sheetDiff(sheetOf(was), sheetOf(is));
  if (!diff) return null;
  const [old, now] = [was.content ?? [], is.content ?? []];
  const cellOf = (row: JSONContent | undefined, column: number | undefined) => (column === undefined ? undefined : row?.content?.[column]);

  const both = (row: JSONContent, oldRow: JSONContent): Woven => {
    let changed = false;
    const content = diff.columns.map((column): JSONContent => {
      const [before, after] = [cellOf(oldRow, column.before), cellOf(row, column.now)];
      if (column.now === undefined || column.before === undefined) {
        changed = true;
        return did(after ?? before ?? emptyLike(row), column.now === undefined ? "removed" : "added").node;
      }
      if (!after || !before || keyOf(before) === keyOf(after)) return after ?? emptyLike(row);
      const inside = weave(before.content ?? [], after.content ?? [], looks);
      changed ||= inside.some((part) => part.changed);
      return inside.length > 0 ? { ...after, content: inside.map(({ node }) => node) } : after;
    });
    return { node: { ...row, content }, changed };
  };
  /** A row only one side has, under the columns of both. */
  const alone = (row: JSONContent, side: "now" | "before"): Woven =>
    did({ ...row, content: diff.columns.map((column) => cellOf(row, column[side]) ?? emptyLike(row)) }, side === "now" ? "added" : "removed");

  const gone = diff.rows.filter((row) => row.now === undefined);
  const parts: Woven[] = [];
  const goneBefore = (place: number) => {
    while (gone[0] && gone[0].at < place) parts.push(alone(old[gone.shift()!.before!]!, "before"));
  };
  now.forEach((row, index) => {
    goneBefore(index);
    const from = diff.from[index]!;
    parts.push(from < 0 ? alone(row, "now") : both(row, old[from]!));
  });
  goneBefore(Infinity);
  if (parts.every(({ node }) => node.attrs?.change)) return null;
  return { node: { ...is, content: parts.map(({ node }) => node) }, changed: parts.some((part) => part.changed), parts };
}

const emptyLike = (row: JSONContent): JSONContent => ({ type: row.content?.[0]?.type ?? "tableCell", content: [{ type: "paragraph" }] });

// What nobody changed -----------------------------------------------------------------------------

/** So few letters and so few blocks are shown: a line that says what is folded wouldn't be shorter. */
const SHORT = 200;
const FEW_BLOCKS = 2;
/** Items and rows in a row that nobody changed, from which on they are folded. */
const FEW_PARTS = 4;
/** A page with more than this in it shows the rest when it is asked for. */
const MOST_BLOCKS = 400;

const NOT_IN_IT = "not in this change";
const isPlain = ({ type }: JSONContent) => type === "paragraph" || type === "heading" || type === "horizontalRule" || (type !== undefined && INSIDE.has(type));
const isTitle = (node: JSONContent | undefined) => node?.type === "heading" && node.attrs?.level === 1;

/** The headings each block stands under, the nearest last. */
function outline(blocks: readonly Woven[]): number[][] {
  const open: number[] = [];
  const levelOf = (index: number) => Number(blocks[index]!.node.attrs?.level);
  return blocks.map(({ node }, index) => {
    const isHeading = node.type === "heading";
    if (isHeading) while (open.length > 0 && levelOf(open[open.length - 1]!) >= levelOf(index)) open.pop();
    const over = [...open];
    if (isHeading) open.push(index);
    return over;
  });
}

function folding(blocks: readonly Woven[]): PageChange {
  const folded: JSONContent[][] = [];
  const fold = (nodes: JSONContent[], label: string, rest = false): JSONContent => ({ type: "fold", attrs: { index: folded.push(nodes) - 1, label, rest } });

  // The page's own title is in its header already, unless it is the only thing over the change.
  const isOnlyTitle = isTitle(blocks[0]?.node) && !blocks.slice(1).some(({ node }) => isTitle(node));
  const under = outline(blocks);
  const shown = new Set<number>();
  blocks.forEach(({ changed }, index) => {
    if (changed) for (const heading of under[index]!) if (heading > 0 || !isOnlyTitle) shown.add(heading);
  });

  const content: JSONContent[] = [];
  for (let at = 0; at < blocks.length; ) {
    const block = blocks[at]!;
    if (block.changed || shown.has(at)) {
      content.push(...(block.changed ? shortened(block, fold) : [block.node]));
      at++;
      continue;
    }
    let end = at + 1;
    while (end < blocks.length && !blocks[end]!.changed && !shown.has(end)) end++;
    const run = blocks.slice(at, end).map(({ node }) => node);
    if (run.length <= FEW_BLOCKS && run.every(isPlain) && run.map(saidIn).join("").length <= SHORT) content.push(...run);
    else content.push(fold(run, `${nameOf(isOnlyTitle && at === 0 ? run.slice(1) : run, at === 0 ? "start" : end === blocks.length ? "end" : "middle")}, ${NOT_IN_IT}`));
    at = end;
  }
  if (content.length > MOST_BLOCKS) content.push(fold(content.splice(MOST_BLOCKS), "The rest of this change", true));
  return { doc: documentOf(content), folded };
}

const NAMELESS = { start: "The start of the page", middle: "More of this section", end: "The rest of the page" } as const;

/** What a part of a page is called: by its sections, the ones that aren't inside another of them. */
function nameOf(run: readonly JSONContent[], place: keyof typeof NAMELESS): string {
  const names: string[] = [];
  let over = Infinity;
  for (const node of run) {
    const level = Number(node.attrs?.level);
    const name = node.type === "heading" ? saidIn(node).replace(/\s+/g, " ") : "";
    if (!name || level > over) continue;
    names.push(name.length > 60 ? `${name.slice(0, 57).trimEnd()}…` : name);
    over = level;
  }
  if (names.length === 0) return NAMELESS[place];
  return names.length <= 3 ? listText(names) : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

/** A long list or table with only what changed in it, and one neighbor on each side to know where that is. */
function shortened({ node, parts }: Woven, fold: (nodes: JSONContent[], label: string) => JSONContent): JSONContent[] {
  const isTable = node.type === "table";
  if (!parts || node.attrs?.change || !(isTable || node.type?.endsWith("List"))) return [node];
  const isNear = (index: number) => [index - 1, index, index + 1].some((near) => parts[near]?.changed);
  const some = (content: JSONContent[]): JSONContent => ({ ...node, content });
  const nodes = parts.map((part) => part.node);

  if (isTable) {
    // The header stays over the rows, on both sides of the fold.
    const isRest = (index: number) => index > 0 && !isNear(index);
    const rest = nodes.filter((_, index) => isRest(index));
    if (rest.length < FEW_PARTS) return [node];
    return [some(nodes.filter((_, index) => !isRest(index))), fold([some([nodes[0]!, ...rest])], `${rest.length} rows, ${NOT_IN_IT}`)];
  }

  const out: JSONContent[] = [];
  let open: JSONContent[] = [];
  const close = () => {
    if (open.length > 0) out.push(some(open));
    open = [];
  };
  for (let at = 0; at < parts.length; ) {
    let end = at;
    while (end < parts.length && !isNear(end)) end++;
    if (end - at < FEW_PARTS) open.push(...nodes.slice(at, end));
    else {
      close();
      out.push(fold([some(nodes.slice(at, end))], `${end - at} items, ${NOT_IN_IT}`));
    }
    if (end < parts.length) open.push(nodes[end]!);
    at = end + 1;
  }
  close();
  return out;
}
