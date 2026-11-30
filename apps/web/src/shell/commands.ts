import type { ReactNode } from "react";

/** Keys held when a command runs: ⌥ opens a file to the side. */
export interface CommandRunEvent {
  altKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
}

/** One row in the command palette. */
export interface CommandEntry {
  /** Unique within the palette, such as `file:<nodeId>`. */
  id: string;
  label: string;
  /** The matched parts of `label`, shown in semibold. */
  highlight?: ReadonlyArray<readonly [number, number]>;
  /** A 16px icon. */
  icon?: ReactNode;
  /** Gray text at the right, such as the folder. */
  meta?: ReactNode;
  /** A key that runs it from anywhere in the palette, such as `mod+enter`. */
  shortcut?: string;
  /** The palette closes, then this runs. */
  run: (event: CommandRunEvent) => void;
}

export interface CommandGroupResult {
  /** Sentence case: "Files", "Go to". */
  heading: string;
  entries: CommandEntry[];
}

/**
 * Something the palette searches. `useGroups` is a hook: the palette calls every source's hook
 * on each render with the query, in registry order, so keep it cheap and never call it
 * conditionally.
 */
export interface CommandSource {
  id: string;
  /** Lower comes first. Files are 10 (searched first, as on the board), chats 20, navigation 50, actions 60. */
  order: number;
  useGroups: (query: string) => CommandGroupResult[];
}

export interface TextMatch {
  /** Higher is better. */
  score: number;
  /** [start, end) ranges of `text` that matched, sorted and merged. */
  ranges: Array<[number, number]>;
}

function isWordStart(text: string, index: number): boolean {
  if (index === 0) return true;
  const before = text[index - 1]!;
  return /[\s/_\-.()[\]]/.test(before) || (/[a-z]/.test(before) && /[A-Z]/.test(text[index]!));
}

/**
 * Matches a query against text, case-insensitively: a contiguous match first (best at the
 * start or at a word start), then the letters in order. Null when it doesn't match.
 */
export function matchText(query: string, text: string): TextMatch | null {
  const q = query.trim().toLowerCase();
  if (!q) return { score: 0, ranges: [] };
  const t = text.toLowerCase();

  const at = t.indexOf(q);
  if (at !== -1) {
    // Prefer the first occurrence that starts a word.
    let best = at;
    for (let i = at; i !== -1; i = t.indexOf(q, i + 1)) {
      if (isWordStart(text, i)) {
        best = i;
        break;
      }
    }
    const score = 1000 - best + (best === 0 ? 300 : isWordStart(text, best) ? 200 : 0) - text.length / 100;
    return { score, ranges: [[best, best + q.length]] };
  }

  // Letters in order: "chmd" matches "churn notes.md".
  const ranges: Array<[number, number]> = [];
  let score = 0;
  let from = 0;
  for (const char of q) {
    if (char === " ") continue;
    const index = t.indexOf(char, from);
    if (index === -1) return null;
    const last = ranges[ranges.length - 1];
    if (last && last[1] === index) {
      last[1] = index + 1;
      score += 8;
    } else {
      ranges.push([index, index + 1]);
      score += isWordStart(text, index) ? 6 : 1;
    }
    from = index + 1;
  }
  return { score: score - text.length / 100, ranges };
}

/** Sorts items by how well `key(item)` matches the query, best first; drops the ones that don't. */
export function rankByMatch<T>(
  items: readonly T[],
  query: string,
  key: (item: T) => string,
  limit = Infinity,
): Array<{ item: T; match: TextMatch }> {
  const ranked: Array<{ item: T; match: TextMatch; index: number }> = [];
  items.forEach((item, index) => {
    const match = matchText(query, key(item));
    if (match) ranked.push({ item, match, index });
  });
  ranked.sort((a, b) => b.match.score - a.match.score || a.index - b.index);
  return ranked.slice(0, limit).map(({ item, match }) => ({ item, match }));
}
