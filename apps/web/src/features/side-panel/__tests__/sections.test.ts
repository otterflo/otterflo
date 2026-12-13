import { describe, expect, it } from "vitest";
import { DEFAULT_SECTION_ORDER, dropBefore, isSectionId, moveBefore, moveBy, resolveOrder, setCollapsed } from "../sections";

/* The side panel's sections: their order and collapsed state, per person (contracts/side-panel.md). */

describe("side panel sections", () => {
  it("shows the default order until the person moves something", () => {
    expect(resolveOrder([], DEFAULT_SECTION_ORDER)).toEqual(["chats", "favorites", "teamspaces", "shared", "private"]);
  });

  it("keeps Chats at the bottom when a person saved it there", () => {
    const saved = ["favorites", "teamspaces", "shared", "private", "chats"];
    expect(resolveOrder(saved, DEFAULT_SECTION_ORDER)).toEqual(saved);
  });

  it("keeps the person's order and skips ids this app doesn't know", () => {
    expect(resolveOrder(["chats", "later-thing", "private", "teamspaces", "favorites", "shared"], DEFAULT_SECTION_ORDER)).toEqual([
      "chats",
      "private",
      "teamspaces",
      "favorites",
      "shared",
    ]);
  });

  it("puts a section the saved order doesn't name after its default neighbor", () => {
    // Saved before "shared" existed: it goes after teamspaces, as by default.
    expect(resolveOrder(["chats", "teamspaces", "favorites", "private"], DEFAULT_SECTION_ORDER)).toEqual([
      "chats",
      "teamspaces",
      "shared",
      "favorites",
      "private",
    ]);
    // Nothing before it is named: first.
    expect(resolveOrder(["chats"], ["favorites", "chats"])).toEqual(["favorites", "chats"]);
  });

  it("moves up and down among the sections on screen, keeping hidden ones where they are", () => {
    const order = ["favorites", "teamspaces", "shared", "private", "chats"];
    // Favorites and Shared with you are hidden: Private moves up past Teamspaces.
    const visible = ["teamspaces", "private", "chats"];
    expect(moveBy(order, visible, "private", -1)).toEqual(["favorites", "private", "teamspaces", "shared", "chats"]);
    expect(moveBy(order, visible, "teamspaces", 1)).toEqual(["favorites", "private", "teamspaces", "shared", "chats"]);
    // The ends don't move.
    expect(moveBy(order, visible, "teamspaces", -1)).toEqual(order);
    expect(moveBy(order, visible, "chats", 1)).toEqual(order);
  });

  it("drops a dragged section before another, or last", () => {
    expect(moveBefore(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(moveBefore(["a", "b", "c"], "a", null)).toEqual(["b", "c", "a"]);
    expect(moveBefore(["a", "b", "c"], "b", "b")).toEqual(["a", "b", "c"]);
  });

  it("finds where a drag lands from the pointer", () => {
    const rects = [
      { id: "a", top: 0, height: 100 },
      { id: "b", top: 100, height: 40 },
    ];
    expect(dropBefore(rects, 10)).toBe("a");
    expect(dropBefore(rects, 60)).toBe("b");
    expect(dropBefore(rects, 130)).toBeNull();
  });

  it("collapses and opens a section", () => {
    expect(setCollapsed([], "chats", true)).toEqual(["chats"]);
    expect(setCollapsed(["chats", "private"], "chats", false)).toEqual(["private"]);
    expect(setCollapsed(["chats"], "chats", true)).toEqual(["chats"]);
  });

  it("takes only ids the API keeps", () => {
    expect(isSectionId("shared")).toBe(true);
    expect(isSectionId("team-plugins2")).toBe(true);
    expect(isSectionId("Shared")).toBe(false);
    expect(isSectionId("2shared")).toBe(false);
    expect(isSectionId("a".repeat(41))).toBe(false);
  });
});
