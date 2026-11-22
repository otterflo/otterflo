import { diffArrays, diffLines } from "diff";

/**
 * What changed between two versions, for the Keep / Rewind bar (W05): text as line hunks, sheets
 * as changed cells. Line numbers are 1-based, as Markdown positions are.
 */

export interface TextHunk {
  /** First changed line in the new text. For a pure removal, the line that followed it. */
  start: number;
  /** Lines of the new text in the hunk; 0 for a pure removal. */
  lines: number;
  added: number;
  removed: number;
}

/**
 * Changed regions of a text, in order. Adjacent removals and additions make one hunk, and so do
 * changes with only blank lines between them, as the Markdown preview shows them as one block.
 */
export function diffTextHunks(before: string, after: string): TextHunk[] {
  if (before === after) return [];
  const parts = diffLines(before, after);
  const hunks: TextHunk[] = [];
  let line = 1;
  let open: TextHunk | null = null;
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index]!;
    const count = part.count ?? 0;
    if (part.added || part.removed) {
      open ??= { start: line, lines: 0, added: 0, removed: 0 };
      if (part.added) {
        open.lines += count;
        open.added += count;
        line += count;
      } else {
        open.removed += count;
      }
      continue;
    }
    const next = parts[index + 1];
    if (open && part.value.trim() === "" && (next?.added || next?.removed)) {
      open.lines += count;
      line += count;
      continue;
    }
    if (open) hunks.push(open);
    open = null;
    line += count;
  }
  if (open) hunks.push(open);
  return hunks;
}

/** New-text lines inside hunks: the lines an agent wrote. */
export function changedLines(hunks: readonly TextHunk[]): Set<number> {
  const lines = new Set<number>();
  for (const hunk of hunks) for (let i = 0; i < hunk.lines; i++) lines.add(hunk.start + i);
  return lines;
}

export interface SheetChanges {
  /** Changed cells of the new sheet, as `row:column` (0-based). */
  cells: ReadonlySet<string>;
  /** Changed row ranges of the new sheet, in order, for stepping through them. */
  hunks: ReadonlyArray<{ row: number; rows: number }>;
  /** Changed cells plus rows taken out: the number on the Keep bar. */
  count: number;
}

const rowKey = (row: readonly string[]) => JSON.stringify(row);

function cellsDiffer(before: readonly string[] | undefined, after: readonly string[]): number[] {
  const columns: number[] = [];
  for (let column = 0; column < after.length; column++) {
    if ((before?.[column] ?? "") !== (after[column] ?? "")) columns.push(column);
  }
  return columns;
}

/**
 * Changed cells between two sheets. Rows are matched first (so a new row doesn't mark every row
 * under it), then a changed row is compared cell by cell.
 */
export function diffSheet(before: readonly (readonly string[])[], after: readonly (readonly string[])[]): SheetChanges {
  const parts = diffArrays(before.map(rowKey), after.map(rowKey));
  const cells = new Set<string>();
  const hunks: Array<{ row: number; rows: number }> = [];
  let oldRow = 0;
  let newRow = 0;
  let removedRows = 0;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    const count = part.count ?? part.value.length;
    if (!part.added && !part.removed) {
      oldRow += count;
      newRow += count;
      continue;
    }
    // A removal followed by an addition: rows that changed in place.
    let removed = 0;
    let added = 0;
    if (part.removed) {
      removed = count;
      const next = parts[i + 1];
      if (next?.added) {
        added = next.count ?? next.value.length;
        i++;
      }
    } else {
      added = count;
    }
    const paired = Math.min(removed, added);
    for (let k = 0; k < added; k++) {
      const row = after[newRow + k]!;
      const columns = k < paired ? cellsDiffer(before[oldRow + k], row) : row.map((_, column) => column).filter((column) => row[column] !== "");
      for (const column of columns) cells.add(`${newRow + k}:${column}`);
    }
    removedRows += Math.max(0, removed - added);
    hunks.push({ row: newRow, rows: added });
    oldRow += removed;
    newRow += added;
  }
  return { cells, hunks, count: cells.size + removedRows };
}
