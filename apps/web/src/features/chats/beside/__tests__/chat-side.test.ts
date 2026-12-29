import { describe, expect, it } from "vitest";
import { layoutFrom } from "@/features/side-panel/ui-settings";
import { DEFAULT_CHAT_SIDE, isChatSide, legacyChatSide, otherSide, swappedOf } from "../chat-side";

/*
 * Which side the chat sits on beside a page is `layout.chatSide` in the person's UI settings
 * (contracts/side-panel.md): `center` keeps the chat in the middle with the page at its right,
 * `right` puts the page in the middle with the chat at the right.
 */

describe("the chat's side", () => {
  it("says whether the page is at the left", () => {
    expect(swappedOf("center")).toBe(false);
    expect(swappedOf("right")).toBe(true);
  });

  it("swaps to the other side", () => {
    expect(otherSide("center")).toBe("right");
    expect(otherSide("right")).toBe("center");
  });

  it("defaults to the chat in the center", () => {
    expect(DEFAULT_CHAT_SIDE).toBe("center");
  });

  it("reads layout.chatSide from a UI settings document, and nothing else", () => {
    const sideIn = (document: unknown) => layoutFrom(document)?.chatSide ?? null;
    expect(sideIn({ sidePanel: { order: [], collapsed: [] }, layout: { chatSide: "right", filePanelWidth: null }, updatedAt: null })).toBe("right");
    expect(sideIn({ layout: { chatSide: "center" } })).toBe("center");
    expect(sideIn({ layout: { chatSide: "left" } })).toBeNull();
    expect(sideIn({ layout: {} })).toBeNull();
    expect(sideIn({})).toBeNull();
    expect(sideIn(null)).toBeNull();
    expect(sideIn("center")).toBeNull();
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
