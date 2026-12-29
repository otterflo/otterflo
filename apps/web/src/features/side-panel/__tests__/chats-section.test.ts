import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RowFrame } from "@otterflo/ui/components/panel-row";
import type { Chat } from "@/lib/api/types";
import { setStoragePerson } from "@/lib/person-storage";
import { send } from "@/test/handlers";
import { smallDom, type SmallElement } from "@/test/small-dom";
import { chatsMoreKey, LATEST_CHATS, MORE_CHATS, MoreRows, sectionChats, showLess, showMore } from "../chats-section";

vi.mock("react/jsx-runtime", async (original) => (await import("@/test/handlers")).numbered(await original()));
vi.mock("react/jsx-dev-runtime", async (original) => (await import("@/test/handlers")).numbered(await original()));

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
  it("shows every pinned chat first, in pin order, then the latest four by recency", () => {
    const { shown, more } = sectionChats(chats(12, ["c9", "c3"]));
    expect(ids(shown)).toEqual(["c9", "c3", "c0", "c1", "c2", "c4"]);
    expect(more).toBe(true);
    expect(LATEST_CHATS).toBe(4);
  });

  it("counts only unpinned chats against the limit, so pins always show", () => {
    const pins = Array.from({ length: 8 }, (_, index) => `c${index}`);
    const { shown } = sectionChats(chats(10, pins));
    expect(ids(shown)).toEqual([...pins, "c8", "c9"]);
  });

  it("puts an unpinned chat back in recency order", () => {
    expect(ids(sectionChats(chats(6)).shown)).toEqual(["c0", "c1", "c2", "c3"]);
  });

  it("shows 10 more with each Show more until there are none, and Show less goes back", () => {
    const list = chats(30);
    let extra = 0;
    extra = showMore(extra);
    expect(sectionChats(list, extra).shown).toHaveLength(LATEST_CHATS + MORE_CHATS);
    expect(sectionChats(list, extra).more).toBe(true);
    extra = showMore(extra);
    expect(sectionChats(list, extra).shown).toHaveLength(24);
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

describe("Show more and Show less", () => {
  /** A section with `total` chats of which some show, drawn again after each press, and a row in the list after it. */
  function section(total: number) {
    const page = smallDom("<section></section>").querySelector("section")!;
    let extra = 0;
    const draw = () => {
      const { shown, more } = sectionChats(chats(total), extra);
      const rows = shown.map((chat) => createElement("li", { key: chat.id }, createElement(RowFrame, { name: chat.id, onClick: () => {} })));
      const after = createElement("ul", null, createElement("li", null, createElement(RowFrame, { name: "General", onClick: () => {} })));
      const drawn = smallDom(renderToStaticMarkup(createElement("section", null, createElement("ul", null, rows, createElement(MoreRows, { more, extra, onExtra: change })), after)));
      page.children = drawn.querySelector("section")!.children;
      for (const child of page.children) if (typeof child !== "string") child.parent = page;
    };
    const change = (next: (extra: number) => number) => {
      extra = next(extra);
      draw();
    };
    const rows = () => page.querySelectorAll("[data-slot=row-control]");
    const names = (list: SmallElement[]) => list.map((row) => row.textContent);
    draw();
    return {
      press: (name: string, detail: number) => void send(rows().find((row) => row.textContent === name)!, "onClick", { detail }),
      shown: () => names(rows()),
      focused: () => names(rows().filter((row) => row.focused > 0)),
    };
  }
  const BY_KEY = 0;
  const BY_MOUSE = 1;

  it("goes on with the first chat that came when it is pressed by key, whether there are more or not", () => {
    const list = section(20);
    list.press("Show more", BY_KEY);
    expect(list.shown().slice(-4)).toEqual(["c13", "Show more", "Show less", "General"]);
    expect(list.focused()).toEqual(["c4"]);
    list.press("Show more", BY_KEY);
    expect(list.shown().slice(-3)).toEqual(["c19", "Show less", "General"]);
    expect(list.focused()).toEqual(["c14"]);
  });

  it("stays with Show more after Show less, which has its place", () => {
    const list = section(12);
    list.press("Show more", BY_KEY);
    list.press("Show less", BY_KEY);
    expect(list.shown()).toEqual(["c0", "c1", "c2", "c3", "Show more", "General"]);
    expect(list.focused()).toEqual(["Show more"]);
  });

  it("leaves the focus alone for the mouse", () => {
    const list = section(12);
    list.press("Show more", BY_MOUSE);
    expect(list.shown()).toContain("c11");
    expect(list.focused()).toEqual([]);
    list.press("Show less", BY_MOUSE);
    expect(list.shown()).not.toContain("c11");
    expect(list.focused()).toEqual([]);
  });
});
