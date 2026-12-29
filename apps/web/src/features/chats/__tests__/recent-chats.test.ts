import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Chat } from "@/lib/api/types";
import { memoryStorage } from "../beside/__tests__/app-at";
import {
  chatAfter,
  hasNews,
  isYoursAlone,
  NO_RECENT_CHATS,
  parseRecentChats,
  RECENT_LIMIT,
  RecentChatsStore,
  STAYS_LAST_FOR,
} from "../recent-chats";

const KEY = "otterflo.recent-chats.ws-1@u-alex";
const HOUR = 60 * 60 * 1000;
const NOW = Date.parse("2026-12-24T09:00:00.000Z");

const listeners = new Set<(event: StorageEvent) => void>();
/** Another tab of the app stored something. */
const otherTab = (key: string) => {
  for (const listener of listeners) listener({ key } as StorageEvent);
};

beforeEach(() => {
  listeners.clear();
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.stubGlobal("addEventListener", (_: string, listener: (event: StorageEvent) => void) => listeners.add(listener));
  vi.stubGlobal("removeEventListener", (_: string, listener: (event: StorageEvent) => void) => listeners.delete(listener));
});

const store = (userId = "u-alex", workspaceId = "ws-1") => new RecentChatsStore(userId, workspaceId);
const ids = (from: RecentChatsStore) => from.getSnapshot().chats.map((chat) => chat.id);
const chat = (id: string, patch: Partial<Chat> = {}): Chat =>
  ({ id, title: null, createdBy: "u-alex", access: "owner", memberCount: 0, archived: false, updatedAt: "2026-12-24T08:00:00.000Z", ...patch }) as Chat;

describe("the chats somebody had open", () => {
  it("are kept per person and workspace, the last one first, and come back on a reload", () => {
    const alex = store();
    alex.use("c-1", true, NOW);
    alex.use("c-2", true, NOW + 1);
    alex.use("c-1", true, NOW + 2);
    expect(ids(store())).toEqual(["c-1", "c-2"]);
    // Sam on the same device, and Alex in another workspace, start with none.
    expect(store("u-sam").getSnapshot()).toEqual(NO_RECENT_CHATS);
    expect(store("u-alex", "ws-2").getSnapshot()).toEqual(NO_RECENT_CHATS);
  });

  it("take in one opened behind the page after the last one, which stays the last", () => {
    const alex = store();
    alex.use("c-1", true, NOW);
    alex.use("c-2", true, NOW + 1);
    alex.setClosed(true);
    alex.add("c-9", true, NOW + 2);
    expect(ids(alex)).toEqual(["c-2", "c-9", "c-1"]);
    // Nothing opened for the person to see: a column they closed stays closed.
    expect(alex.getSnapshot().closed).toBe(true);
    alex.add("c-1", undefined, NOW + 3);
    expect(ids(alex)).toEqual(["c-2", "c-1", "c-9"]);
    alex.add("c-2", undefined, NOW + 4);
    expect(ids(alex)).toEqual(["c-2", "c-1", "c-9"]);
  });

  it("have the one they wrote in first, and a column they closed stays closed", () => {
    const alex = store();
    alex.use("c-1", true, NOW);
    alex.use("c-2", true, NOW + 1);
    alex.setClosed(true);
    alex.wrote("c-1", undefined, NOW + 2);
    expect(alex.getSnapshot()).toMatchObject({ closed: true, chats: [{ id: "c-1", usedAt: NOW + 2, own: true }, { id: "c-2" }] });
    // Opening one is what brings it back.
    alex.use("c-2", undefined, NOW + 3);
    expect(alex.getSnapshot()).toMatchObject({ closed: false, chats: [{ id: "c-2", own: true }, { id: "c-1" }] });
  });

  it("are the newest 30", () => {
    const alex = store();
    for (let index = 0; index < RECENT_LIMIT + 5; index += 1) alex.use(`c-${index}`, true, NOW + index);
    expect(ids(alex)).toHaveLength(RECENT_LIMIT);
    expect(ids(alex)[0]).toBe(`c-${RECENT_LIMIT + 4}`);
  });

  it("go when they are deleted, wherever they are remembered", () => {
    const alex = store();
    alex.use("c-1", true, NOW);
    alex.use("c-2", true, NOW);
    alex.showed("c-1");
    alex.setHome("c-1");
    alex.see("c-1", "2026-12-24T08:00:00.000Z");
    alex.news("c-1");
    alex.forget(["c-1"]);
    expect(alex.getSnapshot()).toMatchObject({ home: null, seen: {}, unread: [] });
    expect(ids(alex)).toEqual(["c-2"]);
    expect(alex.here).toBeNull();
  });

  it("start over on Clear recent, with the one on screen in the list", () => {
    const alex = store();
    alex.use("c-1", true, NOW);
    alex.use("c-2", true, NOW);
    alex.clear("c-1");
    expect(ids(alex)).toEqual(["c-1"]);
    alex.clear(null);
    expect(ids(alex)).toEqual([]);
  });

  it("follow another tab, and never undo what it stored", () => {
    const here = store();
    let told = 0;
    const stop = here.subscribe(() => (told += 1));
    const there = store();
    there.use("c-2", true, NOW);
    otherTab(KEY);
    expect(ids(here)).toEqual(["c-2"]);
    expect(told).toBe(1);
    // Without having heard of it: a change starts from what is stored.
    there.use("c-3", true, NOW + 1);
    there.setClosed(true);
    here.use("c-1", true, NOW + 2);
    expect(ids(here)).toEqual(["c-1", "c-3", "c-2"]);
    stop();
    otherTab(KEY);
    expect(told).toBe(2);
  });

  it("follow another tab while nothing on the page draws them: a chat closed there doesn't come by itself here", () => {
    const here = store();
    const there = store();
    there.setClosed(true);
    otherTab(KEY);
    expect(here.getSnapshot().closed).toBe(true);
    there.use("c-1", true, NOW);
    otherTab(KEY);
    expect(here.getSnapshot().closed).toBe(false);
  });

  it("read back what is well formed and leave out the rest", () => {
    expect(
      parseRecentChats({ chats: [{ id: "c-1", usedAt: 4 }, { id: 3, usedAt: 4 }, { id: "c-2" }, null], closed: "yes", home: 4, seen: { "c-1": 4, "c-2": "2026" }, unread: ["c-1", 5] }),
    ).toEqual({ chats: [{ id: "c-1", usedAt: 4, own: false }], closed: false, home: null, seen: { "c-2": "2026" }, unread: ["c-1"] });
    for (const broken of [null, "x", [], 4]) expect(parseRecentChats(broken)).toEqual(NO_RECENT_CHATS);
  });

  it("start with the tabs an older version left open, the one in view first", () => {
    localStorage.setItem(
      "otterflo.chat-tabs.u-alex.ws-1",
      JSON.stringify({ tabs: { tabs: ["c-1", "new", "c-2", "c-3"], active: "c-2" }, seen: { "c-1": "2026-12-23T08:00:00.000Z" }, unread: ["c-3"] }),
    );
    localStorage.setItem("otterflo.tab-used.chats.ws-1@u-alex", JSON.stringify({ "c-1": 5, "c-3": 9 }));
    const alex = store();
    expect(ids(alex)).toEqual(["c-2", "c-3", "c-1"]);
    expect(alex.getSnapshot()).toMatchObject({ closed: false, seen: { "c-1": "2026-12-23T08:00:00.000Z" }, unread: ["c-3"] });
    // Whose they are isn't known yet: none comes by itself.
    expect(alex.comesByItself(10)).toBeNull();
  });
});

describe("the chat that comes beside a page by itself", () => {
  it("is the one this tab showed last, else the last one of the browser", () => {
    const alex = store();
    alex.use("c-1", true, NOW);
    alex.use("c-2", true, NOW + 1);
    expect(alex.comesByItself(NOW + 2)).toBe("c-2");
    alex.showed("c-1");
    expect(alex.comesByItself(NOW + 2)).toBe("c-1");
    // A reload keeps it: it is this tab's.
    expect(store().here).toBe("c-1");
  });

  it("knows whether a new chat was on screen after that one, also after a reload", () => {
    const alex = store();
    alex.showed("c-1");
    expect(alex.newWasLast).toBe(false);
    alex.showed(null);
    expect([store().here, store().newWasLast]).toEqual(["c-1", true]);
    alex.showed("c-1");
    expect([store().here, store().newWasLast]).toEqual(["c-1", false]);
  });

  it("was used in the last 12 hours, by opening it or writing in it", () => {
    const alex = store();
    alex.use("c-1", true, NOW);
    expect(alex.comesByItself(NOW + STAYS_LAST_FOR - 1)).toBe("c-1");
    expect(alex.comesByItself(NOW + STAYS_LAST_FOR)).toBeNull();
    // Seeing it come by itself isn't using it.
    alex.showed("c-1");
    alex.see("c-1", "2026-12-24T10:00:00.000Z");
    expect(alex.comesByItself(NOW + 12 * HOUR)).toBeNull();
  });

  it("is theirs alone: they made it, nobody else is in it and it isn't archived", () => {
    expect(isYoursAlone(chat("c-1"), "u-alex")).toBe(true);
    // An API without sharing says nothing about access.
    expect(isYoursAlone(chat("c-1", { access: undefined, memberCount: undefined }), "u-alex")).toBe(true);
    for (const patch of [{ createdBy: "u-sam" }, { access: "reply" as const }, { access: "view" as const }, { memberCount: 1 }, { archived: true }]) {
      expect(isYoursAlone(chat("c-1", patch), "u-alex"), JSON.stringify(patch)).toBe(false);
    }
  });

  it("is checked again whenever the list of chats loads", () => {
    const alex = store();
    alex.use("c-1", true, NOW);
    alex.sync([chat("c-1", { memberCount: 2 })]);
    expect(alex.comesByItself(NOW)).toBeNull();
    alex.sync([chat("c-1")]);
    expect(alex.comesByItself(NOW)).toBe("c-1");
    // Not in the list any more: archived, or gone.
    alex.sync([chat("c-9")]);
    expect(alex.comesByItself(NOW)).toBeNull();
    expect(ids(alex)).toEqual(["c-1"]);
  });
});

describe("closing the chat beside the page", () => {
  it("lasts, also in another tab and after a reload, until they open a chat", () => {
    const alex = store();
    alex.use("c-1", true, NOW);
    alex.setClosed(true);
    expect(store().getSnapshot().closed).toBe(true);
    // Looking at a list, or an agent finishing, opens nothing.
    alex.sync([chat("c-1")]);
    alex.see("c-1", "2026-12-24T10:00:00.000Z");
    alex.news("c-1");
    alex.setHome(null);
    expect(store().getSnapshot().closed).toBe(true);
    alex.use("c-1", undefined, NOW + 1);
    expect(store().getSnapshot().closed).toBe(false);
    expect(alex.comesByItself(NOW + 1)).toBe("c-1");
  });
});

describe("what is new in a chat", () => {
  it("is that an agent finished there while it wasn't on screen, until it is opened", () => {
    const alex = store();
    alex.see("c-1", "2026-12-24T08:00:00.000Z");
    alex.news("c-1");
    expect(hasNews(alex.getSnapshot(), "c-1", null, null)).toBe(true);
    expect(hasNews(alex.getSnapshot(), "c-1", null, "c-1")).toBe(false);
    alex.see("c-1", "2026-12-24T09:00:00.000Z");
    expect(hasNews(alex.getSnapshot(), "c-1", "2026-12-24T09:00:00.000Z", null)).toBe(false);
  });

  it("is that it changed since it was last on screen", () => {
    const alex = store();
    alex.see("c-1", "2026-12-24T08:00:00.000Z");
    expect(hasNews(alex.getSnapshot(), "c-1", "2026-12-24T08:00:00.000Z", null)).toBe(false);
    expect(hasNews(alex.getSnapshot(), "c-1", "2026-12-24T09:00:00.000Z", null)).toBe(true);
  });

  it("is never said of a chat that was never open here: the app doesn't know", () => {
    const alex = store();
    alex.news("c-1");
    expect(hasNews(alex.getSnapshot(), "c-1", "2026-12-24T09:00:00.000Z", null)).toBe(false);
  });
});

describe("going through them with ⌃Tab", () => {
  it("goes round, both ways", () => {
    expect(chatAfter(["c-1", "c-2", "c-3"], "c-1", 1)).toBe("c-2");
    expect(chatAfter(["c-1", "c-2", "c-3"], "c-1", -1)).toBe("c-3");
    expect(chatAfter(["c-1", "c-2", "c-3"], "c-3", 1)).toBe("c-1");
    // From a new chat, the last one.
    expect(chatAfter(["c-1", "c-2"], null, 1)).toBe("c-1");
    expect(chatAfter([], null, 1)).toBeNull();
  });
});
