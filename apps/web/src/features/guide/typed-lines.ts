/*
 * What people write into a plain field, as Markdown that keeps their lines. Markdown joins two lines
 * that follow each other, and in the field each was a line of its own.
 */

export interface TypedLines {
  text: string;
  /** For each line of `text`, counted from 0, its line in what was typed, counted from 1. */
  lineOf: readonly number[];
}

const FENCE = /^ {0,3}(```|~~~)/;
/** One line, whole: a heading, a rule. */
const ONE_LINE = /^ {0,3}(#{1,6}(\s|$)|([-*_])(\s*\3){2,}\s*$)/;
/** What goes on until an empty line: a list, a quote, a table, HTML, indented code. */
const LONGER = /^( {0,3}([-*+]|\d{1,9}[.)])\s| {0,3}>| {0,3}<|\t| {4}|.*\|)/;

/** An editor broke this line, not its writer: it is long, and ends in the middle of a sentence. */
const isWrapped = (line: string) => line.length >= 60 && !/[.!?:;)\]"'”’*_`]\s*$/.test(line);

/** Lines typed one under the other, each a paragraph of its own. Lists, tables, quotes and code stay as they are. */
export function typedLines(typed: string): TypedLines {
  const out: string[] = [];
  const lineOf: number[] = [];
  let fence: string | null = null;
  let block: "none" | "words" | "longer" = "none";
  for (const [index, line] of typed.split(/\r?\n/).entries()) {
    const mark = FENCE.exec(line)?.[1] ?? null;
    if (fence !== null) {
      if (mark === fence) fence = null;
    } else if (mark) {
      fence = mark;
      block = "none";
    } else if (!line.trim() || ONE_LINE.test(line)) {
      block = "none";
    } else if (LONGER.test(line)) {
      block = "longer";
    } else if (block === "none") {
      block = "words";
    } else if (block === "words" && !isWrapped(out[out.length - 1]!)) {
      out.push("");
      lineOf.push(index + 1);
    }
    out.push(line);
    lineOf.push(index + 1);
  }
  return { text: out.join("\n"), lineOf };
}
