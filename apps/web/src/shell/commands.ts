import type { ReactNode } from "react";
import type { OpenItem } from "./open-item";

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
  /** A second line in gray: where a search matched. */
  description?: ReactNode;
  /** A key that runs it from anywhere in the palette, such as `mod+enter`. */
  shortcut?: string;
  /** What the row opens: a file, a design, a task or a chat. The search preview shows it. */
  opens?: OpenItem;
  /** Runs with the palette left open (Ask, a recent search, Load more); otherwise the palette closes first. */
  keepOpen?: boolean;
  /** Never highlighted on its own when the rows change: ↵ picks the row after it (the Ask row above results). */
  passive?: boolean;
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

// Search in the palette ---------------------------------------------------------------------

/** The filter chips under the palette's field (features/search): one kind of result, one teamspace. Null is every one. */
export interface PaletteFilters {
  kind: string | null;
  team: string | null;
}

export const NO_FILTERS: PaletteFilters = { kind: null, team: null };

/** How the palette opens (`useCommandPalette().open`). */
export interface PaletteOpening {
  query: string;
  filters: PaletteFilters;
  /** Ask about the query as it opens: an old "Ask about …" link (`/search?q=…&ask=1`). */
  ask: boolean;
  /** Opened to search (a `/search` link, ⌘⇧F): the preview shows from the start. */
  search: boolean;
}

export interface PaletteSearchInput {
  query: string;
  setQuery: (query: string) => void;
  filters: PaletteFilters;
  setFilters: (filters: PaletteFilters) => void;
  opening: PaletteOpening;
  /** Closes the palette (opening a source of the answer, Open as chat). */
  close: () => void;
  /** Runs a row as picking it would (the preview's Open). */
  run: (entry: CommandEntry) => void;
}

export interface PaletteSearchView {
  /** Under the field: the filter chips. */
  filters: ReactNode;
  /** Above the rows: Otterflo's answer, while there is one. */
  answer: ReactNode;
  /** Before every source's groups: the Ask row, recent searches. */
  leading: CommandGroupResult[];
  /** Results the search found, merged into the sources' groups by heading; a row already listed keeps its place. */
  groups: CommandGroupResult[];
  /** The search hasn't answered yet: the palette says "Searching…" rather than "Nothing matches". */
  pending: boolean;
  /** What to say when nothing matches with the filters on. */
  empty: ReactNode;
  /** The preview pane shows (a wide window, asked for or an answer showing): the palette takes its large size. */
  previewing: boolean;
  /** The answer or the preview shows: the large size. */
  large: boolean;
  /** The preview of the highlighted row, or of the answer's source the person picked. */
  preview: (entry: CommandEntry | null) => ReactNode;
  /** Esc: true when it stopped a running answer, so the palette stays open. */
  escape: () => boolean;
  /** A row ran and the palette closed: search remembers the query when the row opened something. */
  ran: (entry: CommandEntry) => void;
}

/**
 * Search in the palette (features/search/palette.tsx, registry's `paletteSearch`): the filter
 * chips, the results the API finds in files, tasks and chats, Otterflo's answer and the preview.
 * `usePaletteSearch` is a hook the palette calls on every render while it's open.
 */
export interface PaletteSearch {
  usePaletteSearch: (input: PaletteSearchInput) => PaletteSearchView;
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

/**
 * The palette's groups from every source's, in order: one group per heading, where that heading
 * first came (empty groups too, so search results join "Files" where Files would be), entries in
 * the order they came. A row listed already (the same `id`) keeps its first place. Empty groups
 * are left out.
 */
export function mergeGroups(lists: ReadonlyArray<readonly CommandGroupResult[]>): CommandGroupResult[] {
  const groups: CommandGroupResult[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    for (const group of list) {
      let target = groups.find((each) => each.heading === group.heading);
      if (!target) {
        target = { heading: group.heading, entries: [] };
        groups.push(target);
      }
      for (const entry of group.entries) {
        if (seen.has(entry.id)) continue;
        seen.add(entry.id);
        target.entries.push(entry);
      }
    }
  }
  return groups.filter((group) => group.entries.length > 0);
}

/**
 * The palette's rows: search's leading rows (the Ask row, recent searches), the sources' groups,
 * then the results search found, joining the sources' groups by heading. With a filter chip on,
 * only search's: the sources don't know kinds or teamspaces.
 */
export function paletteGroups(input: {
  leading: readonly CommandGroupResult[];
  sources: ReadonlyArray<readonly CommandGroupResult[]>;
  results: readonly CommandGroupResult[];
  filters: PaletteFilters;
}): CommandGroupResult[] {
  const filtered = input.filters.kind !== null || input.filters.team !== null;
  return mergeGroups([input.leading, ...(filtered ? [] : input.sources), input.results]);
}
