import { gaps as gapsOf, type DiffAnchor, type DiffFile, type DiffHunk, type DiffLine, type FileViewed } from "@otterflo/diff";

/*
 * What DiffView draws, as plain data (contracts/git-changes.md, "How it draws"): which files start
 * collapsed, a file's rows in unified or split layout with its hidden lines between and around the
 * hunks, the context loaded into them, and where each annotation sits.
 */

/** A file with more changed lines than this starts collapsed. */
export const BIG_FILE_LINES = 2_000;
/** A longer line is cut, with how much more there is. Files that were squeezed into one line have millions. */
export const LONG_LINE = 2_000;
/** "Show N more lines" loads this many at a time… */
export const CONTEXT_STEP = 20;
/** …or all of them under this many. */
export const CONTEXT_ALL_UNDER = 40;
/** Split falls back to unified in a narrower view. */
export const SPLIT_MIN_WIDTH = 900;

/** The lines a file's hunks hold. */
export function lineCount(file: Pick<DiffFile, "hunks">): number {
  let count = 0;
  for (const hunk of file.hunks) count += hunk.lines.length;
  return count;
}

/** Whether a file has hunks to show once it is opened. */
export function hasHunks(file: Pick<DiffFile, "hunks">): boolean {
  return file.hunks.length > 0;
}

/** Viewed and not changed since. */
export function isViewed(viewed: FileViewed | undefined): boolean {
  return Boolean(viewed?.viewed && !viewed.stale);
}

/**
 * DiffView's default (`expanded` not given): every file shows its hunks but generated, lock and
 * omitted ones, viewed ones, and files over 2,000 lines.
 */
export function collapsedByDefault(file: DiffFile, viewed?: FileViewed): boolean {
  if (isViewed(viewed)) return true;
  if (file.generated) return true;
  if (file.omitted && !hasHunks(file)) return true;
  return lineCount(file) > BIG_FILE_LINES;
}

/** The `@@ -16,9 +16,11 @@ async function limit(…)` line. */
export function hunkHeader(hunk: DiffHunk): string {
  return `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@${hunk.section ? ` ${hunk.section}` : ""}`;
}

/** The old and new line numbers right after a hunk. A side with no lines starts after its own number. */
function after(hunk: DiffHunk): { old: number; new: number } {
  return {
    old: hunk.oldLines === 0 ? hunk.oldStart + 1 : hunk.oldStart + hunk.oldLines,
    new: hunk.newLines === 0 ? hunk.newStart + 1 : hunk.newStart + hunk.newLines,
  };
}

/** A hidden range, on the new side's numbers; `to` is Infinity when the file's end isn't known. */
export interface Gap {
  /** `top`, `after-<hunk>`: stable while lines load into it. */
  key: string;
  from: number;
  to: number;
  /** The hunk the gap comes before, or null for the one after the last. */
  beforeHunk: number | null;
  /** Old line = new line + delta inside the gap. */
  delta: number;
}

/** The file's gaps, keyed, with how their old numbers follow from the new. */
export function fileGaps(file: DiffFile): Gap[] {
  const hunks = file.hunks;
  return gapsOf(file).map((gap) => {
    if (gap.afterHunk === null) {
      const first = hunks[0]!;
      return { key: "top", from: gap.from, to: gap.to, beforeHunk: 0, delta: first.oldStart - first.newStart };
    }
    const end = after(hunks[gap.afterHunk]!);
    // The package counts a hunk's end as start + lines; a side with no lines ends one later.
    const from = Math.max(gap.from, end.new);
    const next = gap.afterHunk + 1 < hunks.length ? gap.afterHunk + 1 : null;
    return { key: `after-${gap.afterHunk}`, from, to: gap.to, beforeHunk: next, delta: end.old - end.new };
  }).filter((gap) => gap.to >= gap.from);
}

/** Lines loaded into a file's gaps, by the new side's number of their first line. */
export type LoadedLines = ReadonlyArray<{ from: number; lines: readonly string[] }>;

/** A loaded line, or the end of the file reached past the last hunk. */
function loadedAt(loaded: LoadedLines, line: number): string | undefined {
  for (const piece of loaded) {
    const at = line - piece.from;
    if (at >= 0 && at < piece.lines.length) return piece.lines[at];
  }
  return undefined;
}

/** Where the file ends, once a load past the last hunk came back short. */
export interface FileEnd {
  /** The last line number of the new side, when known. */
  lastLine: number | null;
}

export type Row =
  | { kind: "hunk"; key: string; text: string }
  | {
      kind: "gap";
      key: string;
      gap: Gap;
      /** What is still hidden there. `to` is Infinity when the end isn't known. */
      from: number;
      to: number;
      /** The next hunk's header, drawn after "Show N more lines". */
      header: string | null;
    }
  | { kind: "line"; key: string; line: DiffLine; loaded: boolean };

export type SplitRow =
  | Extract<Row, { kind: "hunk" | "gap" }>
  | { kind: "pair"; key: string; left: DiffLine | null; right: DiffLine | null; loaded: boolean };

/** How many lines a hidden range holds, or Infinity. */
export function hiddenCount(row: { from: number; to: number }): number {
  return row.to === Infinity ? Infinity : row.to - row.from + 1;
}

/** One gap's rows: loaded lines as context, what is still hidden as gap rows; the header on the last. */
function gapRows(gap: Gap, loaded: LoadedLines, header: string | null, end: number | null): Row[] {
  const to = gap.to === Infinity && end !== null ? end : gap.to;
  const rows: Row[] = [];
  let line = gap.from;
  let start: number | null = null;
  const limit = to === Infinity ? Math.max(gap.from, ...loaded.map((piece) => piece.from + piece.lines.length)) : to;
  while (line <= limit) {
    const text = loadedAt(loaded, line);
    if (text === undefined) {
      if (start === null) start = line;
    } else {
      if (start !== null) {
        rows.push({ kind: "gap", key: "", gap, from: start, to: line - 1, header: null });
        start = null;
      }
      rows.push({ kind: "line", key: `${gap.key}:${line}`, loaded: true, line: { kind: "context", oldLine: line + gap.delta, newLine: line, text, noNewline: false } });
    }
    line++;
  }
  if (to === Infinity) {
    // Past what loaded, the rest is unknown.
    const from = start ?? line;
    rows.push({ kind: "gap", key: "", gap, from, to: Infinity, header: null });
  } else if (start !== null) {
    rows.push({ kind: "gap", key: "", gap, from: start, to, header: null });
  }
  const gapIndexes = rows.flatMap((row, index) => (row.kind === "gap" ? [index] : []));
  gapIndexes.forEach((index, order) => {
    const row = rows[index] as Extract<Row, { kind: "gap" }>;
    rows[index] = { ...row, key: `${gap.key}:gap:${row.from}`, header: order === gapIndexes.length - 1 ? header : null };
  });
  return rows;
}

/**
 * A file's rows in order: each hunk's header (or the hidden lines before it, with the header on
 * their row), its lines, and the hidden lines after the last hunk.
 */
export function unifiedRows(file: DiffFile, loaded: LoadedLines = [], end: FileEnd = { lastLine: null }): Row[] {
  const rows: Row[] = [];
  const gaps = fileGaps(file);
  file.hunks.forEach((hunk, index) => {
    const header = hunkHeader(hunk);
    const before = gaps.find((gap) => gap.beforeHunk === index);
    if (before) {
      // Loaded whole, it leaves no header: the hunks read as one.
      rows.push(...gapRows(before, loaded, header, null));
    } else {
      rows.push({ kind: "hunk", key: `hunk:${index}`, text: header });
    }
    hunk.lines.forEach((line, at) => rows.push({ kind: "line", key: `h${index}:${at}`, line, loaded: false }));
  });
  const trailing = gaps.find((gap) => gap.beforeHunk === null);
  if (trailing) {
    const part = gapRows(trailing, loaded, null, end.lastLine);
    rows.push(...part.filter((row) => row.kind !== "gap" || hiddenCount(row) > 0));
  }
  return rows;
}

/** A line that only brings other code in. It says little about what a change does. */
const IMPORT = /^\s*(import\b|export\s+(\*|\{[^}]*\})\s+from\b|from\s+\S+\s+import\b|#include\b|using\s+[\w.]+;|(pub\s+)?use\s+[\w:]+|require\b|(const|let|var)\s+.+=\s*require\()/;

const isChanged = (row: Row) => row.kind === "line" && row.line.kind !== "context";

/**
 * The part of a file to show first, `lines` long: from the line before its first change that is more than
 * an import, and how many changed lines that leaves out. The whole file when it is hardly longer.
 */
export function shortView(rows: readonly Row[], lines: number): { from: number; to: number; left: number } {
  const all = { from: 0, to: rows.length, left: 0 };
  if (rows.filter((row) => row.kind === "line").length <= lines + 3) return all;
  const first = rows.findIndex((row) => row.kind === "line" && row.line.kind !== "context" && row.line.text.trim() !== "" && !IMPORT.test(row.line.text));
  const start = first < 0 ? rows.findIndex(isChanged) : first;
  if (start < 0) return all;
  const before = rows[start - 1];
  const from = before?.kind === "line" && before.line.kind === "context" ? start - 1 : start;
  let to = from;
  for (let shown = 0; to < rows.length && shown < lines; to++) if (rows[to]!.kind === "line") shown++;
  // It never ends on what is between two changes.
  while (to > from + 1 && rows[to - 1]!.kind !== "line") to--;
  const left = rows.filter((row, index) => (index < from || index >= to) && isChanged(row)).length;
  return { from, to, left };
}

/** Unified rows side by side: context on both sides, a run of deletions facing the additions that replaced it. */
export function splitRows(rows: readonly Row[]): SplitRow[] {
  const out: SplitRow[] = [];
  let dels: Array<Extract<Row, { kind: "line" }>> = [];
  let adds: Array<Extract<Row, { kind: "line" }>> = [];
  const flush = () => {
    const count = Math.max(dels.length, adds.length);
    for (let index = 0; index < count; index++) {
      const left = dels[index];
      const right = adds[index];
      out.push({ kind: "pair", key: `p:${(left ?? right)!.key}`, left: left?.line ?? null, right: right?.line ?? null, loaded: false });
    }
    dels = [];
    adds = [];
  };
  for (const row of rows) {
    if (row.kind !== "line") {
      flush();
      out.push(row);
      continue;
    }
    if (row.line.kind === "del") {
      if (adds.length) flush();
      dels.push(row);
    } else if (row.line.kind === "add") {
      adds.push(row);
    } else {
      flush();
      out.push({ kind: "pair", key: `p:${row.key}`, left: row.line, right: row.line, loaded: row.loaded });
    }
  }
  flush();
  return out;
}

/** Whether a line sits at an anchor's side and number. */
export function lineAt(line: DiffLine, side: "LEFT" | "RIGHT", number: number): boolean {
  if (side === "RIGHT") return line.kind !== "del" && line.newLine === number;
  return line.kind !== "add" && line.oldLine === number;
}

/** The side and number a line is commented on: its new number, or its old one for a deleted line. */
export function anchorOf(line: DiffLine): { side: "LEFT" | "RIGHT"; line: number } {
  return line.kind === "del" ? { side: "LEFT", line: line.oldLine! } : { side: "RIGHT", line: line.newLine! };
}

/** The gap of a file an anchor's line is hidden in, if any. */
export function gapOfAnchor(file: DiffFile, anchor: Pick<DiffAnchor, "side" | "line">): Gap | null {
  for (const gap of fileGaps(file)) {
    const line = anchor.side === "RIGHT" ? anchor.line : anchor.line - gap.delta;
    if (line >= gap.from && line <= gap.to) return gap;
  }
  return null;
}

/** "1 of 3": the active file's place, counting from 1, or 0 when none is active. */
export function positionOf(paths: readonly string[], active: string | null | undefined): number {
  if (!active) return paths.length ? 1 : 0;
  const index = paths.indexOf(active);
  return index < 0 ? (paths.length ? 1 : 0) : index + 1;
}

/** The lines to load for a gap: all of it under 40, else 20 next to the hunk it leads to (the top gap) or follows. */
export function nextLoad(row: { from: number; to: number; gap: Gap }): { from: number; to: number } {
  const count = hiddenCount(row);
  if (count < CONTEXT_ALL_UNDER) return { from: row.from, to: row.to };
  // Above the first hunk, the lines nearest it come first; anywhere else, the lines after the hunk before.
  if (row.gap.key === "top") return { from: row.to - CONTEXT_STEP + 1, to: row.to };
  return { from: row.from, to: row.from + CONTEXT_STEP - 1 };
}

/** The folder and the name of a path: `src/middleware/` and `rate-limit.ts`. */
export function splitPath(path: string): { folder: string; name: string } {
  const at = path.lastIndexOf("/");
  return at < 0 ? { folder: "", name: path } : { folder: path.slice(0, at + 1), name: path.slice(at + 1) };
}

/** "1,204". */
export function count(n: number): string {
  return n.toLocaleString("en-US");
}

/** The file `step` files away from the active one (] is 1, [ is -1), or null at either end. */
export function stepFile(paths: readonly string[], active: string | null, step: number): string | null {
  const at = active ? paths.indexOf(active) : -1;
  const next = paths[Math.min(paths.length - 1, Math.max(0, at + step))];
  return next && next !== active ? next : null;
}

/** ] and [ move between files; anything else does nothing. */
export function navigationStep(key: string): 1 | -1 | null {
  return key === "]" ? 1 : key === "[" ? -1 : null;
}

/** A point on a line: its side and number, and its row's place in the file. */
export interface LinePoint {
  side: "LEFT" | "RIGHT";
  line: number;
  index: number;
}

/** The comment a press (or a drag from one line to another) asks for: one line, or a range in GitHub's model. */
export function commentAnchor(path: string, start: LinePoint, end: LinePoint): DiffAnchor {
  const [first, last] = start.index <= end.index ? [start, end] : [end, start];
  if (first.index === last.index) return { path, side: last.side, line: last.line };
  return { path, side: last.side, line: last.line, startSide: first.side, startLine: first.line };
}

/** Prose and data read better plain: their words aren't a language's keywords. */
export function isProse(path: string): boolean {
  return /\.(md|mdx|markdown|txt|rst|adoc|csv|tsv|lock|log)$/i.test(path) || !/\.[^./]+$/.test(path);
}

/** Why a file has no lines to show, and whether asking for them can help. Null when it has some. */
export function withoutLines(file: DiffFile): { text: string; loads: boolean } | null {
  if (file.hunks.length > 0) return null;
  if (file.binary || file.omitted === "binary") return { text: "This isn't text, so there are no lines to show", loads: false };
  const changed = file.additions + file.deletions;
  const lines = `${count(changed)} ${changed === 1 ? "line" : "lines"} changed`;
  if (file.omitted === "not_kept") return { text: "Its lines aren't kept anymore", loads: true };
  if (file.omitted === "lock") return { text: `Lock file, ${lines}`, loads: true };
  if (file.omitted === "generated" || file.generated) return { text: `Made by a tool, ${lines}`, loads: true };
  if (file.omitted) return { text: `A big change, ${lines}`, loads: true };
  const { mode } = file;
  if (mode?.old && mode.new && mode.old !== mode.new) return { text: `Only its permissions changed, from ${mode.old} to ${mode.new}`, loads: false };
  if (file.status === "renamed") return { text: "Renamed, and nothing in it changed", loads: false };
  if (file.status === "added") return { text: "An empty file", loads: false };
  return { text: "Nothing to show", loads: false };
}

/** Why a file that has lines starts closed, or null: a lock file, one made by a tool, or a very long one. */
export function closedText(file: DiffFile): string | null {
  const changed = file.additions + file.deletions;
  const lines = `${count(changed)} ${changed === 1 ? "line" : "lines"} changed`;
  if (file.omitted === "lock") return `Lock file, ${lines}`;
  if (file.generated) return `Made by a tool, ${lines}`;
  return lineCount(file) > BIG_FILE_LINES ? `A long file, ${lines}` : null;
}
