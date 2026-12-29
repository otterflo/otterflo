import { describe, expect, it } from "vitest";
import { clampSidePanelWidth, SIDE_PANEL_WIDTH, sidePanelWidth } from "../side-panel-width";

describe("the side panel's width", () => {
  it("starts at 270 and stays between 200 and 480", () => {
    expect(SIDE_PANEL_WIDTH).toEqual({ default: 270, min: 200, max: 480 });
    expect(sidePanelWidth(null)).toBe(270);
    expect(clampSidePanelWidth(320.4)).toBe(320);
    expect(clampSidePanelWidth(120)).toBe(200);
    expect(clampSidePanelWidth(900)).toBe(480);
  });

  it("is what the person dragged it to, 280 included", () => {
    expect(sidePanelWidth({ width: 346 })).toBe(346);
    expect(sidePanelWidth({ width: 280 })).toBe(280);
    expect(sidePanelWidth({ width: 5000 })).toBe(480);
  });

  it("keeps a width somebody chose in an earlier version, and not the 280 that version started with", () => {
    expect(sidePanelWidth(346)).toBe(346);
    expect(sidePanelWidth(240)).toBe(240);
    expect(sidePanelWidth(280)).toBe(270);
  });
});
