import { describe, expect, it } from "vitest";
import { clampFilePanelWidth, layoutFrom, layoutPatch, sidePanelFrom } from "../ui-settings";

describe("UI settings' side panel part", () => {
  it("reads the order and collapsed sections from the API's document", () => {
    expect(
      sidePanelFrom({
        sidePanel: { order: ["chats", "favorites"], collapsed: ["shared"] },
        layout: { chatSide: "center", filePanelWidth: null },
        updatedAt: null,
      }),
    ).toEqual({ order: ["chats", "favorites"], collapsed: ["shared"] });
  });

  it("drops ids that don't fit and repeats", () => {
    expect(sidePanelFrom({ sidePanel: { order: ["chats", "chats", "Bad id", 3], collapsed: [] } })).toEqual({ order: ["chats"], collapsed: [] });
  });

  it("has nothing for a document without the side panel, or no document", () => {
    expect(sidePanelFrom({ layout: { chatSide: "right" } })).toBeNull();
    expect(sidePanelFrom(undefined)).toBeNull();
    expect(sidePanelFrom({ sidePanel: { order: "chats" } })).toBeNull();
  });
});

describe("UI settings' layout part", () => {
  it("reads the chat's side and the file panel's width", () => {
    expect(layoutFrom({ layout: { chatSide: "right", filePanelWidth: 560 } })).toEqual({ chatSide: "right", filePanelWidth: 560 });
    expect(layoutFrom({ layout: { chatSide: "center", filePanelWidth: null } })).toEqual({ chatSide: "center", filePanelWidth: null });
  });

  it("reads fields that don't fit as unset", () => {
    expect(layoutFrom({ layout: { chatSide: "left", filePanelWidth: 239 } })).toEqual({ chatSide: null, filePanelWidth: null });
    expect(layoutFrom({ layout: { filePanelWidth: 480.5 } })).toEqual({ chatSide: null, filePanelWidth: null });
    expect(layoutFrom({ layout: { filePanelWidth: "480" } })).toEqual({ chatSide: null, filePanelWidth: null });
  });

  it("has nothing for a document without a layout", () => {
    expect(layoutFrom({ sidePanel: { order: [], collapsed: [] } })).toBeNull();
    expect(layoutFrom(null)).toBeNull();
  });

  it("changes only the fields it names (the API merges the rest)", () => {
    expect(layoutPatch({ chatSide: "right" })).toEqual({ layout: { chatSide: "right" } });
    expect(layoutPatch({ filePanelWidth: null })).toEqual({ layout: { filePanelWidth: null } });
  });

  it("keeps a width the API takes: whole pixels from 240 to 1600", () => {
    expect(clampFilePanelWidth(500.4)).toBe(500);
    expect(clampFilePanelWidth(100)).toBe(240);
    expect(clampFilePanelWidth(4000)).toBe(1600);
  });
});
