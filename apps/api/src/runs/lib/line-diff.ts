// Lines added and removed between two versions of a text file, for the Inbox's review rows
// ("+12 −3"). Framework-free.

/** Work (lines × edits) one comparison may do before it settles for a quick count. */
const MAX_WORK = 50_000_000;

export interface LineChanges {
  added: number;
  removed: number;
}

/** A text's lines; a final newline ends the last line rather than starting an empty one. */
export function linesOf(text: string): string[] {
  if (!text) return [];
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/**
 * The fewest lines added and removed that turn `before` into `after`, as a line diff counts
 * them (Myers' algorithm on what's left after the common start and end). A comparison that
 * would take too long counts the lines one side has and the other doesn't, as a multiset.
 */
export function lineChanges(before: string, after: string): LineChanges {
  let a = linesOf(before);
  let b = linesOf(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  a = a.slice(start, endA);
  b = b.slice(start, endB);
  if (!a.length || !b.length) return { added: b.length, removed: a.length };
  const edits = editDistance(a, b, Math.floor(MAX_WORK / (a.length + b.length)));
  if (edits === null) return multisetChanges(a, b);
  const common = (a.length + b.length - edits) / 2;
  return { added: b.length - common, removed: a.length - common };
}

/** The number of lines added plus removed (Myers' greedy algorithm), or null past `maxEdits`. */
function editDistance(a: readonly string[], b: readonly string[], maxEdits: number): number | null {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, Math.max(maxEdits, 1));
  const offset = max + 1;
  // furthest[k + offset]: how far along `a` the furthest path on diagonal k (x − y) reaches.
  const furthest = new Int32Array(2 * max + 3);
  for (let d = 0; d <= max; d++) {
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && furthest[k - 1 + offset]! < furthest[k + 1 + offset]!);
      let x = down ? furthest[k + 1 + offset]! : furthest[k - 1 + offset]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      furthest[k + offset] = x;
      if (x >= n && y >= m) return d;
    }
  }
  return null;
}

/** Lines `b` has more of than `a` (added) and the other way round (removed), ignoring order. */
function multisetChanges(a: readonly string[], b: readonly string[]): LineChanges {
  const counts = new Map<string, number>();
  for (const line of a) counts.set(line, (counts.get(line) ?? 0) + 1);
  let added = 0;
  for (const line of b) {
    const left = counts.get(line) ?? 0;
    if (left > 0) counts.set(line, left - 1);
    else added++;
  }
  let removed = 0;
  for (const left of counts.values()) removed += left;
  return { added, removed };
}

/** UTF-8 text, or null for content that isn't text (a NUL byte, or bytes that aren't UTF-8). */
export function textOf(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}
