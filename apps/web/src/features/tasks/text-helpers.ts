import { diffLines } from "diff";

/*
 * Text helpers for the task screens, without React: a description's checklist, and the rows of
 * a changed file's diff (W18).
 */

/** The description with the checkbox on `line` (1-based) ticked or cleared. */
export function toggleChecklistLine(text: string, line: number): string {
  const lines = text.split("\n");
  const current = lines[line - 1];
  if (current === undefined) return text;
  const match = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\].*)$/.exec(current);
  if (!match) return text;
  lines[line - 1] = `${match[1]}${match[2] === " " ? "x" : " "}${match[3]}`;
  return lines.join("\n");
}

export interface DiffRow {
  kind: "same" | "added" | "removed" | "gap";
  text: string;
}

const CONTEXT = 1;

/** Changed lines with one line of context around each change; long stretches between fold into a gap. */
export function diffRows(before: string, after: string): DiffRow[] {
  const rows: DiffRow[] = [];
  for (const part of diffLines(before, after)) {
    const lines = part.value.replace(/\n$/, "").split("\n");
    for (const line of lines) rows.push({ kind: part.added ? "added" : part.removed ? "removed" : "same", text: line });
  }
  const keep = rows.map(
    (row, index) => row.kind !== "same" || rows.slice(Math.max(0, index - CONTEXT), index + CONTEXT + 1).some((near) => near.kind !== "same"),
  );
  const out: DiffRow[] = [];
  rows.forEach((row, index) => {
    if (keep[index]) out.push(row);
    else if (out[out.length - 1]?.kind !== "gap") out.push({ kind: "gap", text: "" });
  });
  while (out[0]?.kind === "gap") out.shift();
  while (out[out.length - 1]?.kind === "gap") out.pop();
  return out;
}
