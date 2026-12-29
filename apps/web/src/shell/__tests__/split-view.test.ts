import { describe, expect, it } from "vitest";
import { clampSplitWidth } from "../split-view";

describe("the editor's split", () => {
  it("keeps the panel at its minimum and leaves the main view its share", () => {
    expect(clampSplitWidth(200, 1200, 360, 320)).toBe(360);
    expect(clampSplitWidth(1100, 1200, 360, 320)).toBe(879);
    expect(clampSplitWidth(600, 1200, 360, 320)).toBe(600);
  });
});
