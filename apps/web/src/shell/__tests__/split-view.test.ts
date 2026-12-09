import { describe, expect, it } from "vitest";
import { clampSidePanelWidth, clampSplitWidth, SIDE_PANEL_WIDTH } from "../split-view";

describe("the side panel's width", () => {
  it("starts at 280 and stays between 200 and 480", () => {
    expect(SIDE_PANEL_WIDTH.default).toBe(280);
    expect(clampSidePanelWidth(320.4)).toBe(320);
    expect(clampSidePanelWidth(120)).toBe(200);
    expect(clampSidePanelWidth(900)).toBe(480);
  });
});

describe("the editor's split", () => {
  it("keeps the panel at its minimum and leaves the main view its share", () => {
    expect(clampSplitWidth(200, 1200, 360, 320)).toBe(360);
    expect(clampSplitWidth(1100, 1200, 360, 320)).toBe(879);
    expect(clampSplitWidth(600, 1200, 360, 320)).toBe(600);
  });
});
