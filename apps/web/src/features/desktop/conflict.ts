/**
 * A file changed in two places (D15): Otterflo's version and this computer's, side by side, and what
 * each choice does. The sync engine already kept both: Otterflo's as the file, this computer's saved
 * beside it as `<name> (<device>).<ext>` (contracts/desktop.md, "Conflicts"). Framework-free.
 */
import { diffLines } from "diff";

export interface ConflictLine {
  text: string;
  /** Only on this side. */
  changed: boolean;
}

export interface SideBySide {
  otterflo: ConflictLine[];
  mac: ConflictLine[];
}

function lines(value: string): string[] {
  const all = value.split("\n");
  if (all.length > 1 && all[all.length - 1] === "") all.pop();
  return all;
}

/** Each version's lines, marking the ones the other side doesn't have. */
export function sideBySide(otterflo: string, mac: string): SideBySide {
  const result: SideBySide = { otterflo: [], mac: [] };
  for (const part of diffLines(otterflo, mac)) {
    for (const text of lines(part.value)) {
      if (!part.added) result.otterflo.push({ text, changed: Boolean(part.removed) });
      if (!part.removed) result.mac.push({ text, changed: Boolean(part.added) });
    }
  }
  return result;
}

/** Only the changed lines, with "…" where unchanged ones were left out. */
export function onlyDifferences(side: readonly ConflictLine[]): ConflictLine[] {
  const out: ConflictLine[] = [];
  let skipped = false;
  for (const line of side) {
    if (line.changed) {
      if (skipped && out.length > 0) out.push({ text: "…", changed: false });
      out.push(line);
      skipped = false;
    } else {
      skipped = true;
    }
  }
  return out;
}

export type ConflictChoice = "both" | "otterflo" | "mac";

/** The main button's label for a choice. */
export function choiceLabel(choice: ConflictChoice): string {
  return { both: "Keep both", otterflo: "Use Otterflo’s", mac: "Use this computer’s" }[choice];
}

/** `/Sales/pricing-faq (Alex's Mac).md` → `pricing-faq (Alex's Mac).md`. */
export function baseName(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? path;
}

/** `/Sales/pricing-faq.md` → `Sales`: the team folder a path is in. */
export function teamFolder(path: string): string | null {
  const parts = path.split("/").filter(Boolean);
  return parts.length > 1 ? parts[0]! : null;
}

/** A Markdown heading line's text and level, for showing the versions as a reader sees them. */
export function headingOf(line: string): { level: number; text: string } | null {
  const match = /^(#{1,6})\s+(.*)$/.exec(line);
  return match ? { level: match[1]!.length, text: match[2]! } : null;
}
