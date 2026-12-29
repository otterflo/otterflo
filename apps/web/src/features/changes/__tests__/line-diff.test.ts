import { describe, expect, it } from "vitest";
import { lineDiff, lineHunks, linesOf } from "../line-diff";
import { dice } from "./random-edits";

/* Which lines differ between two texts, as a reader sees them: a file's line ends are nothing to see. */

describe("the lines of a text", () => {
  it("ends one at every kind of line end, and starts none after the last", () => {
    expect(linesOf("one\ntwo\r\nthree\rfour")).toEqual(["one", "two", "three", "four"]);
    expect(linesOf("one\n")).toEqual(["one"]);
    expect(linesOf("one\n\n")).toEqual(["one", ""]);
    expect(linesOf("\n")).toEqual([""]);
    expect(linesOf("")).toEqual([]);
  });

  it("leaves the mark some editors put at the start of a file out of the first line", () => {
    expect(linesOf("\uFEFFone\ntwo")).toEqual(["one", "two"]);
    expect(linesOf("\uFEFF")).toEqual([]);
  });
});

describe("lines that differ", () => {
  it("says where they stand in both texts", () => {
    expect(lineHunks("a\nb\nc\nd\n", "a\nB\nc\nd\ne\n")).toEqual([
      { before: 2, removed: ["b"], after: 2, added: ["B"] },
      { before: 5, removed: [], after: 5, added: ["e"] },
    ]);
    expect(lineHunks("a\nb\nc\n", "a\nc\n")).toEqual([{ before: 2, removed: ["b"], after: 2, added: [] }]);
  });

  it("finds nothing when only the line ends, the last one or the mark at the start differ", () => {
    for (const other of ["a\r\nb\r\n", "a\nb", "\uFEFFa\nb\n", "a\rb\r"]) expect(lineHunks("a\nb\n", other), JSON.stringify(other)).toEqual([]);
  });

  it("tells a function that was put between two others from their closing brackets", () => {
    const before = "function a() {\n  one();\n}\n\nfunction c() {\n  three();\n}\n";
    const after = "function a() {\n  one();\n}\n\nfunction b() {\n  two();\n}\n\nfunction c() {\n  three();\n}\n";
    expect(lineHunks(before, after)).toEqual([{ before: 5, removed: [], after: 5, added: ["function b() {", "  two();", "}", ""] }]);
  });

  it("starts from nothing and ends with nothing", () => {
    expect(lineHunks("", "a\nb\n")).toEqual([{ before: 1, removed: [], after: 1, added: ["a", "b"] }]);
    expect(lineHunks("a\nb\n", "")).toEqual([{ before: 1, removed: ["a", "b"], after: 1, added: [] }]);
    expect(lineHunks("", "")).toEqual([]);
  });

  it("lists every line in order, what was taken out before what was put in its place", () => {
    expect(lineDiff("a\nb\nc\n", "a\nB\nc\nd\n")).toEqual([{ text: "a" }, { text: "b", mark: "removed" }, { text: "B", mark: "added" }, { text: "c" }, { text: "d", mark: "added" }]);
    expect(lineDiff("same\n", "same")).toEqual([{ text: "same" }]);
  });

  it("gives both texts back, whatever was edited", () => {
    const roll = dice(41);
    for (let run = 0; run < 2000; run++) {
      const before = Array.from({ length: roll.number(12) }, () => roll.pick(["a", "b", "c", "", "}", "d", "e"]));
      const after = [...before];
      for (let edits = roll.number(5); edits > 0; edits--) {
        const at = roll.number(after.length + 1);
        if (roll.chance(0.5)) after.splice(at, 0, roll.pick(["a", "f", "", "}"]));
        else after.splice(at, 1 + roll.number(2));
      }
      const diff = lineDiff(before.join("\n") + "\n", after.join("\n") + "\n");
      const without = (mark: string) => diff.filter((line) => line.mark !== mark).map((line) => line.text);
      expect(without("added")).toEqual(before.length === 0 ? [""] : before);
      expect(without("removed")).toEqual(after.length === 0 ? [""] : after);
    }
  });
});
