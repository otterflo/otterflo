import { describe, expect, it } from "vitest";
import { typedLines } from "../typed-lines";

const lines = (typed: string) => typedLines(typed).text.split("\n");

describe("lines typed one under the other", () => {
  it("stay lines of their own, each with its number", () => {
    const { text, lineOf } = typedLines("We write short sentences.\nWe never promise a day.\n\nAsk first.");
    expect(text.split("\n")).toEqual(["We write short sentences.", "", "We never promise a day.", "", "Ask first."]);
    expect(lineOf).toEqual([1, 2, 2, 3, 4]);
  });

  it("go on where an editor broke a long one", () => {
    const wrapped = "Nothing goes out to more than ten people before one of us has read\nit from the first word to the last.";
    expect(lines(wrapped)).toEqual(wrapped.split("\n"));
    expect(lines("Nothing goes out to more than ten people before one of us has read it.\nAsk first.")).toHaveLength(3);
  });

  it("leaves lists, tables, quotes, headings and code as they are", () => {
    for (const text of ["- one\n- two\n  goes on", "1. one\n2. two", "| a | b |\n| - | - |\n| 1 | 2 |", "> said\n> twice", "# How\n## We\nwork", "```\na\nb\n```", "    a\n    b"]) expect(lines(text)).toEqual(text.split("\n"));
  });

  it("parts words again after a list and after code", () => {
    expect(lines("- one\n\nWe ask.\nWe wait.")).toEqual(["- one", "", "We ask.", "", "We wait."]);
    expect(lines("```\na\n```\nWe ask.\nWe wait.")).toEqual(["```", "a", "```", "We ask.", "", "We wait."]);
  });

  it("takes line ends of every kind, and nothing at all", () => {
    expect(lines("We ask.\r\nWe wait.")).toEqual(["We ask.", "", "We wait."]);
    expect(typedLines("")).toEqual({ text: "", lineOf: [1] });
  });
});
