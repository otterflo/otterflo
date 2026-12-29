import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import { updateYFragment, yXmlFragmentToProseMirrorRootNode } from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { matchBlocks } from "./page-merge";

/*
 * Puts a new page into a live document block by block (contracts/live.md, "Outside writes": the
 * merge goes in as one change), touching only the blocks that changed, so people typing elsewhere
 * keep their carets and their keystrokes land where they typed:
 *
 * - blocks that are the same in the document and the new page keep their Yjs items untouched;
 * - between them, each changed block is edited in place in the block it most resembles (same
 *   kind, the most text in common at its start and end), so a caret in a reworded line stays in
 *   that line; blocks with no counterpart are added or removed;
 * - empty paragraphs stay: Markdown can't hold them, so the new page never has them, and a person
 *   who just pressed Enter is waiting on one. Alone, it is what an empty page looks like: the new
 *   page's text goes into it, not under it.
 *
 * Lining whole pages up by position instead (`updateYFragment` over the page) rewrote one line
 * into the next whenever a block was added or removed beside a changed one, and deleted empty
 * lines: carets moved to other lines and keystrokes in flight landed in the wrong text.
 */

const emptyLine = (node: PMNode): boolean => node.type.name === "paragraph" && node.childCount === 0;

const keyOf = (node: PMNode): string => JSON.stringify(node.toJSON());

/** How alike two blocks are, to edit one into the other: -1 when they are different kinds. */
function likeness(a: PMNode, b: PMNode): number {
  if (a.type !== b.type) return -1;
  const x = a.textContent;
  const y = b.textContent;
  const most = Math.min(x.length, y.length);
  let head = 0;
  while (head < most && x[head] === y[head]) head++;
  let tail = 0;
  while (tail < most - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
  return head + tail;
}

/** Pairs a run of the document's blocks with a run of the new page's, in order, the most alike first. */
function pairRun(current: readonly PMNode[], target: readonly PMNode[]): Array<[number, number]> {
  const n = current.length;
  const m = target.length;
  if (n === 0 || m === 0) return [];
  // Long runs (a page rewritten wholesale): by position, same kinds only.
  if (n * m > 40_000) {
    const pairs: Array<[number, number]> = [];
    for (let k = 0; k < Math.min(n, m); k++) if (current[k]!.type === target[k]!.type) pairs.push([k, k]);
    return pairs;
  }
  // The heaviest order-keeping pairing; a pair of the same kind weighs 1 more than its likeness.
  const width = m + 1;
  const best = new Float64Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const like = likeness(current[i]!, target[j]!);
      const take = like < 0 ? -Infinity : 1 + like + best[(i + 1) * width + j + 1]!;
      best[i * width + j] = Math.max(take, best[(i + 1) * width + j]!, best[i * width + j + 1]!);
    }
  }
  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const like = likeness(current[i]!, target[j]!);
    if (like >= 0 && best[i * width + j] === 1 + like + best[(i + 1) * width + j + 1]!) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (best[i * width + j] === best[(i + 1) * width + j]) i++;
    else j++;
  }
  return pairs;
}

type Step = { kind: "keep"; index: number } | { kind: "edit"; index: number; node: PMNode } | { kind: "add"; node: PMNode };

/**
 * Makes `fragment` hold `target`, block by block (see the top of this file). Call it inside a
 * transaction. Returns false when the document has blocks the schema can't read, and changes
 * nothing then.
 */
export function applyBlocks(doc: Y.Doc, fragment: Y.XmlFragment, target: PMNode, schema: Schema): boolean {
  const items = fragment.toArray();
  const current = yXmlFragmentToProseMirrorRootNode(fragment, schema);
  if (current.childCount !== items.length || items.some((item) => !(item instanceof Y.XmlElement))) return false;
  const blocks: PMNode[] = [];
  current.forEach((node) => blocks.push(node));
  const wanted: PMNode[] = [];
  target.forEach((node) => wanted.push(node));

  // Empty lines take no part in lining up: they stay where they are.
  const stands = (index: number) => blocks.length > 1 && emptyLine(blocks[index]!);
  const counted = blocks.map((_, index) => index).filter((index) => !stands(index));
  const matched = matchBlocks(
    counted.map((index) => keyOf(blocks[index]!)),
    wanted.map(keyOf),
  ).map(([a, b]) => [counted[a]!, b] as [number, number]);

  const steps: Step[] = [];
  const run = (fromBlock: number, toBlock: number, fromWanted: number, toWanted: number) => {
    const between: number[] = [];
    for (let index = fromBlock; index < toBlock; index++) between.push(index);
    const changed = between.filter((index) => !stands(index));
    const added = wanted.slice(fromWanted, toWanted);
    const pairs = pairRun(
      changed.map((index) => blocks[index]!),
      added,
    ).map(([a, b]) => [changed[a]!, fromWanted + b] as [number, number]);
    let at = 0;
    let next = fromWanted;
    for (const index of between) {
      const pair = pairs[at];
      if (pair && pair[0] === index) {
        for (; next < pair[1]; next++) steps.push({ kind: "add", node: wanted[next]! });
        steps.push({ kind: "edit", index, node: wanted[pair[1]]! });
        next = pair[1] + 1;
        at++;
      } else if (stands(index)) steps.push({ kind: "keep", index });
      // A changed block with no counterpart goes.
    }
    for (; next < toWanted; next++) steps.push({ kind: "add", node: wanted[next]! });
  };
  let block = 0;
  let want = 0;
  for (const [index, wantedIndex] of matched) {
    run(block, index, want, wantedIndex);
    steps.push({ kind: "keep", index });
    block = index + 1;
    want = wantedIndex + 1;
  }
  run(block, blocks.length, want, wanted.length);

  // Remove what goes (from the end, so indexes hold), then edit and add in order.
  const stays = new Set(steps.flatMap((step) => (step.kind === "add" ? [] : [step.index])));
  for (let index = items.length - 1; index >= 0; index--) if (!stays.has(index)) fragment.delete(index, 1);
  const meta = { mapping: new Map(), isOMark: new Map() };
  let position = 0;
  for (const step of steps) {
    if (step.kind === "keep") {
      position++;
    } else if (step.kind === "edit") {
      if (!blocks[step.index]!.eq(step.node)) updateYFragment(doc, items[step.index] as Y.XmlElement, step.node, meta);
      position++;
    } else {
      const element = new Y.XmlElement(step.node.type.name);
      fragment.insert(position, [element]);
      updateYFragment(doc, element, step.node, meta);
      position++;
    }
  }
  return true;
}
