import { describe, expect, it } from "vitest";
import { BLOCKS, filterBlocks } from "../blocks";

describe("the / menu's blocks (W65)", () => {
  it("lists the thirteen blocks in the board's order", () => {
    expect(BLOCKS.map((block) => block.label)).toEqual([
      "Text",
      "Heading 1",
      "Heading 2",
      "Heading 3",
      "Bulleted list",
      "Numbered list",
      "To-do",
      "Quote",
      "Code",
      "Table",
      "Divider",
      "Callout",
      "Image",
    ]);
  });

  it("filters by name, hint and keywords", () => {
    expect(filterBlocks("head").map((block) => block.id)).toEqual(["heading1", "heading2", "heading3"]);
    expect(filterBlocks("todo").map((block) => block.id)).toEqual(["taskList"]);
    expect(filterBlocks("warning").map((block) => block.id)).toEqual(["callout"]);
    expect(filterBlocks("folder").map((block) => block.id)).toEqual(["image"]);
    expect(filterBlocks("nothing like this")).toEqual([]);
    expect(filterBlocks("")).toHaveLength(13);
  });
});
