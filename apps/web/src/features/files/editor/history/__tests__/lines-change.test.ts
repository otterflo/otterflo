import { gaps } from "@otterflo/diff";
import { describe, expect, it } from "vitest";
import { linesChange } from "../lines-change";

const text = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => `line ${from + index}`);
const shown = (before: string[], after: string[]) =>
  linesChange(before.join("\n"), after.join("\n"), "/notes.txt")?.file.hunks.map(({ lines }) => lines.map(({ kind, oldLine, newLine, text: line }) => `${kind === "add" ? "+" : kind === "del" ? "-" : " "}${oldLine ?? ""}/${newLine ?? ""} ${line}`));

describe("a change to a text, line by line", () => {
  it("has three lines around what changed, with the numbers of both versions", () => {
    const before = text(1, 12);
    const after = [...text(1, 5), "line six", "line six and a half", ...text(7, 12)];
    expect(shown(before, after)).toEqual([
      [" 3/3 line 3", " 4/4 line 4", " 5/5 line 5", "-6/ line 6", "+/6 line six", "+/7 line six and a half", " 7/8 line 7", " 8/9 line 8", " 9/10 line 9"],
    ]);
  });

  it("makes one part of two places with few lines between them, and two of places far apart", () => {
    const before = text(1, 40);
    const near = before.map((line, index) => (index === 9 || index === 16 ? `${line}!` : line));
    const far = before.map((line, index) => (index === 9 || index === 17 ? `${line}!` : line));
    expect(linesChange(before.join("\n"), near.join("\n"), "/a.txt")!.file.hunks).toHaveLength(1);
    expect(linesChange(before.join("\n"), far.join("\n"), "/a.txt")!.file.hunks.map(({ oldStart, oldLines, newStart, newLines }) => [oldStart, oldLines, newStart, newLines])).toEqual([
      [7, 7, 7, 7],
      [15, 7, 15, 7],
    ]);
  });

  it("holds at both ends of a file", () => {
    expect(shown(["a", "b"], ["new", "a", "b"])).toEqual([["+/1 new", " 1/2 a", " 2/3 b"]]);
    expect(shown(["a", "b"], ["a"])).toEqual([[" 1/1 a", "-2/ b"]]);
    expect(shown([], ["a", "b"])).toEqual([["+/1 a", "+/2 b"]]);
    expect(shown(["a"], [])).toEqual([["-1/ a"]]);
  });

  it("counts what came and what went", () => {
    const { file } = linesChange("a\nb\nc", "a\nB\nc\nd", "/a.txt")!;
    expect([file.additions, file.deletions]).toEqual([2, 1]);
  });

  it("is nothing when only the lines' ends differ", () => {
    expect(linesChange("a\r\nb\r\n", "a\nb", "/a.txt")).toBeNull();
  });

  it("knows what is hidden between two parts, for asking for it", () => {
    const before = text(1, 60);
    const after = before.map((line, index) => (index === 9 || index === 39 ? `${line}!` : line));
    const { file, lines } = linesChange(before.join("\n"), after.join("\n"), "/a.txt")!;
    expect(gaps(file).map(({ from, to }) => [from, to])).toEqual([
      [1, 6],
      [14, 36],
      [44, Infinity],
    ]);
    expect(lines).toHaveLength(60);
  });
});
