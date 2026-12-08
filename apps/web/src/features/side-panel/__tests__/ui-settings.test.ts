import { describe, expect, it } from "vitest";
import { sidePanelFrom } from "../ui-settings";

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
