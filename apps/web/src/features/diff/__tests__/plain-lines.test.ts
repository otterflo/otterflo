import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { smallDom } from "@/test/small-dom";
import { PlainLines } from "../rows";

/* A whole file to read: its lines and their numbers. */

function show(text: string, added?: number[], path = "api.ts") {
  const group = smallDom(renderToStaticMarkup(createElement(PlainLines, { label: "api.ts on main", path, text, added }))).querySelector("[role=group]")!;
  const pieces = group.children.filter((child) => typeof child !== "string");
  const lines = pieces.flatMap((piece) => piece.children).filter((child) => typeof child !== "string");
  return {
    label: group.getAttribute("aria-label"),
    // An empty line holds a space, so it stays one when it is copied.
    lines: lines.map((line) => line.textContent.trimEnd()),
    marked: lines.filter((line) => line.getAttribute("class")?.includes("var(--success)")).map((line) => line.textContent),
    colored: group.querySelectorAll("span").filter((span) => span.getAttribute("class")?.includes("text-code-keyword")).map((span) => span.textContent),
    pieces: pieces.map((piece) => ({ lines: piece.children.length, style: piece.getAttribute("style") ?? "" })),
  };
}

describe("a whole file", () => {
  it("has every line with its number, and an edge at those a branch added", () => {
    const { label, lines, marked } = show("const a = 1;\n\nexport { a };\n", [3]);
    expect(label).toBe("api.ts on main");
    expect(lines).toEqual(["1const a = 1;", "2", "3export { a };"]);
    expect(marked).toEqual(["3export { a };"]);
  });

  it("has the same lines whether or not the last one ends, and however lines end", () => {
    expect(show("a\nb").lines).toEqual(["1a", "2b"]);
    expect(show("a\r\nb\r\n").lines).toEqual(["1a", "2b"]);
    expect(show("a\n\n").lines).toEqual(["1a", "2"]);
  });

  it("colors a language's words in code, never in prose", () => {
    expect(show("export const a = 1;").colored).toEqual(["export", "const"]);
    expect(show("What people use in this app", undefined, "docs/README.md").colored).toEqual([]);
  });

  it("draws only the start of a long one, and keeps the room of the rest", () => {
    const { lines, pieces } = show(Array.from({ length: 20_000 }, (_, index) => `line ${index + 1}`).join("\n"));
    expect(lines).toHaveLength(200);
    expect(pieces).toHaveLength(100);
    expect(pieces[1]).toEqual({ lines: 0, style: expect.stringContaining("200 *") });
  });
});
