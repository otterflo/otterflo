import { describe, expect, it } from "vitest";
import {
  artboardChange,
  artboardName,
  changeLine,
  changesText,
  headingAbove,
  headingText,
  layerAt,
  listText,
  pageChange,
  sheetChange,
  sheetPlace,
  textChange,
} from "../change-lines";

/*
 * The review card's second line (First Light, "File review" and the split views): what an agent
 * changed, counted as the Keep bar counts it, and where.
 */

const BRIEF = [
  "# Launch brief",
  "",
  "A holiday collection of stoneware and linen for long dinners at home.",
  "",
  "## The collection",
  "",
  "Lead with the dinner set in Oat, then show the rest of the table.",
  "",
  "## Shipping deadline",
  "",
  "Order by December 19 for delivery by Christmas Eve.",
  "",
  "## Launch schedule",
  "",
  "- Dec 14: Confirm the shipping cutoff with Sam",
].join("\n");

describe("the line", () => {
  it("counts changes, then says where", () => {
    expect(changesText(1)).toBe("1 change");
    expect(changesText(3)).toBe("3 changes");
    expect(changeLine("page", { created: false, count: 1, where: "Shipping deadline" })).toBe("1 change · Shipping deadline");
    expect(changeLine("sheet", { created: false, count: 3, where: "Column E" })).toBe("3 changes · Column E");
    expect(changeLine("page", { created: false, count: 2, where: null })).toBe("2 changes");
  });

  it("says what the agent made, and where it is: a task by its key", () => {
    const made = { created: true, count: 0, where: null };
    expect(changeLine("task", made, "HC-32")).toBe("New task · HC-32");
    expect(changeLine("page", made, "Hearth & Co. / Holiday drop")).toBe("New page · Hearth & Co. / Holiday drop");
    expect(changeLine("sheet", made, null)).toBe("New sheet");
    expect(changeLine("artboard", made, "Launch post")).toBe("New artboard · Launch post");
    // A task the agent changed: its changes, and its key.
    expect(changeLine("task", { created: false, count: 2, where: "Description" }, "HC-32")).toBe("2 changes · HC-32");
  });

  it("lists as people write: no comma before the last", () => {
    expect(listText(["E"])).toBe("E");
    expect(listText(["D", "E"])).toBe("D and E");
    expect(listText(["B", "D", "E"])).toBe("B, D and E");
  });
});

describe("a page", () => {
  it("counts the changed passages and names the heading above the first", () => {
    const after = BRIEF.replace("December 19", "December 17");
    expect(pageChange(BRIEF, after)).toEqual({ created: false, count: 1, where: "Shipping deadline" });
    const two = after.replace("in Oat", "in Moss");
    expect(pageChange(BRIEF, two)).toEqual({ created: false, count: 2, where: "The collection" });
  });

  it("leaves out a heading that only repeats the page's name, and says nothing above the first heading", () => {
    const after = BRIEF.replace("long dinners", "long winter dinners");
    expect(pageChange(BRIEF, after, "Launch brief")).toEqual({ created: false, count: 1, where: null });
    expect(pageChange(BRIEF, after)).toEqual({ created: false, count: 1, where: "Launch brief" });
    expect(pageChange("Intro\n\n## Later\n", "Intro, changed\n\n## Later\n")).toEqual({ created: false, count: 1, where: null });
  });

  it("names a heading the change is on", () => {
    expect(pageChange(BRIEF, BRIEF.replace("## Launch schedule", "## Launch plan")).where).toBe("Launch plan");
  });

  it("is new when there was no version before the agent's", () => {
    expect(pageChange(null, BRIEF)).toEqual({ created: true, count: 0, where: null });
  });

  it("counts one change when only the bytes moved", () => {
    expect(pageChange(BRIEF, BRIEF).count).toBe(1);
  });

  it("reads headings as words, never inside code or the front matter", () => {
    expect(headingText("**Shipping** [deadline](https://acme.example) `v2`")).toBe("Shipping deadline v2");
    expect(headingText("The _new_ cutoff ##")).toBe("The new cutoff ##");
    const text = ["---", "# not: a heading", "---", "## Real", "```", "# not one either", "```", "text"].join("\n");
    expect(headingAbove(text, 8)).toBe("Real");
    expect(headingAbove("## Closing hashes ##\nline", 2)).toBe("Closing hashes");
    expect(headingAbove("no headings here", 1)).toBeNull();
  });
});

describe("other text", () => {
  it("names the first changed line", () => {
    expect(textChange("a\nb\nc\n", "a\nB\nc\n")).toEqual({ created: false, count: 1, where: "Line 2" });
    expect(textChange(null, "a")).toEqual({ created: true, count: 0, where: null });
  });
});

describe("a sheet", () => {
  const HEAD = ["SKU", "Item", "Finish", "On hand", "Reorder"];
  const before = [HEAD, ["DN-01", "Dinner plate", "Oat", "16", "0"], ["PA-02", "Pasta bowl", "Moss", "24", "0"], ["SR-03", "Serving platter", "Ink", "28", "0"]];

  it("names one column by its header, and its letter when it has none", () => {
    const after = before.map((row, index) => (index === 0 ? row : [...row.slice(0, 4), String(10 + index)]));
    expect(sheetChange(before, after)).toEqual({ created: false, count: 3, where: "Reorder" });
    const bare = [["", "", "", "", ""], ...before.slice(1)];
    const bareAfter = [bare[0]!, ...after.slice(1)];
    expect(sheetChange(bare, bareAfter).where).toBe("Column E");
  });

  it("names a few columns together, by letter unless every one has a header", () => {
    expect(sheetPlace(new Set(["1:3", "2:4"]), before)).toBe("On hand and Reorder");
    expect(sheetPlace(new Set(["1:1", "1:3", "2:4"]), before)).toBe("Item, On hand and Reorder");
    expect(sheetPlace(new Set(["1:3", "2:4"]), [["SKU", "Item", "Finish", "", "Reorder"]])).toBe("Columns D and E");
    // The header itself changed: letters.
    expect(sheetPlace(new Set(["0:4", "1:4"]), before)).toBe("Column E");
  });

  it("names rows when the changes span more columns, as the table numbers them", () => {
    const after = [...before, ["LN-01", "Linen napkin", "Flax", "128", "0"], ["LN-02", "Linen napkin", "Moss", "86", "0"]];
    expect(sheetChange(before, after)).toEqual({ created: false, count: 10, where: "Rows 4 and 5" });
    expect(sheetPlace(new Set(["7:0", "7:1", "7:2", "7:3"]), before)).toBe("Row 7");
    expect(sheetPlace(new Set(["2:0", "3:1", "5:2", "9:3"]), before)).toBe("Rows 2 to 9");
    expect(sheetPlace(new Set(["0:0", "0:1", "0:2", "0:3"]), before)).toBe("Header row");
  });

  it("counts rows taken out, with nothing to name", () => {
    expect(sheetChange(before, before.slice(0, 3))).toEqual({ created: false, count: 1, where: null });
  });

  it("is new when there was no version before", () => {
    expect(sheetChange(null, before)).toEqual({ created: true, count: 0, where: null });
  });
});

describe("a design's artboard", () => {
  const BOARD = [
    '<div data-artboard data-oid="ab000001" data-name="Launch post" data-x="0" data-y="0" style="width: 1080px">',
    '  <div data-oid="fr0001" data-name="Copy" style="display: flex">',
    '    <p data-oid="tx0001" data-name="Eyebrow" style="font-size: 24px">Hearth &amp; Co.</p>',
    '    <h1 data-oid="tx0002" data-name="Headline" style="font-size: 96px">Long dinners</h1>',
    '    <p data-oid="tx0003" style="font-size: 20px">The winter collection</p>',
    "  </div>",
    '  <div data-oid="st0001" data-name="Folded star" style="width: 320px"></div>',
    "</div>",
    "",
  ].join("\n");

  it("names the changed layer", () => {
    const after = BOARD.replace("Long dinners", "Home for the holidays");
    expect(artboardChange(BOARD, after)).toEqual({ created: false, count: 1, where: "Headline" });
  });

  it("names the nearest named layer around one without a name, never a sibling", () => {
    const after = BOARD.replace("The winter collection", "The winter collection · December 15");
    expect(artboardChange(BOARD, after).where).toBe("Copy");
    expect(layerAt(BOARD, 6)).toBe("Copy");
    expect(layerAt(BOARD, 8)).toBe("Launch post");
  });

  it("counts each layer that changed once, and a layer taken out once", () => {
    const two = BOARD.replace("Long dinners", "Home").replace("font-size: 20px", "font-size: 18px");
    expect(artboardChange(BOARD, two).count).toBe(2);
    const removed = BOARD.replace('  <div data-oid="st0001" data-name="Folded star" style="width: 320px"></div>\n', "");
    expect(artboardChange(BOARD, removed)).toEqual({ created: false, count: 1, where: "Launch post" });
  });

  it("is new with its artboard's name", () => {
    expect(artboardName(BOARD)).toBe("Launch post");
    expect(artboardChange(null, BOARD)).toEqual({ created: true, count: 0, where: "Launch post" });
  });
});
