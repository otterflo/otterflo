import { describe, expect, it } from "vitest";
import { parsePatch, type DiffFile } from "@otterflo/diff";
import {
  collapsedByDefault,
  commentAnchor,
  fileGaps,
  gapOfAnchor,
  hunkHeader,
  navigationStep,
  nextLoad,
  positionOf,
  shortView,
  splitRows,
  stepFile,
  unifiedRows,
  type Row,
} from "../model";

const file = (text: string, path = "src/app.ts"): DiffFile => parsePatch(text, { path, status: "modified" })[0]!;

// Two hunks with 13 lines hidden between them; the file goes on after the second.
const TWO_HUNKS = file(`@@ -16,4 +16,5 @@ async function limit(req, res, next) {
   const key = keyFor(req);
-  return res.status(429).send('Too many');
+  const wait = Math.ceil(resetMs / 1000);
+  return res.status(429).json({ wait });
   }
   next();
@@ -33,5 +34,5 @@ export const defaults = {
   windowMs: 60_000,
-  headers: false,
+  headers: true,
   max: 120,
   name: 'limit',
   enabled: true,
`);

const kinds = (rows: readonly Row[]) => rows.map((row) => (row.kind === "line" ? row.line.kind : row.kind));

describe("which files start collapsed", () => {
  it("opens ordinary files and collapses generated, omitted, viewed and very big ones", () => {
    expect(collapsedByDefault(TWO_HUNKS)).toBe(false);
    expect(collapsedByDefault({ ...TWO_HUNKS, generated: true })).toBe(true);
    expect(collapsedByDefault({ ...TWO_HUNKS, omitted: "too_large", hunks: [] })).toBe(true);
    expect(collapsedByDefault(TWO_HUNKS, { viewed: true, stale: false })).toBe(true);
    // Viewed, then changed: open again.
    expect(collapsedByDefault(TWO_HUNKS, { viewed: true, stale: true })).toBe(false);
    const big = { ...TWO_HUNKS, hunks: [{ ...TWO_HUNKS.hunks[0]!, lines: Array.from({ length: 2_001 }, (_, i) => ({ kind: "add" as const, oldLine: null, newLine: i + 1, text: "x", noNewline: false })) }] };
    expect(collapsedByDefault(big)).toBe(true);
  });
});

describe("unified rows", () => {
  it("draws the hidden lines above, between and below the hunks, the next hunk's header on their row", () => {
    const rows = unifiedRows(TWO_HUNKS);
    expect(kinds(rows)).toEqual(["gap", "context", "del", "add", "add", "context", "context", "gap", "context", "del", "add", "context", "context", "context", "gap"]);
    const [top, , , , , , , between, , , , , , , below] = rows as Extract<Row, { kind: "gap" }>[];
    expect(top).toMatchObject({ from: 1, to: 15, header: hunkHeader(TWO_HUNKS.hunks[0]!) });
    expect(between).toMatchObject({ from: 21, to: 33, header: "@@ -33,5 +34,5 @@ export const defaults = {" });
    expect(below).toMatchObject({ from: 39, to: Infinity, header: null });
  });

  it("puts a plain header over a hunk with nothing hidden above it", () => {
    const rows = unifiedRows(file("@@ -1,2 +1,2 @@\n-a\n+b\n c\n"));
    expect(rows[0]).toEqual({ kind: "hunk", key: "hunk:0", text: "@@ -1,2 +1,2 @@" });
  });

  it("draws loaded lines as context with both numbers, and what is still hidden after them", () => {
    const rows = unifiedRows(TWO_HUNKS, [{ from: 21, lines: ["a", "b", "c"] }]);
    const middle = rows.slice(7, 11);
    expect(middle.map((row) => (row.kind === "line" ? [row.line.oldLine, row.line.newLine, row.line.text, row.loaded] : [row.kind]))).toEqual([
      [20, 21, "a", true],
      [21, 22, "b", true],
      [22, 23, "c", true],
      ["gap"],
    ]);
    expect(middle[3]).toMatchObject({ from: 24, to: 33, header: "@@ -33,5 +34,5 @@ export const defaults = {" });
  });

  it("reads two hunks as one once the lines between are all loaded", () => {
    const lines = Array.from({ length: 13 }, (_, i) => `line ${21 + i}`);
    const rows = unifiedRows(TWO_HUNKS, [{ from: 21, lines }]);
    expect(kinds(rows).filter((kind) => kind === "gap" || kind === "hunk")).toEqual(["gap", "gap"]);
  });

  it("stops at the file's end once a load past the last hunk came back short", () => {
    const rows = unifiedRows(TWO_HUNKS, [{ from: 39, lines: ["};"] }], { lastLine: 39 });
    expect(kinds(rows).at(-1)).toBe("context");
    expect(rows.at(-1)).toMatchObject({ line: { oldLine: 38, newLine: 39, text: "};" } });
  });

  it("has no gaps in an added file", () => {
    const [added] = parsePatch("diff --git a/n.ts b/n.ts\nnew file mode 100644\nindex 0000000..1111111\n--- /dev/null\n+++ b/n.ts\n@@ -0,0 +1,2 @@\n+a\n+b\n");
    expect(kinds(unifiedRows(added!))).toEqual(["hunk", "add", "add"]);
  });
});

describe("split rows", () => {
  it("puts each deleted line beside the added line that replaced it, and context on both sides", () => {
    const rows = splitRows(unifiedRows(TWO_HUNKS)).filter((row) => row.kind === "pair");
    const shape = rows.map((row) => (row.kind === "pair" ? [row.left?.kind ?? null, row.right?.kind ?? null] : null));
    expect(shape.slice(0, 5)).toEqual([
      ["context", "context"],
      ["del", "add"],
      [null, "add"],
      ["context", "context"],
      ["context", "context"],
    ]);
    const replaced = rows[1]!;
    expect(replaced.kind === "pair" && [replaced.left?.oldLine, replaced.right?.newLine]).toEqual([17, 17]);
  });
});

describe("gaps and loading", () => {
  it("loads all of a gap under 40 lines, else 20 next to the hunk", () => {
    const [top, between] = fileGaps(TWO_HUNKS);
    expect(nextLoad({ from: between!.from, to: between!.to, gap: between! })).toEqual({ from: 21, to: 33 });
    const wide = { ...top!, from: 1, to: 100 };
    expect(nextLoad({ from: 1, to: 100, gap: wide })).toEqual({ from: 81, to: 100 });
    const after = { ...between!, from: 21, to: 200 };
    expect(nextLoad({ from: 21, to: 200, gap: after })).toEqual({ from: 21, to: 40 });
  });

  it("finds the gap an anchor's line is hidden in, on either side", () => {
    expect(gapOfAnchor(TWO_HUNKS, { side: "RIGHT", line: 25 })?.key).toBe("after-0");
    // Old line 25 is new line 26 there (one line was added above it).
    expect(gapOfAnchor(TWO_HUNKS, { side: "LEFT", line: 25 })?.key).toBe("after-0");
    expect(gapOfAnchor(TWO_HUNKS, { side: "RIGHT", line: 18 })).toBeNull();
  });
});

describe("1 of 3 and the keys", () => {
  const paths = ["a.ts", "b.ts", "c.ts"];

  it("counts from the active file", () => {
    expect(positionOf(paths, null)).toBe(1);
    expect(positionOf(paths, "b.ts")).toBe(2);
    expect(positionOf(paths, "gone.ts")).toBe(1);
    expect(positionOf([], null)).toBe(0);
  });

  it("moves with ] and [, and stops at the ends", () => {
    expect(navigationStep("]")).toBe(1);
    expect(navigationStep("[")).toBe(-1);
    expect(navigationStep("j")).toBeNull();
    expect(stepFile(paths, "a.ts", 1)).toBe("b.ts");
    expect(stepFile(paths, "b.ts", -1)).toBe("a.ts");
    expect(stepFile(paths, "c.ts", 1)).toBeNull();
    expect(stepFile(paths, "a.ts", -1)).toBeNull();
  });
});

describe("comment anchors", () => {
  it("is one line for a press, and a range in GitHub's model for a drag either way", () => {
    expect(commentAnchor("a.ts", { side: "RIGHT", line: 4, index: 3 }, { side: "RIGHT", line: 4, index: 3 })).toEqual({ path: "a.ts", side: "RIGHT", line: 4 });
    const down = commentAnchor("a.ts", { side: "LEFT", line: 2, index: 1 }, { side: "RIGHT", line: 5, index: 4 });
    const up = commentAnchor("a.ts", { side: "RIGHT", line: 5, index: 4 }, { side: "LEFT", line: 2, index: 1 });
    expect(down).toEqual({ path: "a.ts", side: "RIGHT", line: 5, startSide: "LEFT", startLine: 2 });
    expect(up).toEqual(down);
  });
});

describe("the part of a file to show first", () => {
  const rows = (lines: string[]): Row[] =>
    lines.map((text, index) => {
      const kind = text.startsWith("+") ? "add" : text.startsWith("-") ? "del" : "context";
      return { kind: "line", key: String(index), loaded: false, line: { kind, oldLine: index + 1, newLine: index + 1, text: text.slice(1), noNewline: false } };
    });
  const rest = Array.from({ length: 20 }, (_, i) => `+  const more${i} = ${i};`);

  it("starts at the line before the first change that is more than an import", () => {
    const file = rows([" import a from 'a';", "-import b from 'b';", "+import { b } from 'b';", "+", " ", " export function list() {", "-  old();", ...rest]);
    expect(shortView(file, 4)).toEqual({ from: 5, to: 9, left: 3 + 20 - 2 });
  });

  it.each(["import x from 'x';", "export * from './x';", "from os import path", "#include <stdio.h>", "use std::fs;", "using System;", "const fs = require('fs');"])("passes over %s", (line) => {
    expect(shortView(rows([`+${line}`, ...rest]), 4).from).toBe(1);
  });

  it("starts at the first change when there are only imports", () => {
    const imports = Array.from({ length: 12 }, (_, i) => `+import x${i} from "x";`);
    expect(shortView(rows([" // The top", " ", ...imports]), 4)).toEqual({ from: 1, to: 5, left: 9 });
  });

  it("is the whole file when that is hardly longer, or when nothing in it changed", () => {
    expect(shortView(rows(rest.slice(0, 7)), 4)).toEqual({ from: 0, to: 7, left: 0 });
    expect(shortView(rows(Array.from({ length: 30 }, () => " same")), 4)).toEqual({ from: 0, to: 30, left: 0 });
  });

  it("never ends on the bar between two changes", () => {
    const two: Row[] = unifiedRows(TWO_HUNKS);
    const part = shortView(two, 5);
    expect(two[part.to - 1]!.kind).toBe("line");
    expect(part.left).toBeGreaterThan(0);
  });
});
