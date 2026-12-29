import { beforeEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "@/lib/api/queries";
import type { Chat, Me } from "@/lib/api/types";
import { at } from "@/lib/links";
import { chatsListQuery } from "../../api";
import { recentChatsStore, resetRecentChats } from "../../recent-chats";
import { column, resetColumn } from "../column";
import { closeChat, resetMoves, showChat } from "../moves";
import { newChat } from "../new-chat";
import { knownAsOwn, resetRemembered } from "../remember";
import { ACME, ALEX, appAt, chatId, memoryStorage } from "./app-at";

/*
 * What this browser remembers of a move: the chat somebody opened is their last one, one that came
 * by itself isn't. Whether a chat then comes beside a page is ./route.test.ts.
 */

const [CHAT, OTHER] = [chatId(1), chatId(2)];
const FILE = "f0000000-0000-4000-8000-000000000001";
const HOUR = 60 * 60 * 1000;

const recent = () => recentChatsStore(ALEX, ACME);
const used = () => recent().getSnapshot().chats.map((chat) => chat.id);
const chat = (id: string, patch: Partial<Chat> = {}): Chat => ({ id, title: null, createdBy: ALEX, access: "owner", memberCount: 0, archived: false, ...patch }) as Chat;
/** How the browser came to the page it loads. */
const navigation = (type: string) => vi.stubGlobal("performance", { getEntriesByType: () => [{ type }], now: () => 0 });

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.stubGlobal("innerWidth", 1440);
  navigation("navigate");
  resetRecentChats();
  resetRemembered();
  resetMoves();
  resetColumn();
  newChat.leave();
});

describe("the chat they had last", () => {
  it("is one they opened by a link, and one a link from outside brought", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(used()).toEqual([CHAT]);
    await app.go(at.chat({ id: OTHER }));
    expect(used()).toEqual([OTHER, CHAT]);
    expect(recent().here).toBe(OTHER);
  });

  it("is one they opened where nothing is at the address, too", async () => {
    const app = await appAt("/w/acme/january-plan");
    await app.does(() => showChat(CHAT));
    expect(app.address()).toBe(`/january-plan?chat=${CHAT}`);
    expect(used()).toEqual([CHAT]);
    expect(recent().here).toBe(CHAT);
  });

  it("isn't one that came by itself: the 12 hours go on from when they used it", async () => {
    recent().use(CHAT, true, Date.now() - 11 * HOUR);
    const before = recent().getSnapshot().chats[0]!.usedAt;
    const app = await appAt("/w/acme/inbox");
    expect(await app.go(at.tasks())).toBe(`/tasks?chat=${CHAT}`);
    expect(await app.go(at.designs())).toBe(`/design?chat=${CHAT}`);
    expect(recent().getSnapshot().chats[0]!.usedAt).toBe(before);
  });

  it("isn't used again by loading the page again", async () => {
    recent().use(CHAT, true, Date.now() - 5 * HOUR);
    const before = recent().getSnapshot().chats[0]!.usedAt;
    navigation("reload");
    await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(recent().getSnapshot().chats[0]!.usedAt).toBe(before);
    // One this browser never had open is, however it came.
    await appAt(`/w/acme/tasks?chat=${OTHER}`);
    expect(used()).toEqual([OTHER, CHAT]);
  });

  it("isn't used by going back to it", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    await app.does(() => showChat(OTHER));
    expect(await app.back()).toBe(`/tasks?chat=${CHAT}`);
    expect(used()).toEqual([OTHER, CHAT]);
    // But it is what this tab shows, so it is the one that comes along.
    expect(recent().here).toBe(CHAT);
  });

  it("is theirs alone only where the app knows it is", async () => {
    const app = await appAt("/w/acme/inbox");
    app.queryClient.setQueryData<Chat[]>(chatsListQuery(ACME).queryKey, [chat(CHAT), chat(OTHER, { memberCount: 2 })]);
    expect([knownAsOwn(CHAT), knownAsOwn(OTHER), knownAsOwn(chatId(3))]).toEqual([true, false, undefined]);
    app.queryClient.setQueryData(queryKeys.chat(chatId(3)), chat(chatId(3), { createdBy: "u-sam", access: "view" }));
    expect(knownAsOwn(chatId(3))).toBe(false);
    await app.go({ ...at.activity("/inbox"), search: { chat: CHAT } });
    await app.go({ ...at.activity("/inbox"), search: { chat: OTHER } });
    expect(recent().getSnapshot().chats).toMatchObject([{ id: OTHER, own: false }, { id: CHAT, own: true }]);
  });
});

describe("what Home showed last", () => {
  it("is a chat that had its whole width, until a file or its own page is there", async () => {
    const app = await appAt(`/w/acme?chat=${CHAT}`);
    expect(recent().getSnapshot().home).toBe(CHAT);
    await app.go(at.activity("/inbox"));
    expect(recent().getSnapshot().home).toBe(CHAT);
    await app.go({ ...at.file({ id: FILE }), search: { chat: CHAT } });
    expect(recent().getSnapshot().home).toBeNull();
    await app.go({ ...at.home(), search: { chat: OTHER } });
    expect(recent().getSnapshot().home).toBe(OTHER);
    await app.go({ ...at.home(), search: { chat: undefined } });
    expect(recent().getSnapshot().home).toBeNull();
  });

  it("isn't a new chat: there is nothing in it to come back to", async () => {
    await appAt("/w/acme?chat=new");
    expect(recent().getSnapshot().home).toBeNull();
  });
});

describe("a new chat", () => {
  it("starts over once another chat was on screen, or none", async () => {
    const app = await appAt("/w/acme/tasks?chat=new");
    newChat.open();
    await app.go(at.designs());
    expect(newChat.get().opened).toBe(true);
    await app.does(() => showChat(CHAT));
    expect(newChat.get().opened).toBe(false);
  });
});

describe("Settings", () => {
  it("takes the chat along like any page, and none comes there by itself", async () => {
    recent().use(CHAT, true);
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(await app.go(at.settings("workspace"))).toBe(`/settings/workspace?chat=${CHAT}`);
    expect(await app.go(at.tasks())).toBe(`/tasks?chat=${CHAT}`);
    const fresh = await appAt("/w/acme/settings/workspace");
    expect(fresh.place()).toMatchObject({ section: "settings", chat: null });
  });
});

describe("what a page put in the chat's place", () => {
  it("goes with that page, and stays while only the chat changes", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    column.lend({ title: "History", content: null });
    await app.go({ to: ".", search: (previous: object) => ({ ...previous, view: "board" }) });
    expect(column.get().guest?.title).toBe("History");
    await app.go(at.designs());
    expect(column.get().guest).toBeNull();
  });
});

describe("someone else who signs in on the same page", () => {
  /** Alex signs out here, and the page asks who is next. */
  const signOut = async (app: Awaited<ReturnType<typeof appAt>>): Promise<Me> => {
    const alex = app.queryClient.getQueryData<Me>(queryKeys.me)!;
    app.queryClient.setQueryData(queryKeys.me, null);
    await app.go({ to: "/sign-in" });
    return { ...alex, user: { ...alex.user, id: "u-sam" } };
  };

  it("has neither the new chat the one before opened nor what stood in the chat's place", async () => {
    const app = await appAt("/w/acme/tasks?chat=new");
    newChat.open();
    column.lend({ title: "Changes from this computer", content: null, stays: true });
    await app.go(at.designs());
    expect([newChat.get().opened, column.get().guest?.title]).toEqual([true, "Changes from this computer"]);
    await signOut(app);
    expect([newChat.get().opened, column.get().guest]).toEqual([false, null]);
  });

  it("goes back to a page the one before had closed the chat on, and it isn't closed for them", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    await app.does(closeChat);
    await app.go(at.activity("/inbox"));
    // There and back, so the page knows how the column was on each.
    await app.back();
    await app.forward();
    const sam = await signOut(app);
    app.queryClient.setQueryData(queryKeys.me, sam);
    await app.back();
    await app.back();
    expect(app.place()).toMatchObject({ section: "tasks", chat: null });
    expect(recent().getSnapshot().closed).toBe(true);
    expect(recentChatsStore("u-sam", ACME).getSnapshot().closed).toBe(false);
  });
});
