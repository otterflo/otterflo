import { describe, expect, it } from "vitest";
import { FilesStore } from "../files-store";
import { activateTab, closeOtherTabs, closeTab, emptyTabs, moveTab, openTab, otherTabs, parseTabs, retainTabs, tabHints, tabsToTheRight } from "../tabs";

describe("file tabs", () => {
  it("open after the active tab and take focus", () => {
    let state = openTab(emptyTabs, "a");
    state = openTab(state, "b");
    state = activateTab(state, "a");
    state = openTab(state, "c");
    expect(state).toEqual({ tabs: ["a", "c", "b"], active: "c" });
  });

  it("reuse an open tab", () => {
    const state = openTab(openTab(openTab(emptyTabs, "a"), "b"), "a");
    expect(state).toEqual({ tabs: ["a", "b"], active: "a" });
  });

  it("open behind the active tab when asked", () => {
    const state = openTab(openTab(emptyTabs, "a"), "b", { background: true });
    expect(state).toEqual({ tabs: ["a", "b"], active: "a" });
    // With nothing open, a background tab still becomes the active one.
    expect(openTab(emptyTabs, "a", { background: true }).active).toBe("a");
  });

  it("hand focus to the right neighbor on close, else the left one", () => {
    const state = { tabs: ["a", "b", "c"], active: "b" };
    expect(closeTab(state, "b")).toEqual({ tabs: ["a", "c"], active: "c" });
    expect(closeTab({ tabs: ["a", "b"], active: "b" }, "b")).toEqual({ tabs: ["a"], active: "a" });
    expect(closeTab({ tabs: ["a"], active: "a" }, "a")).toEqual({ tabs: [], active: null });
    expect(closeTab(state, "a")).toEqual({ tabs: ["b", "c"], active: "b" });
    expect(closeTab(state, "zz")).toBe(state);
  });

  it("close the others, reorder, and drop files that are gone", () => {
    const state = { tabs: ["a", "b", "c"], active: "a" };
    expect(closeOtherTabs(state, "b")).toEqual({ tabs: ["b"], active: "b" });
    expect(moveTab(state, "a", 2).tabs).toEqual(["b", "c", "a"]);
    expect(retainTabs(state, (id) => id !== "a")).toEqual({ tabs: ["b", "c"], active: "b" });
    expect(retainTabs(state, () => true)).toBe(state);
  });

  it("read stored tabs defensively", () => {
    expect(parseTabs({ tabs: ["a", "a", 3, "b"], active: "b" })).toEqual({ tabs: ["a", "b"], active: "b" });
    expect(parseTabs({ tabs: ["a"], active: "gone" })).toEqual({ tabs: ["a"], active: "a" });
    expect(parseTabs("nonsense")).toEqual(emptyTabs);
  });
});

describe("the files store", () => {
  it("selects what it opens and reveals its folders", () => {
    const store = new FilesStore("ws-tabs");
    store.openFile("plan", { reveal: ["m", "m-launch"] });
    const state = store.getSnapshot();
    expect(state.tabs.active).toBe("plan");
    expect(state.selectedId).toBe("plan");
    expect([...state.expanded]).toEqual(["m", "m-launch"]);
  });

  it("forgets a closed file's draft and mode", () => {
    const store = new FilesStore("ws-close");
    store.openFile("plan");
    store.setDraft("plan", { text: "x", baseVersion: 3 });
    store.setMode("plan", "edit");
    store.closeFile("plan");
    const state = store.getSnapshot();
    expect(state.drafts).toEqual({});
    expect(state.modes).toEqual({});
    expect(state.tabs).toEqual({ tabs: [], active: null });
  });

  it("drops tabs, selection, edits and open folders for deleted files", () => {
    const store = new FilesStore("ws-prune");
    store.openFile("a");
    store.openFile("b");
    store.expand(["m", "gone"]);
    store.startEdit({ mode: "rename", nodeId: "b" });
    store.prune((id) => id !== "b" && id !== "gone");
    const state = store.getSnapshot();
    expect(state.tabs).toEqual({ tabs: ["a"], active: "a" });
    expect(state.selectedId).toBe("a");
    expect(state.edit).toBeNull();
    expect([...state.expanded]).toEqual(["m"]);
  });

  it("drops a deleted file's unsaved draft and mode, so leaving the page doesn't ask", () => {
    const store = new FilesStore("ws-prune-drafts");
    store.openFile("a");
    store.openFile("b");
    store.setDraft("a", { text: "kept", baseVersion: 2 });
    store.setDraft("b", { text: "lost with the file", baseVersion: 4 });
    store.setMode("b", "edit");
    store.prune((id) => id !== "b");
    const state = store.getSnapshot();
    expect(state.drafts).toEqual({ a: { text: "kept", baseVersion: 2 } });
    expect(state.modes).toEqual({});
    // What the editor panel's beforeunload guard reads.
    store.prune((id) => id !== "a" && id !== "b");
    expect(Object.keys(store.getSnapshot().drafts)).toHaveLength(0);
  });

  it("leaves the state alone when nothing is gone", () => {
    const store = new FilesStore("ws-prune-none");
    store.openFile("a");
    store.setDraft("a", { text: "x", baseVersion: 1 });
    const before = store.getSnapshot();
    store.prune(() => true);
    expect(store.getSnapshot()).toBe(before);
  });

  it("gives the cursor to a file that was just made, once, and to no other", () => {
    const store = new FilesStore("ws-made");
    store.made("new");
    store.openFile("new");
    expect(store.takeMade("old")).toBe(false);
    expect(store.takeMade("new")).toBe(true);
    expect(store.takeMade("new")).toBe(false);
    // Something else came into view before its editor did.
    store.made("newer");
    store.openFile("newer");
    store.openFile("old");
    store.activate("newer");
    expect(store.takeMade("newer")).toBe(false);
  });

  it("opens the folder a new file goes into", () => {
    const store = new FilesStore("ws-create");
    store.startEdit({ mode: "create", parentId: "m", kind: "file" });
    expect(store.getSnapshot().expanded.has("m")).toBe(true);
  });
});

describe("a file tab's menu", () => {
  const state = { tabs: ["a", "b", "c", "d"], active: "b" };

  it("closes the others: every tab but this one", () => {
    expect(otherTabs(state, "c")).toEqual(["a", "b", "d"]);
    expect(otherTabs({ tabs: ["a"], active: "a" }, "a")).toEqual([]);
    expect(otherTabs(state, "x")).toEqual([]);
  });

  it("closes to the right: the tabs after this one, none after the last", () => {
    expect(tabsToTheRight(state, "b")).toEqual(["c", "d"]);
    expect(tabsToTheRight(state, "d")).toEqual([]);
    expect(tabsToTheRight(state, "x")).toEqual([]);
  });

  it("leaves this tab in view once the others close, one by one, through the store", () => {
    const store = new FilesStore("ws-tab-menu");
    for (const id of state.tabs) store.openFile(id);
    store.activate("a");
    for (const id of tabsToTheRight(store.getSnapshot().tabs, "b")) store.closeFile(id);
    expect(store.getSnapshot().tabs).toEqual({ tabs: ["a", "b"], active: "a" });
    store.activate("a");
    for (const id of otherTabs(store.getSnapshot().tabs, "b")) store.closeFile(id);
    expect(store.getSnapshot().tabs).toEqual({ tabs: ["b"], active: "b" });
  });
});

describe("tabs with the same name", () => {
  it("name the nearest folder that tells them apart", () => {
    const hints = tabHints([
      { id: "g", label: "mark.svg", folders: ["logos", "brand", "Company", "General"] },
      { id: "c", label: "mark.svg", folders: ["logos", "brand", "Coppervale"] },
      { id: "x", label: "brief.md", folders: ["docs", "Fernway"] },
    ]);
    expect(hints.get("g")).toBe("Company");
    expect(hints.get("c")).toBe("Coppervale");
    expect(hints.has("x")).toBe(false);
  });

  it("names the parent when the parents differ", () => {
    const hints = tabHints([
      { id: "a", label: "notes.md", folders: ["docs", "Fernway"] },
      { id: "b", label: "notes.md", folders: ["reports", "Fernway"] },
    ]);
    expect([hints.get("a"), hints.get("b")]).toEqual(["docs", "reports"]);
  });
});
