/*
 * Which of two lists of texts are the same, in order: the blocks of a live page (./page-merge.ts),
 * and the lines, blocks and rows of a change (features/changes). By themselves here, because lists
 * of changes are drawn long before anyone opens a page.
 */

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
    tail.push([aEnd, bEnd]);
  }
  tail.reverse();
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

/** The longest run of pairs that go up on both sides. The first numbers go up already. */
export function longestIncreasing(pairs: Array<[number, number]>): Array<[number, number]> {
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
  for (let k = tails.length ? tails[tails.length - 1]! : -1; k >= 0; k = previous[k]!) out.push(pairs[k]!);
  return out.reverse();
}
