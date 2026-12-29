import { beforeEach, describe, expect, it, vi } from "vitest";
import { recentChatsStore, resetRecentChats } from "../../recent-chats";
import { column, resetColumn } from "../column";
import { newChat } from "../new-chat";
import { useChatBeside, useChatInView, useOwnChat } from "../use-chat-beside";
import { ACME, ALEX, appAt, chatId, memoryStorage } from "./app-at";

/** What every page and notice asks about the chat: which one is on screen, and does the person see it. */

const [CHAT, OWN] = [chatId(1), chatId(2)];
const recent = () => recentChatsStore(ALEX, ACME);

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.stubGlobal("innerWidth", 1440);
  resetRecentChats();
  resetColumn();
  newChat.leave();
});

describe("the chat on screen", () => {
  it("is the address's: beside a page, alone, new or none", async () => {
    const beside = (await appAt(`/w/acme/tasks?chat=${CHAT}`)).says(useChatBeside);
    expect(beside).toMatchObject({ chat: CHAT, alone: false, visible: true });
    expect((await appAt(`/w/acme/chats/${CHAT}`)).says(useChatBeside)).toMatchObject({ chat: CHAT, alone: true, visible: true });
    expect((await appAt("/w/acme/chats")).says(useChatBeside)).toMatchObject({ chat: "new", alone: true });
    expect((await appAt("/w/acme/inbox?chat=nonsense")).says(useChatBeside)).toMatchObject({ chat: null, alone: false, visible: false });
  });

  it("isn't seen while something else has its place", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    column.lend({ title: "History", content: null });
    expect(app.says(useChatBeside)).toMatchObject({ chat: CHAT, visible: false });
    expect(app.says(useChatInView)).toBeNull();
    column.giveBack();
    expect(app.says(useChatInView)).toBe(CHAT);
  });

  it("isn't a new one that came by itself beside an empty page, until they write in it or open it", async () => {
    const app = await appAt("/w/acme/tasks?chat=new");
    column.pageIsEmpty();
    expect(app.says(useChatBeside)).toMatchObject({ chat: null });
    newChat.setBusy(true);
    expect(app.says(useChatBeside)).toMatchObject({ chat: "new" });
    newChat.leave();
    newChat.open();
    expect(app.says(useChatBeside)).toMatchObject({ chat: "new" });
    // One they had stays beside it too.
    expect((await appAt(`/w/acme/tasks?chat=${CHAT}`)).says(useChatBeside)).toMatchObject({ chat: CHAT });
  });

  it("never puts a new one that came by itself over the page of a narrow window", async () => {
    const app = await appAt("/w/acme/tasks?chat=new");
    expect(app.says(useChatBeside)).toMatchObject({ chat: "new" });
    vi.stubGlobal("innerWidth", 740);
    expect(app.says(useChatBeside)).toMatchObject({ chat: null });
    // One they opened, one they wrote in and one there was cover it, as asked.
    newChat.open();
    expect(app.says(useChatBeside)).toMatchObject({ chat: "new" });
    expect((await appAt(`/w/acme/tasks?chat=${CHAT}`)).says(useChatBeside)).toMatchObject({ chat: CHAT });
  });
});

describe("a notice about a chat", () => {
  it("stays quiet for the one they see, and only for that one", async () => {
    expect((await appAt(`/w/acme/routines?chat=${CHAT}`)).says(useChatInView)).toBe(CHAT);
    expect((await appAt("/w/acme/chats")).says(useChatInView)).toBeNull();
    expect((await appAt("/w/acme/inbox")).says(useChatInView)).toBeNull();
  });
});

describe("a thing with a chat of its own", () => {
  it("brings it on a click, in place of the one there", async () => {
    const app = await appAt(`/w/acme/inbox?chat=${CHAT}`);
    expect(app.says(useOwnChat)(OWN)).toEqual({ chat: OWN });
    expect(app.says(useOwnChat)(null)).toEqual({});
    // One that came with the item before it goes with that item.
    expect((await appAt(`/w/acme/inbox?chat=${OWN}`)).says(useOwnChat)(null, OWN)).toEqual({ chat: undefined });
    expect(app.says(useOwnChat)(undefined, OWN)).toEqual({});
  });

  it("doesn't while they keep the chat closed", async () => {
    recent().setClosed(true);
    const app = await appAt("/w/acme/inbox");
    expect(app.says(useOwnChat)(OWN)).toEqual({});
    recent().setClosed(false);
    expect(app.says(useOwnChat)(OWN)).toEqual({ chat: OWN });
  });
});
