import { afterEach, describe, expect, it } from "vitest";
import type { Chat } from "@/lib/api/types";
import { setStoragePerson } from "@/lib/person-storage";
import { chatsMoreKey, LATEST_CHATS, MORE_CHATS, sectionChats, showLess, showMore } from "../chats-section";

/** `count` chats, c0 the newest; `pinned` ids pinned, in the API's (pin) order first. */
function chats(count: number, pinned: string[] = []): Chat[] {
  const all = Array.from({ length: count }, (_, index) => ({
    id: `c${index}`,
    updatedAt: new Date(Date.UTC(2026, 11, 8, 12) - index * 60_000).toISOString(),
    pinned: pinned.includes(`c${index}`),
  }) as Chat);
  const pins = pinned.map((id) => all.find((chat) => chat.id === id)!);
  return [...pins, ...all.filter((chat) => !chat.pinned)];
}
const ids = (list: readonly Chat[]) => list.map((chat) => chat.id);

afterEach(() => setStoragePerson(null));

describe("the Chats section", () => {
  it("shows every pinned chat first, in pin order, then the latest five by recency", () => {
    const { shown, more } = sectionChats(chats(12, ["c9", "c3"]));
    expect(ids(shown)).toEqual(["c9", "c3", "c0", "c1", "c2", "c4", "c5"]);
    expect(more).toBe(true);
    expect(LATEST_CHATS).toBe(5);
  });

  it("counts only unpinned chats against the limit, so pins always show", () => {
    const pins = Array.from({ length: 8 }, (_, index) => `c${index}`);
    const { shown } = sectionChats(chats(10, pins));
    expect(ids(shown)).toEqual([...pins, "c8", "c9"]);
  });

  it("puts an unpinned chat back in recency order", () => {
    expect(ids(sectionChats(chats(6)).shown)).toEqual(["c0", "c1", "c2", "c3", "c4"]);
  });

  it("shows 10 more with each Show more until there are none, and Show less goes back", () => {
    const list = chats(30);
    let extra = 0;
    extra = showMore(extra);
    expect(sectionChats(list, extra).shown).toHaveLength(LATEST_CHATS + MORE_CHATS);
    expect(sectionChats(list, extra).more).toBe(true);
    extra = showMore(extra);
    expect(sectionChats(list, extra).shown).toHaveLength(25);
    extra = showMore(extra);
    expect(sectionChats(list, extra)).toMatchObject({ more: false });
    expect(sectionChats(list, extra).shown).toHaveLength(30);
    expect(sectionChats(list, showLess()).shown).toHaveLength(LATEST_CHATS);
  });

  it("remembers how many show per person and workspace on this device", () => {
    setStoragePerson("u-alex");
    const alex = chatsMoreKey("ws-1");
    setStoragePerson("u-sam");
    expect(chatsMoreKey("ws-1")).not.toBe(alex);
    expect(alex).toContain("u-alex");
    expect(chatsMoreKey("ws-2")).not.toBe(chatsMoreKey("ws-1"));
  });
});
