import { describe, expect, it } from "vitest";
import { chatSideFromSettings, chatSideOf, chatSidePatch, DEFAULT_CHAT_SIDE, isChatSide, legacyChatSide, otherSide, swappedOf } from "../chat-side";

/*
 * Which side the chat sits on beside a file (3T06-0, 3TJ2-0) is `layout.chatSide` in the person's
 * UI settings (contracts/side-panel.md): `center` keeps the chat in the middle with the file at the
 * right, `right` puts the file in the middle with the chat at the right.
 */

describe("the chat's side", () => {
  it("maps to the workbench's swapped flag and back", () => {
    expect(swappedOf("center")).toBe(false);
    expect(swappedOf("right")).toBe(true);
    expect(chatSideOf(false)).toBe("center");
    expect(chatSideOf(true)).toBe("right");
    for (const side of ["center", "right"] as const) expect(chatSideOf(swappedOf(side))).toBe(side);
  });

  it("swaps to the other side", () => {
    expect(otherSide("center")).toBe("right");
    expect(otherSide("right")).toBe("center");
  });

  it("defaults to the chat in the center", () => {
    expect(DEFAULT_CHAT_SIDE).toBe("center");
  });

  it("reads layout.chatSide from a UI settings document, and nothing else", () => {
    expect(chatSideFromSettings({ sidePanel: { order: [], collapsed: [] }, layout: { chatSide: "right", filePanelWidth: null }, updatedAt: null })).toBe("right");
    expect(chatSideFromSettings({ layout: { chatSide: "center" } })).toBe("center");
    expect(chatSideFromSettings({ layout: { chatSide: "left" } })).toBeNull();
    expect(chatSideFromSettings({ layout: {} })).toBeNull();
    expect(chatSideFromSettings({})).toBeNull();
    expect(chatSideFromSettings(null)).toBeNull();
    expect(chatSideFromSettings("center")).toBeNull();
  });

  it("changes only the chat's side when it saves (the API merges the rest)", () => {
    expect(chatSidePatch("right")).toEqual({ layout: { chatSide: "right" } });
  });

  it("starts from the old swapped flag on a device that never saw the setting", () => {
    expect(legacyChatSide({ swapped: true, maximized: false })).toBe("right");
    expect(legacyChatSide({ swapped: false, maximized: false })).toBe("center");
    expect(legacyChatSide(null)).toBe("center");
    expect(legacyChatSide("garbage")).toBe("center");
  });

  it("knows its two values", () => {
    expect(isChatSide("center")).toBe(true);
    expect(isChatSide("right")).toBe(true);
    expect(isChatSide("left")).toBe(false);
    expect(isChatSide(undefined)).toBe(false);
  });
});
