import { beforeEach, describe, expect, it, vi } from "vitest";
import { at } from "@/lib/links";
import { recentChatsStore, resetRecentChats } from "../../recent-chats";
import type { About } from "../about";
import { columnBox, resetColumnBox, type BoxMessage } from "../box";
import { column, resetColumn } from "../column";
import { resetMoves } from "../moves";
import { newChat } from "../new-chat";
import { resetRemembered } from "../remember";
import { askHere, chatToAsk } from "../use-ask-here";
import { useChatBeside } from "../use-chat-beside";
import { ACME, ALEX, appAt, chatId, memoryStorage } from "./app-at";

/*
 * Asking from a page: which chat a question goes to, and what goes out with it. The box is a
 * stand-in for the chat panel's, which hands its own out while it shows a chat.
 */

const [CHAT, OWN, MADE] = [chatId(1), chatId(2), chatId(3)];
const about: About = { kind: "task", id: "MKT-12", label: "Find leads", placeholder: "Ask about this task" };

let sent: { chat: string; message: BoxMessage }[];

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.stubGlobal("innerWidth", 1440);
  resetRecentChats();
  resetRemembered();
  resetMoves();
  resetColumn();
  resetColumnBox();
  newChat.leave();
  sent = [];
});

type App = Awaited<ReturnType<typeof appAt>>;

/** The chat panel's part: a box for whatever chat the address has, ready a moment after it shows. `canOnlyRead`: these chats. */
function panelIn(app: App, canOnlyRead: readonly string[] = []) {
  const show = () => {
    const chat = app.place()?.chat ?? null;
    if (columnBox.get()?.chat === chat) return;
    if (chat === null) return columnBox.set(null);
    columnBox.set({
      chat,
      ready: true,
      readOnly: canOnlyRead.includes(chat),
      send: (message) => {
        sent.push({ chat, message });
        return Promise.resolve({ chatId: chat === "new" ? MADE : chat });
      },
    });
  };
  show();
  app.router.subscribe("onResolved", show);
}

describe("the chat a question goes to", () => {
  it("is the one on screen, else the thing's own, else a new one", () => {
    expect(chatToAsk({ chat: CHAT, readOnly: false }, { chatId: OWN })).toBe(CHAT);
    expect(chatToAsk({ chat: "new", readOnly: false }, { chatId: OWN })).toBe("new");
    expect(chatToAsk({ chat: null, readOnly: false }, { chatId: OWN })).toBe(OWN);
    expect(chatToAsk({ chat: CHAT, readOnly: true }, { chatId: OWN })).toBe(OWN);
    expect(chatToAsk({ chat: CHAT, readOnly: true }, {})).toBe("new");
    expect(chatToAsk({ chat: null, readOnly: false }, { chatId: null })).toBe("new");
    // An empty page starts a new one, whatever is beside it.
    expect(chatToAsk({ chat: CHAT, readOnly: false }, { chatId: OWN, fresh: true })).toBe("new");
  });
});

describe("a question asked at a thing", () => {
  it("goes out in the chat beside it, and names the thing by its kind, id and parts only", async () => {
    const app = await appAt(`/w/acme/inbox?chat=${CHAT}`);
    panelIn(app);
    await expect(askHere({ text: "Shorter", about: { ...about, parts: [{ kind: "comment", label: "Dana: Shorter?", id: "c1" }] }, attachments: ["f-1"], focusId: "marketing" })).resolves.toEqual({ chatId: CHAT });
    expect(sent).toEqual([
      { chat: CHAT, message: { content: "Shorter", attachments: ["f-1"], about: { kind: "task", id: "MKT-12", parts: [{ kind: "comment", label: "Dana: Shorter?", id: "c1" }] } } },
    ]);
    // A chat that is there has its folder already.
    expect(app.address()).toBe(`/inbox?chat=${CHAT}`);
  });

  it("opens a new chat beside the page when none is on screen, in the folder the page says", async () => {
    const app = await appAt("/w/acme/inbox");
    panelIn(app);
    const asked = askHere({ text: "Which can wait?", focusId: "marketing" });
    await expect(asked).resolves.toEqual({ chatId: MADE });
    expect(app.address()).toBe("/inbox?chat=new");
    expect(sent).toEqual([{ chat: "new", message: { content: "Which can wait?", attachments: [], focusId: "marketing" } }]);
    // They asked: the column is open from now on, and the chat comes along.
    expect(recentChatsStore(ALEX, ACME).getSnapshot().closed).toBe(false);
    expect(await app.go(at.designs())).toBe("/design?chat=new");
  });

  it("goes to the thing's own chat while they keep the column closed, and opens it", async () => {
    recentChatsStore(ALEX, ACME).setClosed(true);
    const app = await appAt("/w/acme/routines");
    panelIn(app);
    await expect(askHere({ text: "Skip Fridays", chatId: OWN })).resolves.toEqual({ chatId: OWN });
    expect(app.address()).toBe(`/routines?chat=${OWN}`);
  });

  it("starts a new chat where the one on screen, or the thing's own, can only be read", async () => {
    const app = await appAt(`/w/acme/inbox?chat=${CHAT}`);
    panelIn(app, [CHAT, OWN]);
    await expect(askHere({ text: "Shorter", chatId: OWN, focusId: "marketing" })).resolves.toEqual({ chatId: MADE });
    expect(app.address()).toBe("/inbox?chat=new");
    expect(sent).toMatchObject([{ chat: "new", message: { content: "Shorter", focusId: "marketing" } }]);
  });

  it("starts a new one from an empty page, although a chat is beside it", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    panelIn(app);
    await expect(askHere({ text: "Plan the launch", fresh: true })).resolves.toEqual({ chatId: MADE });
    expect(app.address()).toBe("/tasks?chat=new");
    expect(await app.back()).toBe(`/tasks?chat=${CHAT}`);
  });

  it("brings the new chat that came by itself, which an empty page keeps away", async () => {
    const app = await appAt("/w/acme/tasks?chat=new");
    column.pageIsEmpty();
    expect(app.says(useChatBeside).chat).toBeNull();
    const asked = askHere({ text: "Plan the launch", fresh: true });
    expect(app.says(useChatBeside).chat).toBe("new");
    // It is on screen now, so its box is there.
    panelIn(app);
    await expect(asked).resolves.toEqual({ chatId: MADE });
    expect(app.address()).toBe("/tasks?chat=new");
  });

  it("takes back the place that was lent, so they see the answer come", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    panelIn(app);
    column.lend({ title: "History", content: null });
    await askHere({ text: "Why?" });
    expect(column.get().guest).toBeNull();
  });

  it("says so when it can't go, and the words stay with who asked", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    columnBox.set({ chat: CHAT, ready: true, readOnly: false, send: () => Promise.reject(new Error("The budget is used up.")) });
    await expect(askHere({ text: "Why?" })).rejects.toThrow("The budget is used up.");
    // No box ever comes: a page without one, or a chat that doesn't load.
    columnBox.set(null);
    vi.useFakeTimers();
    try {
      const asked = expect(askHere({ text: "Why?" })).rejects.toThrow("The chat didn't open. Try again.");
      await vi.advanceTimersByTimeAsync(20_000);
      await asked;
    } finally {
      vi.useRealTimers();
    }
    expect(app.address()).toBe(`/tasks?chat=${CHAT}`);
  });
});
