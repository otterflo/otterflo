import { describe, expect, it } from "vitest";
import { closeTab, keepTab, moveTab, openTab, parseTabs, type TabsState } from "../tabs";
import { panesOf, DEFAULT_LAYOUT } from "../workbench";
import { workbenchView } from "../home/home-tab";

const sticky: TabsState = { tabs: ["a", "b"], active: "b" };

describe("preview tabs", () => {
  it("open a single-clicked file in the one preview tab, after the active tab", () => {
    expect(openTab(sticky, "p", { preview: true })).toEqual({ tabs: ["a", "b", "p"], active: "p", preview: "p" });
  });

  it("replace the preview tab in place with the next single click", () => {
    const withPreview: TabsState = { tabs: ["p", "a"], active: "a", preview: "p" };
    expect(openTab(withPreview, "q", { preview: true })).toEqual({ tabs: ["q", "a"], active: "q", preview: "q" });
  });

  it("focus a file open as a sticky tab, and leave it sticky", () => {
    expect(openTab({ tabs: ["a", "p"], active: "p", preview: "p" }, "a", { preview: true })).toEqual({ tabs: ["a", "p"], active: "a", preview: "p" });
  });

  it("stick when the file is opened any other way (search, a link, Favorites)", () => {
    expect(openTab({ tabs: ["a", "p"], active: "a", preview: "p" }, "p")).toEqual({ tabs: ["a", "p"], active: "p" });
  });

  it("stick on a double click, Keep open or the first edit, and leave another tab alone", () => {
    const state: TabsState = { tabs: ["a", "p"], active: "p", preview: "p" };
    expect(keepTab(state, "p")).toEqual({ tabs: ["a", "p"], active: "p" });
    expect(keepTab(state, "a")).toBe(state);
  });

  it("stick when dragged", () => {
    expect(moveTab({ tabs: ["a", "p"], active: "p", preview: "p" }, "p", 0)).toEqual({ tabs: ["p", "a"], active: "p" });
  });

  it("go with their tab when it closes", () => {
    expect(closeTab({ tabs: ["a", "p"], active: "p", preview: "p" }, "p")).toEqual({ tabs: ["a"], active: "a" });
    expect(closeTab({ tabs: ["a", "p"], active: "a", preview: "p" }, "a")).toEqual({ tabs: ["p"], active: "p", preview: "p" });
  });

  it("are remembered with the tabs across a reload", () => {
    const state = openTab(sticky, "p", { preview: true });
    expect(parseTabs(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(parseTabs({ tabs: ["a"], active: "a", preview: "gone" })).toEqual({ tabs: ["a"], active: "a" });
  });
});

describe("closing everything", () => {
  it("shows the file alone when no chat tab is open, and Home's New screen when no file is either", () => {
    expect(panesOf(DEFAULT_LAYOUT, "center", true, false)).toEqual(["file"]);
    expect(panesOf(DEFAULT_LAYOUT, "center", true, true)).toEqual(["chat", "file"]);
    expect(workbenchView({ activeTab: null, chatId: undefined })).toBe("home");
  });
});
