import { editsOf } from "./merge-units";

/*
 * Which lines differ between two texts, for showing it. How a file ends its lines, and whether its
 * last one has an end, is nothing a reader sees, so it is no difference. Undo looks closer
 * (./merge-text.ts): it gives every byte back.
 */

/** A piece of a text, and whether the change put it in or took it out. Neither: it stayed. */
export interface Marked {
  text: string;
  mark?: "added" | "removed";
}

/** A text's lines, without their ends. The end of the last line starts no new one. */
export function linesOf(text: string): string[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** One place where two texts differ. `before` and `after` are line numbers from 1: where it begins in each of them. */
export interface LineHunk {
  before: number;
  removed: string[];
  after: number;
  added: string[];
}

/** Every place where two texts differ, in order. */
export function lineHunks(before: string, after: string): LineHunk[] {
  const was = linesOf(before);
  const now = linesOf(after);
  return editsOf(was, now).map(({ from, to, start, end }) => ({ before: from + 1, removed: was.slice(from, to), after: start + 1, added: now.slice(start, end) }));
}

/** Every line of both texts, in order. At one place, what was taken out comes first. */
export function lineDiff(before: string, after: string): Marked[] {
  const was = linesOf(before);
  const lines: Marked[] = [];
  let at = 1;
  const keepTo = (line: number) => {
    for (; at < line; at++) lines.push({ text: was[at - 1]! });
  };
  for (const hunk of lineHunks(before, after)) {
    keepTo(hunk.before);
    for (const text of hunk.removed) lines.push({ text, mark: "removed" });
    for (const text of hunk.added) lines.push({ text, mark: "added" });
    at += hunk.removed.length;
  }
  keepTo(was.length + 1);
  return lines;
}
