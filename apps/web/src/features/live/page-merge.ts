import { parsePage, type MarkdownKit, type PageSource } from "@/features/files/editor/page/markdown-model";

/*
 * The writer's three-way merge of an outside version into a live page (contracts/live.md,
 * "Outside writes"), by the markdown model's top-level blocks:
 *
 * - blocks only they changed take theirs;
 * - blocks only the room changed keep ours;
 * - blocks both changed take theirs (the page shows who changed what, and Rewind on an agent's
 *   change brings the old text back);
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

/** Matching blocks in order: common prefix and suffix, then a longest common subsequence. */
export function matchBlocks(a: readonly string[], b: readonly string[]): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) {
    pairs.push([head, head]);
    head++;
  }
  let aEnd = a.length;
  let bEnd = b.length;
  const tail: Array<[number, number]> = [];
  while (aEnd > head && bEnd > head && a[aEnd - 1] === b[bEnd - 1]) {
    aEnd--;
    bEnd--;
    tail.unshift([aEnd, bEnd]);
  }
  const n = aEnd - head;
  const m = bEnd - head;
  if (n > 0 && m > 0) {
    if (n * m <= 1_000_000) {
      const width = m + 1;
      const table = new Uint32Array((n + 1) * width);
      for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
          table[i * width + j] =
            a[head + i] === b[head + j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
        }
      }
      let i = 0;
      let j = 0;
      while (i < n && j < m) {
        if (a[head + i] === b[head + j]) {
          pairs.push([head + i, head + j]);
          i++;
          j++;
        } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) i++;
        else j++;
      }
    } else {
      // Very long pages: blocks that appear once on each side, in order.
      const count = (list: readonly string[], from: number, to: number) => {
        const counts = new Map<string, number>();
        for (let k = from; k < to; k++) counts.set(list[k]!, (counts.get(list[k]!) ?? 0) + 1);
        return counts;
      };
      const inA = count(a, head, aEnd);
      const inB = count(b, head, bEnd);
      const where = new Map<string, number>();
      for (let k = head; k < bEnd; k++) if (inA.get(b[k]!) === 1 && inB.get(b[k]!) === 1) where.set(b[k]!, k);
      const candidates: Array<[number, number]> = [];
      for (let k = head; k < aEnd; k++) {
        const j = where.get(a[k]!);
        if (j !== undefined && inA.get(a[k]!) === 1) candidates.push([k, j]);
      }
      pairs.push(...longestIncreasing(candidates));
    }
  }
  pairs.push(...tail);
  return pairs;
}

function longestIncreasing(pairs: Array<[number, number]>): Array<[number, number]> {
  const tails: number[] = [];
  const previous = new Int32Array(pairs.length).fill(-1);
  pairs.forEach(([, value], index) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (pairs[tails[mid]!]![1] < value) low = mid + 1;
      else high = mid;
    }
    if (low > 0) previous[index] = tails[low - 1]!;
    tails[low] = index;
  });
  const out: Array<[number, number]> = [];
  for (let k = tails.length ? tails[tails.length - 1]! : -1; k >= 0; k = previous[k]!) out.unshift(pairs[k]!);
  return out;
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
    const paired = Math.min(baseRun.length, sideRun.length);
    for (let k = 0; k < paired; k++) rep[baseRun[k]!]!.to = [sideRun[k]!];
    const added = sideRun.slice(paired);
    if (added.length > 0) ins[paired > 0 ? baseRun[paired - 1]! + 1 : nextBase]!.push(...added);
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
    // Only they changed it, or both did: theirs.
    else for (const j of t.to) pushTheirs(j);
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
