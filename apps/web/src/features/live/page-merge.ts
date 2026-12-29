import { parsePage, type MarkdownKit, type PageSource, type SourceBlock } from "@/features/files/editor/page/markdown-model";
import { wordsOf } from "@/features/changes/word-diff";
import { matchBlocks } from "./match-blocks";
import { isWriting, mergeWords } from "./merge-words";

export { matchBlocks };

/*
 * The writer's three-way merge of an outside version into a live page (contracts/live.md,
 * "Outside writes"), by the markdown model's top-level blocks:
 *
 * - blocks only they changed take theirs;
 * - blocks only the room changed keep ours;
 * - blocks both changed get what each side wrote, word by word (./merge-words.ts); where both changed
 *   the same words, theirs;
 * - a block they deleted while somebody was writing in it stays;
 * - blocks either side added stay, ours first where both added at the same place.
 *
 * `base` is the room's version, `theirs` the outside version and `ours` the live page as it would
 * be saved. Every block keeps its exact text, and blocks keep the gaps their side wrote between
 * them, so a merge never reformats anything.
 */

interface Side {
  source: PageSource;
  raws: string[];
}

/** For each base block: kept as it was, or what replaced it (nothing when deleted). */
interface Alignment {
  rep: Array<{ kept: boolean; to: number[] }>;
  /** Side blocks added before base block `g` (`g` = the number of base blocks: at the end). */
  ins: number[][];
}

interface Piece {
  text: string;
  /** Where the piece sits in each side that has it. */
  at: { base?: number; theirs?: number; ours?: number };
}

const sideOf = (text: string, kit: MarkdownKit): Side => {
  const source = parsePage(text, kit);
  return { source, raws: source.blocks.map((block) => block.raw) };
};

/** Longer runs of changed blocks (a page rewritten wholesale) pair up in order only. */
const MOST_PAIRS = 2_500;

/**
 * Pairs changed blocks with what became of them, in order: the ones with the most words in common, so
 * that a paragraph put above a reworded one isn't taken for it, and as many pairs as there can be.
 */
function pairRun(before: readonly string[], after: readonly string[]): Array<[number, number]> {
  const [n, m] = [before.length, after.length];
  if ((n === 1 && m === 1) || n * m > MOST_PAIRS) return Array.from({ length: Math.min(n, m) }, (_, index) => [index, index]);
  const [a, b] = [before, after].map((texts) => texts.map((text) => new Set(wordsOf(text).map((word) => word.text))));
  const weight = (i: number, j: number) => {
    let shared = 0;
    for (const word of a![i]!) if (b![j]!.has(word)) shared++;
    return 1 + (10 * shared) / Math.max(1, a![i]!.size, b![j]!.size);
  };
  const width = m + 1;
  const best = new Float64Array((n + 1) * width);
  const taken = new Float64Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      taken[i * width + j] = weight(i, j) + best[(i + 1) * width + j + 1]!;
      best[i * width + j] = Math.max(taken[i * width + j]!, best[(i + 1) * width + j]!, best[i * width + j + 1]!);
    }
  }
  const pairs: Array<[number, number]> = [];
  for (let i = 0, j = 0; i < n && j < m; ) {
    const here = best[i * width + j]!;
    if (here === taken[i * width + j]) pairs.push([i++, j++]);
    else if (here === best[(i + 1) * width + j]) i++;
    else j++;
  }
  return pairs;
}

/**
 * How a side changed the base, block by block. Between two kept blocks, changed blocks pair up in
 * order (a block edited in place); a side's extra blocks there were added, its missing ones deleted.
 */
export function alignBlocks(base: readonly string[], side: readonly string[]): Alignment {
  const rep = base.map(() => ({ kept: false, to: [] as number[] }));
  const ins = Array.from({ length: base.length + 1 }, () => [] as number[]);
  let previousBase = -1;
  let previousSide = -1;
  const settle = (nextBase: number, nextSide: number) => {
    const baseRun: number[] = [];
    for (let i = previousBase + 1; i < nextBase; i++) baseRun.push(i);
    const sideRun: number[] = [];
    for (let j = previousSide + 1; j < nextSide; j++) sideRun.push(j);
    const pairs = pairRun(
      baseRun.map((i) => base[i]!),
      sideRun.map((j) => side[j]!),
    ).map(([k, l]) => [baseRun[k]!, sideRun[l]!] as const);
    for (const [i, j] of pairs) rep[i]!.to = [j];
    for (const j of sideRun) {
      if (pairs.some(([, paired]) => paired === j)) continue;
      // Above the next changed block, or under the last one.
      const next = pairs.find(([, paired]) => paired > j);
      const last = pairs.at(-1);
      ins[next ? next[0] : last ? last[0] + 1 : nextBase]!.push(j);
    }
  };
  for (const [i, j] of matchBlocks(base, side)) {
    settle(i, j);
    rep[i] = { kept: true, to: [j] };
    previousBase = i;
    previousSide = j;
  }
  settle(base.length, side.length);
  return { rep, ins };
}

/** Merges an outside version into the live page (see the top of this file). Returns the page's new text. */
export function mergePages(base: string, theirs: string, ours: string, kit: MarkdownKit): string {
  // Nothing changed outside: the page stays. Nothing changed in the room, or the same change: theirs.
  if (theirs === base) return ours;
  if (ours === base || ours === theirs) return theirs;
  const B = sideOf(base, kit);
  const T = sideOf(theirs, kit);
  const O = sideOf(ours, kit);
  const toTheirs = alignBlocks(B.raws, T.raws);
  const toOurs = alignBlocks(B.raws, O.raws);

  const pieces: Piece[] = [];
  const pushOurs = (j: number) => pieces.push({ text: O.raws[j]!, at: { ours: j } });
  const pushTheirs = (j: number) => pieces.push({ text: T.raws[j]!, at: { theirs: j } });

  for (let g = 0; g <= B.raws.length; g++) {
    // Added here by either side: ours first, then theirs, once each.
    const oursAdded = toOurs.ins[g]!;
    for (const j of oursAdded) pushOurs(j);
    const oursTexts = new Set(oursAdded.map((j) => O.raws[j]!));
    for (const j of toTheirs.ins[g]!) if (!oursTexts.has(T.raws[j]!)) pushTheirs(j);
    if (g === B.raws.length) break;

    const t = toTheirs.rep[g]!;
    const o = toOurs.rep[g]!;
    if (t.kept && o.kept) pieces.push({ text: B.raws[g]!, at: { base: g, theirs: t.to[0], ours: o.to[0] } });
    else if (t.kept) for (const j of o.to) pushOurs(j);
    else if (o.kept || o.to.length === 0) for (const j of t.to) pushTheirs(j);
    // They took it out while somebody was writing in it.
    else if (t.to.length === 0) {
      for (const j of o.to) if (isWriting(O.raws[j]!, B.raws[g]!)) pushOurs(j);
    } else for (const text of both(B.source.blocks[g]!, T.source.blocks[t.to[0]!]!, O.source.blocks[o.to[0]!]!)) pieces.push({ text, at: { theirs: t.to[0], ours: o.to[0] } });
  }

  /** A block both changed; both blocks when they don't make one together, and theirs when ours only corrected something. */
  function both(before: SourceBlock, their: SourceBlock, our: SourceBlock): string[] {
    const byLine = [before, their, our].some((block) => block.rows !== undefined || block.nodes[0]?.type === "codeBlock");
    const merged = mergeWords(before.raw, their.raw, our.raw, byLine ? "lines" : "words");
    const read = parsePage(merged, kit).blocks;
    if (read.length === 1 && read[0]!.nodes[0]?.type === their.nodes[0]?.type && (their.rows === undefined) === (read[0]!.rows === undefined)) return [merged];
    return isWriting(our.raw, `${before.raw} ${their.raw}`) ? [their.raw, our.raw] : [their.raw];
  }

  const eol = T.source.eol;
  const gapOf = (side: Side, index: number) => side.source.gaps[index];
  const separator = (previous: Piece, next: Piece): string => {
    const sides: Array<["theirs" | "ours" | "base", Side]> = [
      ["theirs", T],
      ["ours", O],
      ["base", B],
    ];
    for (const [key, side] of sides) {
      const a = previous.at[key];
      const b = next.at[key];
      if (a !== undefined && b === a + 1) {
        const gap = gapOf(side, a);
        if (gap !== undefined) return gap;
      }
    }
    return eol + eol;
  };

  const head = T.source.head !== B.source.head ? T.source.head : O.source.head;
  if (pieces.length === 0) {
    const empty = T.raws.length === 0 ? T.source.leading : O.raws.length === 0 ? O.source.leading : "";
    return head + empty;
  }
  const leading = T.source.leading !== B.source.leading ? T.source.leading : O.source.leading;
  const trailing = T.source.trailing !== B.source.trailing ? T.source.trailing : O.source.trailing;
  let out = head + leading;
  pieces.forEach((piece, index) => {
    if (index > 0) out += separator(pieces[index - 1]!, piece);
    out += piece.text;
  });
  return out + trailing;
}
