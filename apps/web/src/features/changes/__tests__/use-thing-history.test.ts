import { QueryClientProvider } from "@tanstack/react-query";
import { RouterContextProvider } from "@tanstack/react-router";
import { createElement, StrictMode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { column, resetColumn } from "@/features/chats/beside/column";
import { resetMoves } from "@/features/chats/beside/moves";
import { resetRemembered } from "@/features/chats/beside/remember";
import { ACME, appAt, chatId, memoryStorage, personAt } from "@/features/chats/beside/__tests__/app-at";
import { blankPage, type BlankPage } from "@/features/chats/beside/__tests__/blank-page";
import { resetRecentChats } from "@/features/chats/recent-chats";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import type { EntryBy } from "../change-entries";
import type { ThingChange } from "../thing-history";
import { changeAt, openHistoryAt, useHistoryState, useThingHistory, type HistoryState } from "../use-thing-history";

/*
 * A page's History in the chat's place, with React's own effects and the app's own column. The chat is
 * a stand-in: what counts is that it stays.
 */
vi.mock("@/features/chats/chat-panel", () => ({ ChatPanel: () => createElement("section", { "data-pane": "chat" }, createElement("textarea", { "data-message-box": "" })) }));
const { ChatBeside } = await import("@/features/chats/beside/chat-beside");

const you: EntryBy = { kind: "you", text: "You", userId: "u-alex", name: "Alex Morgan", agent: null, routine: null };
const at = (minute: number) => `2026-12-28T09:0${minute}:00.000Z`;
const change = (key: string, minute = 0): ThingChange => ({ key, at: at(minute), by: you, title: `Change ${key}` });

let page: BlankPage;
let state: HistoryState;
let shown: { change: string | null; back: (() => void) | undefined };
let known: readonly ThingChange[] | null;
let look: () => void;
let thing: string;

function Page() {
  const [, setTick] = useState(0);
  look = () => setTick((now) => now + 1);
  state = useHistoryState(thing);
  const { change: picked, onBack } = useThingHistory(state, { history: { changes: known } });
  shown = { change: picked?.key ?? null, back: onBack };
  return createElement("p", null, picked ? picked.title : "The page");
}

beforeEach(() => {
  page = blankPage();
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.stubGlobal("innerWidth", 1440);
  resetRecentChats();
  resetMoves();
  resetRemembered();
  resetColumn();
  known = [change("c"), change("b"), change("a")];
  thing = "roadmap";
});
afterEach(async () => {
  vi.useRealTimers();
  await page.after(() => state.close());
  page.leave();
});

async function pageAt(url = `/w/acme/tasks?chat=${chatId(1)}`, strict = false) {
  const app = await appAt(url);
  app.queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity, queryFn: () => new Promise(() => undefined) } });
  let isThere = true;
  const draw = () => {
    const inside = createElement(ChatBeside, null, isThere ? createElement(Page) : createElement("p", null, "Another page"));
    const content = createElement(RouterContextProvider, { router: app.router } as never, createElement(QueryClientProvider, { client: app.queryClient }, createElement(ActiveWorkspaceContext, { value: personAt(ACME) }, inside)));
    return page.draw(strict ? createElement(StrictMode, null, content) : content);
  };
  await draw();
  return {
    ...app,
    goElsewhere: () => {
      isThere = false;
      return draw();
    },
    comeBack: () => {
      isThere = true;
      return draw();
    },
  };
}

const guest = () => page.body.querySelector("[data-pane=guest]");
const rows = () => page.body.querySelectorAll("[role=option]");
const pressed = (box: (typeof rows extends () => (infer Row)[] ? Row : never) | undefined) => {
  // React keeps a button's own props on the element, under a key of its own.
  const key = Object.keys(box!).find((each) => each.startsWith("__reactProps"))!;
  return (box as unknown as Record<string, { onClick: () => void }>)[key]!.onClick();
};

describe("a thing's History", () => {
  it("has the chat's place, at the newest change, and the chat stays behind it", async () => {
    await pageAt();
    const chat = page.body.querySelector("[data-pane=chat]");
    expect([guest(), shown.change]).toEqual([null, null]);
    await page.after(() => state.show());
    expect(guest()!.getAttribute("aria-label")).toBe("History");
    expect(rows()).toHaveLength(3);
    expect(shown).toEqual({ change: "c", back: undefined });
    expect(page.body.querySelector("[data-pane=chat]")).toBe(chat);
  });

  it("shows the change that is picked, beside the list, which isn't lent anew", async () => {
    await pageAt();
    await page.after(() => state.show());
    const lent = column.get().guest;
    await page.after(() => pressed(rows()[2]));
    expect(shown.change).toBe("a");
    expect(rows().map((row) => row.getAttribute("aria-selected"))).toEqual(["false", "false", "true"]);
    expect(column.get().guest).toBe(lent);
  });

  it("follows what the page reads: first nothing, then the changes, then a newer one", async () => {
    known = null;
    await pageAt();
    await page.after(() => state.show());
    expect([rows().length, shown.change]).toEqual([0, null]);
    known = [change("b"), change("a")];
    await page.after(look);
    expect([rows().length, shown.change]).toEqual([2, "b"]);
    known = [change("c"), change("b"), change("a")];
    await page.after(look);
    expect([rows().length, shown.change]).toEqual([3, "c"]);
  });

  it("is closed for the page when the place is given back", async () => {
    await pageAt();
    await page.after(() => state.show("b"));
    expect(shown.change).toBe("b");
    await page.after(() => column.giveBack());
    expect([state.open, shown.change, guest()]).toEqual([false, null, null]);
    // And the page can close it itself.
    await page.after(() => state.show("b"));
    await page.after(() => state.close());
    expect([state.open, guest()]).toEqual([false, null]);
  });

  it("goes with its page", async () => {
    const app = await pageAt();
    await page.after(() => state.show());
    await app.goElsewhere();
    expect(guest()).toBeNull();
  });

  it("isn't open for the next thing on the same page", async () => {
    await pageAt();
    await page.after(() => state.show());
    thing = "changelog";
    await page.after(look);
    expect([state.open, guest()]).toEqual([false, null]);
  });

  it("opens where development draws every page twice", async () => {
    await pageAt(undefined, true);
    await page.after(() => state.show());
    expect([state.open, guest() !== null, shown.change]).toEqual([true, true, "c"]);
  });

  it("makes room for the change in a narrow window, and the change leads back", async () => {
    await pageAt();
    await page.resize(700);
    await page.after(() => state.show());
    expect(guest()).not.toBeNull();
    expect(shown.back).toBeUndefined();
    await page.after(() => pressed(rows()[1]));
    expect([guest(), shown.change, state.open]).toEqual([null, "b", true]);
    await page.after(() => shown.back!());
    expect(guest()).not.toBeNull();
    expect([shown.change, shown.back]).toEqual(["b", undefined]);
  });

  it("opens with its page at the change another page led to, once", async () => {
    known = [change("c", 8), change("b", 5), change("a", 2)];
    openHistoryAt("roadmap", at(5));
    const app = await pageAt(undefined, true);
    expect([state.open, shown.change, guest() !== null]).toEqual([true, "b", true]);
    // Another one picked in the list is the one from then on.
    await page.after(() => pressed(rows()[2]));
    expect(shown.change).toBe("a");
    await app.goElsewhere();
    await app.comeBack();
    expect([state.open, guest()]).toEqual([false, null]);
  });

  it("shows only that change where there is no room for the list too", async () => {
    vi.stubGlobal("innerWidth", 700);
    openHistoryAt("roadmap", at(0));
    await pageAt();
    await page.resize(700);
    expect([state.open, shown.change, guest()]).toEqual([true, "c", null]);
    await page.after(() => shown.back!());
    expect(guest()).not.toBeNull();
  });

  it("isn't open for a thing nobody asked for, or that came much later", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    openHistoryAt("roadmap", at(0));
    vi.setSystemTime(Date.now() + 11_000);
    await pageAt();
    expect(state.open).toBe(false);
    openHistoryAt("changelog", at(0));
    await page.after(look);
    expect(state.open).toBe(false);
  });

  it("knows the change a moment is in: a change has the time of its last save", () => {
    const changes = [change("c", 8), change("b", 5), change("a", 2)];
    const keyAt = (minute: number, key: string | null = null) => changeAt({ changes }, key, at(minute))?.key;
    expect([keyAt(5), keyAt(4), keyAt(3), keyAt(2), keyAt(0)]).toEqual(["b", "b", "b", "a", "a"]);
    // Later than all of it, no moment at all, and a key that is there.
    expect([keyAt(9), changeAt({ changes }, null)?.key, keyAt(5, "a")]).toEqual(["c", "c", "a"]);
    expect([changeAt({ changes: null }, null, at(5)), changeAt({ changes: [] }, null, at(5))]).toEqual([null, null]);
  });
});
