import { describe, expect, it } from "vitest";
import { insertDictation } from "../insert-text";

/* A transcript at the composer's caret: spaces where words would run together, none where they wouldn't. */

describe("insertDictation", () => {
  it("fills an empty field", () => {
    expect(insertDictation("", 0, 0, "  Draft the launch email  ")).toEqual({ value: "Draft the launch email", caret: 22 });
  });

  it("adds a space before when it follows a word, and none after a space", () => {
    expect(insertDictation("Ask Sam", 7, 7, "about pricing")).toEqual({ value: "Ask Sam about pricing", caret: 21 });
    expect(insertDictation("Ask Sam ", 8, 8, "about pricing")).toEqual({ value: "Ask Sam about pricing", caret: 21 });
  });

  it("adds a space after when a word follows", () => {
    expect(insertDictation("Ask about pricing", 0, 0, "Please")).toEqual({ value: "Please Ask about pricing", caret: 7 });
    expect(insertDictation("Ask Sam pricing", 8, 8, "about")).toEqual({ value: "Ask Sam about pricing", caret: 14 });
  });

  it("replaces the selection", () => {
    expect(insertDictation("Ask Sam about pricing", 4, 7, "Dana")).toEqual({ value: "Ask Dana about pricing", caret: 8 });
    // A selection made backward is the same selection.
    expect(insertDictation("Ask Sam about pricing", 7, 4, "Dana")).toEqual({ value: "Ask Dana about pricing", caret: 8 });
  });

  it("joins punctuation without a space", () => {
    expect(insertDictation("Thanks", 6, 6, ", Alex.")).toEqual({ value: "Thanks, Alex.", caret: 13 });
    expect(insertDictation("Thanks (", 8, 8, "Alex")).toEqual({ value: "Thanks (Alex", caret: 12 });
  });

  it("keeps a new line before it", () => {
    expect(insertDictation("Notes:\n", 7, 7, "first point")).toEqual({ value: "Notes:\nfirst point", caret: 18 });
  });

  it("leaves the text alone for an empty transcript", () => {
    expect(insertDictation("Ask Sam", 3, 3, "   ")).toEqual({ value: "Ask Sam", caret: 3 });
  });

  it("puts out-of-range carets at the ends", () => {
    expect(insertDictation("Ask", 99, 99, "Sam")).toEqual({ value: "Ask Sam", caret: 7 });
    expect(insertDictation("Sam", -4, -4, "Ask")).toEqual({ value: "Ask Sam", caret: 4 });
  });
});
