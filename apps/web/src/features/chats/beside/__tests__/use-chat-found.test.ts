import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recentChatsStore, resetRecentChats } from "../../recent-chats";
import { resetColumn } from "../column";
import { resetMoves } from "../moves";
import { useChatFound, type AskedFor } from "../use-chat-found";
import { ACME, ALEX, appAt, chatId, memoryStorage } from "./app-at";
import { blankPage, type BlankPage } from "./blank-page";

/*
 * What the chat's panel hears of the chat in the address, and what becomes of it. Where the person
 * is then is ./moves.test.ts.
 */

const { said } = vi.hoisted(() => ({ said: [] as string[] }));
vi.mock("@otterflo/ui/components/sonner", () => ({ toast: (words: string) => void said.push(words) }));

const CHAT = chatId(1);
const recent = () => recentChatsStore(ALEX, ACME);
let page: BlankPage;

beforeEach(() => {
  said.length = 0;
  page = blankPage();
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.stubGlobal("innerWidth", 1440);
  resetRecentChats();
  resetMoves();
  resetColumn();
});
afterEach(() => page.leave());

function Panel(answer: AskedFor) {
  useChatFound(answer);
  return null;
}

/** The app at an address whose chat is still being asked for; `hears` is what the panel is told next. */
async function askingAt(url: string) {
  const app = await appAt(url, { opens: () => false });
  const alone = app.place()?.page === false;
  const hears = async (answer: Partial<AskedFor>) => {
    await page.draw(createElement(Panel, { chatId: CHAT, alone, name: null, status: null, ...answer }));
    await page.after(() => app.does(() => undefined));
    return app.address();
  };
  await hears({});
  return { ...app, hears };
}

describe("the chat in the address", () => {
  it("counts as the one they had last once it has loaded, not before", async () => {
    const app = await askingAt(`/w/acme/tasks?chat=${CHAT}`);
    expect([recent().here, recent().getSnapshot().chats]).toEqual([null, []]);
    expect(await app.hears({ name: "Launch plan" })).toBe(`/tasks?chat=${CHAT}`);
    expect(recent().here).toBe(CHAT);
    expect(recent().getSnapshot().chats).toMatchObject([{ id: CHAT }]);
  });

  it("goes with a word when it was on screen, deleted or no longer theirs to read", async () => {
    for (const [status, words] of [
      [404, "Launch plan was deleted"],
      [403, "You can't open Launch plan anymore"],
    ] as const) {
      const app = await askingAt(`/w/acme/tasks?chat=${CHAT}`);
      await app.hears({ name: "Launch plan" });
      expect(await app.hears({ status })).toBe("/tasks?chat=new");
      expect(said.splice(0)).toEqual([words]);
    }
  });

  it("goes without one when they never saw it", async () => {
    const app = await askingAt(`/w/acme/inbox?chat=${CHAT}`);
    expect(await app.hears({ status: 403 })).toBe("/inbox");
    expect(said).toEqual([]);
  });

  it("stays alone, and goes as soon as something opens beside it", async () => {
    const app = await askingAt(`/w/acme/chats/${CHAT}`);
    expect(await app.hears({ status: 403 })).toBe(`/chats/${CHAT}`);
    await app.go({ to: ".", search: { file: "f-1" } });
    expect(await app.hears({ status: 403, alone: false })).toBe("/chats?file=f-1");
    expect(said).toEqual([]);
  });
});
