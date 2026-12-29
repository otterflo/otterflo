// The UI kit's roving focus (packages/ui/src/lib/roving.ts), which the version history and the list
// of open files use.
import { moveRovingFocus, rovingIndex, rowOver } from "@otterflo/ui/lib/roving";
import { describe, expect, it, vi } from "vitest";

describe("rovingIndex", () => {
  it("steps through a list with the up and down arrows, without wrapping", () => {
    expect(rovingIndex("ArrowDown", 0, 3)).toBe(1);
    expect(rovingIndex("ArrowDown", 2, 3)).toBe(2);
    expect(rovingIndex("ArrowUp", 0, 3)).toBe(0);
    expect(rovingIndex("ArrowLeft", 1, 3)).toBeNull();
  });

  it("steps through a tab bar with left and right, wrapping round", () => {
    const tabs = { orientation: "horizontal" as const, wrap: true };
    expect(rovingIndex("ArrowRight", 2, 3, tabs)).toBe(0);
    expect(rovingIndex("ArrowLeft", 0, 3, tabs)).toBe(2);
    expect(rovingIndex("ArrowDown", 0, 3, tabs)).toBeNull();
  });

  it("jumps to the ends with Home and End, and starts at an end when nothing has focus", () => {
    expect(rovingIndex("Home", 2, 3)).toBe(0);
    expect(rovingIndex("End", 0, 3)).toBe(2);
    expect(rovingIndex("ArrowDown", -1, 3)).toBe(0);
    expect(rovingIndex("ArrowUp", -1, 3)).toBe(2);
    expect(rovingIndex("ArrowDown", 0, 0)).toBeNull();
  });
});

describe("rowOver", () => {
  const key = (name: string, modifiers: Partial<KeyboardEvent> = {}) => ({ key: name, altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, ...modifiers });
  const ids = ["plan", "notes", "budget"];

  it("is the row whose place a row takes with ⌥ and an arrow", () => {
    expect(rowOver(ids, "notes", key("ArrowUp"))).toBe("plan");
    expect(rowOver(ids, "notes", key("ArrowDown"))).toBe("budget");
  });

  it("is nothing at the ends, for a row that has gone, and for every other key", () => {
    expect(rowOver(ids, "plan", key("ArrowUp"))).toBeNull();
    expect(rowOver(ids, "budget", key("ArrowDown"))).toBeNull();
    expect(rowOver(ids, "gone", key("ArrowDown"))).toBeNull();
    expect(rowOver(ids, "notes", key("ArrowDown", { altKey: false }))).toBeNull();
    expect(rowOver(ids, "notes", key("ArrowDown", { shiftKey: true }))).toBeNull();
    expect(rowOver(ids, "notes", key("Enter"))).toBeNull();
  });
});

describe("moveRovingFocus", () => {
  function list(count: number, focused: number) {
    const items = Array.from({ length: count }, () => ({ focus: vi.fn(), scrollIntoView: vi.fn(), contains: () => false }));
    const container = { querySelectorAll: () => items, ownerDocument: { activeElement: items[focused] } };
    return { items, container: container as unknown as HTMLElement };
  }
  const key = (name: string, modifiers: Partial<KeyboardEvent> = {}) => ({
    key: name,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...modifiers,
  });

  it("focuses the next item, and says it handled the key", () => {
    const { items, container } = list(3, 0);
    expect(moveRovingFocus(container, "[data-slot=version-row]", key("ArrowDown"))).toBe(true);
    expect(items[1]!.focus).toHaveBeenCalled();
    expect(items[1]!.scrollIntoView).toHaveBeenCalled();
  });

  it("leaves keys with modifiers, and other keys, alone", () => {
    const { items, container } = list(3, 0);
    expect(moveRovingFocus(container, "x", key("ArrowDown", { metaKey: true }))).toBe(false);
    expect(moveRovingFocus(container, "x", key("Enter"))).toBe(false);
    for (const item of items) expect(item.focus).not.toHaveBeenCalled();
  });
});
