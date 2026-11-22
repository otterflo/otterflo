import { describe, expect, it, vi } from "vitest";
import { event, fullTree } from "@/test/fixtures";
import { createTreeStore } from "../tree-store";
import { pathOf } from "../tree-state";

describe("tree store", () => {
  it("notifies subscribers when the tree changes, and only then", () => {
    const store = createTreeStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    store.load(fullTree());
    expect(listener).toHaveBeenCalledTimes(1);

    store.applyEvent(event({ seq: 11, nodeId: "n", kind: "create", name: "n.md" }));
    expect(listener).toHaveBeenCalledTimes(2);
    expect(pathOf(store.getState(), "n")).toBe("/Marketing/n.md");

    // Already applied: same state, no notification.
    store.applyEvent(event({ seq: 11, nodeId: "n", kind: "create", name: "n.md" }));
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    store.reset();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(store.getState().loaded).toBe(false);
  });

  it("gives a new snapshot per change, so React re-renders", () => {
    const store = createTreeStore();
    store.load(fullTree());
    const first = store.getState();
    store.applyEvents([event({ seq: 11, nodeId: "a", kind: "create" }), event({ seq: 12, nodeId: "b", kind: "create" })]);
    expect(store.getState()).not.toBe(first);
    expect(store.getState().cursor).toBe("12");
  });
});
