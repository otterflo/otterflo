import type { DiffFile, DiffHunk, DiffLine } from "@otterflo/diff";
import { lineHunks, linesOf, type LineHunk } from "@/features/changes/line-diff";

/** So many lines that stayed are shown around one that changed. */
const AROUND = 3;

export interface LinesChange {
  /** For `FileDiff` (features/diff). */
  file: DiffFile;
  /** The new text's lines, for what is between the places that changed. */
  lines: string[];
}

/** Two versions of a text, as the lines that differ. Null when none does: only how they end changed. */
export function linesChange(before: string, after: string, path: string): LinesChange | null {
  const places = lineHunks(before, after);
  if (places.length === 0) return null;
  const lines = linesOf(after);
  // Two places with little between them are one.
  const groups: LineHunk[][] = [];
  let end = -Infinity;
  for (const place of places) {
    if (place.after - end <= 2 * AROUND) groups[groups.length - 1]!.push(place);
    else groups.push([place]);
    end = place.after + place.added.length;
  }
  return {
    lines,
    file: {
      path,
      oldPath: null,
      status: "modified",
      additions: places.reduce((sum, { added }) => sum + added.length, 0),
      deletions: places.reduce((sum, { removed }) => sum + removed.length, 0),
      binary: false,
      generated: false,
      omitted: null,
      oldSha: null,
      newSha: null,
      mode: null,
      hunks: groups.map((group) => hunkOf(group, lines)),
    },
  };
}

function hunkOf(group: readonly LineHunk[], lines: readonly string[]): DiffHunk {
  const first = group[0]!;
  const lead = Math.min(AROUND, first.after - 1);
  const [oldStart, newStart] = [first.before - lead, first.after - lead];
  let [oldLine, newLine] = [oldStart, newStart];
  const out: DiffLine[] = [];
  const keepTo = (line: number) => {
    for (; newLine < line; oldLine++, newLine++) out.push({ kind: "context", oldLine, newLine, text: lines[newLine - 1]!, noNewline: false });
  };
  for (const { after, removed, added } of group) {
    keepTo(after);
    for (const text of removed) out.push({ kind: "del", oldLine: oldLine++, newLine: null, text, noNewline: false });
    for (const text of added) out.push({ kind: "add", oldLine: null, newLine: newLine++, text, noNewline: false });
  }
  keepTo(Math.min(newLine + AROUND, lines.length + 1));
  return { oldStart, oldLines: oldLine - oldStart, newStart, newLines: newLine - newStart, section: null, lines: out };
}
