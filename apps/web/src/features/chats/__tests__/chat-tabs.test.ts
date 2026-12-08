import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyTabs } from "@/features/files/tabs";
import { ChatTabsStore, chatTabsKey, closeChatTabs, isUnread, NEW_CHAT, openChatTab, openNewChatTab, parseChatTabs } from "../chat-tabs";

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

const start = { tabs: [NEW_CHAT], active: NEW_CHAT };

describe("opening a chat in a tab", () => {
  it("takes the place of an untouched New chat", () => {
    expect(openChatTab(start, "c-1")).toEqual({ tabs: ["c-1"], active: "c-1" });
  });

  it("opens a tab after the active one when the active tab is a chat", () => {
    expect(openChatTab({ tabs: ["c-1", "c-2"], active: "c-1" }, "c-3")).toEqual({ tabs: ["c-1", "c-3", "c-2"], active: "c-3" });
  });

  it("focuses the chat's tab when it's open already", () => {
    expect(openChatTab({ tabs: ["c-1", "c-2"], active: "c-2" }, "c-1")).toEqual({ tabs: ["c-1", "c-2"], active: "c-1" });
  });

  it("in the background keeps the tab in view, and keeps a New chat too", () => {
    expect(openChatTab({ tabs: ["c-1"], active: "c-1" }, "c-2", { background: true })).toEqual({ tabs: ["c-1", "c-2"], active: "c-1" });
    expect(openChatTab(start, "c-2", { background: true })).toEqual({ tabs: [NEW_CHAT, "c-2"], active: NEW_CHAT });
  });

  it("opens one New chat tab at most", () => {
    const withNew = openNewChatTab({ tabs: ["c-1"], active: "c-1" });
    expect(withNew).toEqual({ tabs: ["c-1", NEW_CHAT], active: NEW_CHAT });
    expect(openNewChatTab({ ...withNew, active: "c-1" })).toEqual(withNew);
  });
});

describe("closing chat tabs", () => {
  it("hands over to the neighbor, and closes the last one too: no tab, no chat column", () => {
    expect(closeChatTabs({ tabs: ["c-1", "c-2", "c-3"], active: "c-2" }, ["c-2"])).toEqual({ tabs: ["c-1", "c-3"], active: "c-3" });
    expect(closeChatTabs({ tabs: ["c-1"], active: "c-1" }, ["c-1"])).toEqual(emptyTabs);
    expect(closeChatTabs(start, [NEW_CHAT])).toEqual(emptyTabs);
  });

  it("Close all leaves none, and nothing comes back on reload", () => {
    const store = new ChatTabsStore("u-alex", "ws-1");
    store.open("c-1");
    store.open("c-2");
    store.close([...store.getSnapshot().tabs.tabs]);
    expect(store.getSnapshot().tabs).toEqual(emptyTabs);
    expect(new ChatTabsStore("u-alex", "ws-1").getSnapshot().tabs).toEqual(emptyTabs);
  });

  it("opens a chat into an empty strip", () => {
    expect(openChatTab(emptyTabs, "c-1")).toEqual({ tabs: ["c-1"], active: "c-1" });
    expect(openNewChatTab(emptyTabs)).toEqual(start);
  });
});

describe("the chat tabs store", () => {
  it("is kept per person and workspace, and comes back on reload", () => {
    const alex = new ChatTabsStore("u-alex", "ws-1");
    alex.open("c-1");
    alex.open("c-2", { background: true });
    expect(new ChatTabsStore("u-alex", "ws-1").getSnapshot().tabs).toEqual({ tabs: ["c-1", "c-2"], active: "c-1" });
    // Sam on the same device, and Alex in another workspace, start with none.
    expect(new ChatTabsStore("u-sam", "ws-1").getSnapshot().tabs).toEqual(emptyTabs);
    expect(new ChatTabsStore("u-alex", "ws-2").getSnapshot().tabs).toEqual(emptyTabs);
    expect(memory.has(chatTabsKey("u-alex", "ws-1"))).toBe(true);
  });

  it("marks a chat with news while its tab is in the background, until it's opened", () => {
    const store = new ChatTabsStore("u-alex", "ws-1");
    store.openNew();
    store.open("c-1");
    store.open("c-2", { background: true });
    store.markUnread("c-1");
    expect(store.getSnapshot().unread).toEqual([]);
    store.markUnread("c-2");
    expect(isUnread(store.getSnapshot(), "c-2", null)).toBe(true);
    store.activate("c-2");
    expect(isUnread(store.getSnapshot(), "c-2", null)).toBe(false);
    expect(store.getSnapshot().unread).toEqual([]);
  });

  it("calls a chat unread when it changed since it was last seen in its tab", () => {
    const store = new ChatTabsStore("u-alex", "ws-1");
    store.open("c-1");
    store.markSeen("c-1", "2026-12-08T10:00:00.000Z");
    store.open("c-2");
    expect(isUnread(store.getSnapshot(), "c-1", "2026-12-08T10:00:00.000Z")).toBe(false);
    expect(isUnread(store.getSnapshot(), "c-1", "2026-12-08T11:00:00.000Z")).toBe(true);
  });

  it("reads back stored tabs, dropping what's malformed", () => {
    expect(parseChatTabs({ tabs: { tabs: ["c-1", 3], active: "c-1" }, seen: { "c-1": 4 }, unread: ["c-1", "gone"] })).toEqual({
      tabs: { tabs: ["c-1"], active: "c-1" },
      seen: {},
      unread: ["c-1"],
    });
    expect(parseChatTabs(null)).toEqual({ tabs: emptyTabs, seen: {}, unread: [] });
  });
});
