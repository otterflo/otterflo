import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { filesStore } from "@/features/files/files-store";
import { HOME_TAB_LIMITS, keepFileInHome, tabsToClose } from "../home-keeps";

const memory = new Map<string, string>();
beforeEach(() => {
  memory.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

let n = 0;
/** A workspace of its own for each test: the stores are one per workspace for the page. */
const workspace = () => `ws-home-${++n}`;

describe("Home keeps what you open elsewhere", () => {
  it("opens a task's file or a design as a sticky tab, the latest in view", () => {
    const ws = workspace();
    keepFileInHome(ws, "task-1");
    keepFileInHome(ws, "design-1");
    expect(filesStore(ws).getSnapshot().tabs).toEqual({ tabs: ["task-1", "design-1"], active: "design-1" });
  });

  it("adds no duplicate: an item open already just comes forward", () => {
    const ws = workspace();
    keepFileInHome(ws, "a");
    keepFileInHome(ws, "b");
    keepFileInHome(ws, "a");
    expect(filesStore(ws).getSnapshot().tabs).toEqual({ tabs: ["a", "b"], active: "a" });
  });

  it("turns a preview tab for the same item into a sticky one", () => {
    const ws = workspace();
    filesStore(ws).openFile("a", { preview: true });
    keepFileInHome(ws, "a");
    expect(filesStore(ws).getSnapshot().tabs.preview).toBeUndefined();
  });

  it("keeps at most 20 files, closing the least recently used, never one with unsaved changes", () => {
    const ws = workspace();
    const store = filesStore(ws);
    vi.spyOn(Date, "now").mockImplementation(() => 1_000 + n * 1_000_000 + store.getSnapshot().tabs.tabs.length);
    for (let index = 0; index < HOME_TAB_LIMITS.files; index += 1) keepFileInHome(ws, `f${index}`);
    store.setDraft("f0", { text: "unsaved", baseVersion: 1 });
    keepFileInHome(ws, "f-new");
    const tabs = store.getSnapshot().tabs.tabs;
    expect(tabs).toHaveLength(HOME_TAB_LIMITS.files);
    expect(tabs).toContain("f0");
    expect(tabs).not.toContain("f1");
    expect(store.getSnapshot().tabs.active).toBe("f-new");
    vi.restoreAllMocks();
  });
});

describe("closing past a cap", () => {
  it("closes the least recently used tabs first, never the one in view or one held", () => {
    const used: Record<string, number> = { a: 1, b: 5, c: 2, d: 9 };
    const state = { tabs: ["a", "b", "c", "d"], active: "a" };
    expect(tabsToClose(state, 2, (id) => used[id] ?? 0, () => false)).toEqual(["c", "b"]);
    expect(tabsToClose(state, 2, (id) => used[id] ?? 0, (id) => id === "c")).toEqual(["b", "d"]);
    expect(tabsToClose(state, 4, (id) => used[id] ?? 0, () => false)).toEqual([]);
  });
});
