import { describe, expect, it } from "vitest";
import { longestRun, passageWords, pieceRange } from "../passage";

describe("the cited passage in the preview", () => {
  it("finds the passage's words in the page's, in order", () => {
    const page = passageWords("Fernway launch plan. Owner: Alex Morgan. Launch day, when we tell the world, is Dec 25. Everything below is aimed at that day.");
    const passage = passageWords("…Launch day, when we tell the world, is Dec 25. Everything below…");
    expect(longestRun(page, passage)).toEqual({ start: 6, length: 12 });
  });

  it("finds nothing when too little of it is there", () => {
    const page = passageWords("Launch day is Dec 25.");
    expect(longestRun(page, passageWords("The budget was approved by the board"))).toBeNull();
    expect(longestRun([], passageWords("anything"))).toBeNull();
  });

  it("finds it across the page's markup: a table's cells, emphasis, links", () => {
    // The text nodes of <h1>Fernway launch plan</h1><p>Launch day, when we tell the world, is <strong>Dec 25</strong>.</p>
    // and a table row <td>Dec 25</td><td>Launch day. Announcement on the <a>blog</a></td><td>Everyone</td>.
    const pieces = ["Fernway launch plan", "Launch day, when we tell the world, is ", "Dec 25", ".", "Dec 25", "Launch day. Announcement on the ", "blog", "Everyone"];
    expect(pieceRange(pieces, "Launch day, when we tell the world, is Dec 25.")).toEqual({ start: { piece: 1, offset: 0 }, end: { piece: 2, offset: 6 } });
    expect(pieceRange(pieces, "Dec 25 · Launch day. Announcement on the blog · Everyone")).toEqual({ start: { piece: 4, offset: 0 }, end: { piece: 7, offset: 8 } });
    expect(pieceRange(pieces, "Nothing like this is on the page")).toBeNull();
  });
});
