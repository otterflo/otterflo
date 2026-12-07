import { describe, expect, it } from "vitest";
import {
  EMPTY_SELECTION,
  keepShown,
  runnableIds,
  selectableIds,
  selectAll,
  selectedInOrder,
  selectionKey,
  selectRange,
  toggleSelected,
} from "../selection";
import type { TaskSummary } from "../types";

const order = ["ENG-1", "ENG-2", "ENG-3", "ENG-4", "ENG-5"];
const ids = (selection: { ids: ReadonlySet<string> }) => [...selection.ids].sort();

describe("selecting several tasks (\"Running several at once\")", () => {
  it("X picks a task and picks it again to leave it out, moving the anchor", () => {
    const one = toggleSelected(EMPTY_SELECTION, "ENG-2");
    expect(ids(one)).toEqual(["ENG-2"]);
    expect(one.anchor).toBe("ENG-2");
    const none = toggleSelected(one, "ENG-2");
    expect(ids(none)).toEqual([]);
  });

  it("shift-click adds everything from the anchor to the task, either way", () => {
    const anchored = toggleSelected(EMPTY_SELECTION, "ENG-2");
    expect(ids(selectRange(anchored, "ENG-4", order))).toEqual(["ENG-2", "ENG-3", "ENG-4"]);
    expect(ids(selectRange(toggleSelected(EMPTY_SELECTION, "ENG-4"), "ENG-1", order))).toEqual(["ENG-1", "ENG-2", "ENG-3", "ENG-4"]);
    // It adds to what is picked, and keeps the anchor for the next range.
    const more = selectRange({ ids: new Set(["ENG-5"]), anchor: "ENG-1" }, "ENG-2", order);
    expect(ids(more)).toEqual(["ENG-1", "ENG-2", "ENG-5"]);
    expect(more.anchor).toBe("ENG-1");
  });

  it("shift-click with no anchor, or one no longer shown, picks the task alone", () => {
    expect(ids(selectRange(EMPTY_SELECTION, "ENG-3", order))).toEqual(["ENG-3"]);
    expect(ids(selectRange({ ids: new Set(), anchor: "ENG-9" }, "ENG-3", order))).toEqual(["ENG-3"]);
  });

  it("⌘A adds a whole column, and only shown tasks stay picked", () => {
    const all = selectAll(toggleSelected(EMPTY_SELECTION, "ENG-5"), ["ENG-1", "ENG-2"]);
    expect(ids(all)).toEqual(["ENG-1", "ENG-2", "ENG-5"]);
    expect(selectAll(all, [])).toBe(all);
    const kept = keepShown(all, ["ENG-1", "ENG-5"]);
    expect(ids(kept)).toEqual(["ENG-1", "ENG-5"]);
    expect(keepShown(kept, ["ENG-1", "ENG-5"])).toBe(kept);
    expect(selectedInOrder({ ids: new Set(["ENG-5", "ENG-1", "ENG-3"]), anchor: null }, order)).toEqual(["ENG-1", "ENG-3", "ENG-5"]);
  });

  it("reads the keys: X, ⌘A or Ctrl+A, Escape; never inside a field", () => {
    const key = (key: string, extra: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; target: unknown }> = {}) =>
      selectionKey({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, target: null, ...extra } as Parameters<typeof selectionKey>[0]);
    expect(key("x")).toBe("toggle");
    expect(key("a", { metaKey: true })).toBe("all");
    expect(key("a", { ctrlKey: true })).toBe("all");
    expect(key("Escape")).toBe("clear");
    expect(key("a")).toBeNull();
    expect(key("x", { metaKey: true })).toBeNull();
    expect(key("x", { altKey: true })).toBeNull();
    const field = { closest: (selector: string) => (selector.includes("input") ? {} : null) };
    expect(key("x", { target: field })).toBeNull();
  });

  it("takes tasks that read as tasks; Run all leaves out ones an agent works on", () => {
    const task = (id: string | null, extra: Partial<TaskSummary> = {}) => ({ id, error: null, running: null, ...extra }) as TaskSummary;
    const tasks = [
      task("ENG-1"),
      task("ENG-2", { running: { runId: "r", agentName: "Claude Code", startedFor: "Alex Morgan", startedAt: "2026-12-03T10:00:00Z" } }),
      task(null, { error: "No ID" }),
      task("ENG-4", { error: "The status isn't one Otterflo knows." }),
    ];
    expect(selectableIds(tasks)).toEqual(["ENG-1", "ENG-2"]);
    expect(runnableIds(tasks)).toEqual(["ENG-1"]);
  });
});
