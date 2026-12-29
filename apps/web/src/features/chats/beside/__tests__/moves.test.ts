import { beforeEach, describe, expect, it, vi } from "vitest";
import { filesStore } from "@/features/files/files-store";
import { queryKeys } from "@/lib/api/queries";
import type { Chat, Me } from "@/lib/api/types";
import { at } from "@/lib/links";
import { chatsListQuery } from "../../api";
import { draftsOf, NEW_CHAT_DRAFT } from "../../drafts";
import { hearNewChatText } from "../../new-chat-text";
import { recentChatsStore, resetRecentChats } from "../../recent-chats";
import { column, resetColumn } from "../column";
import {
  bringChat,
  canGoBackToPage,
  chatElsewhere,
  chatGone,
  chatKey,
  chatMade,
  closeChat,
  closePage,
  outOfReach,
  openBehind,
  passThroughChats,
  resetMoves,
  showChat,
  showLayout,
  stopPassing,
  togglePage,
  wroteIn,
} from "../moves";
import { newChat } from "../new-chat";
import { chatIsHere, resetRemembered } from "../remember";
import { useChatBeside } from "../use-chat-beside";
import { ACME, ALEX, appAt, chatId, GLOBEX, memoryStorage } from "./app-at";

/*
 * What a person does with the chat beside the page, through the app's own router: opens one, closes
 * it, gives it the whole width, goes through the recent ones. What a link does is ./route.test.ts.
 */

const [CHAT, OTHER, THIRD] = [chatId(1), chatId(2), chatId(3)];
const FILE = "f0000000-0000-4000-8000-000000000001";
const compact = (id: string) => id.replaceAll("-", "");

const recent = (workspaceId = ACME) => recentChatsStore(ALEX, workspaceId);
const had = (id: string, { own = true, ago = 0 } = {}) => recent().use(id, own, Date.now() - ago);
const recentIds = () => recent().getSnapshot().chats.map((chat) => chat.id);

const listed = (id: string, patch: Partial<Chat> = {}): Chat =>
  ({ id, workspaceId: ACME, title: "Launch plan", createdBy: ALEX, access: "owner", memberCount: 0, archived: false, updatedAt: "2026-12-24T08:00:00.000Z", ...patch }) as Chat;

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.stubGlobal("innerWidth", 1440);
  resetRecentChats();
  resetMoves();
  resetRemembered();
  resetColumn();
  for (const workspaceId of [ACME, GLOBEX]) {
    const files = filesStore(workspaceId);
    for (const id of files.getSnapshot().tabs.tabs) files.closeFile(id);
    draftsOf(workspaceId).write(NEW_CHAT_DRAFT, "");
  }
  newChat.leave();
});

/** ⌘J with the cursor on the page: `null` when no chat is on screen. */
const pressJ = (inBox: boolean | null) => () => chatKey({ onScreen: inBox !== null, inBox: inBox === true });

describe("× on the chat", () => {
  it("gives the page the width, and no section brings one until they open one", async () => {
    had(CHAT);
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(await app.does(closeChat)).toBe("/tasks");
    expect(app.place()).toMatchObject({ section: "tasks", chat: null, page: true });
    expect(await app.go(at.designs())).toBe("/design");
    expect(await app.go(at.routines())).toBe("/routines");
    // A reload, or another tab of the app.
    const later = await appAt("/w/acme/tasks");
    expect(later.address()).toBe("/tasks");
    expect(await later.does(pressJ(null))).toBe(`/tasks?chat=${CHAT}`);
    expect(await later.go(at.designs())).toBe(`/design?chat=${CHAT}`);
    expect((await appAt("/w/acme/routines")).address()).toBe(`/routines?chat=${CHAT}`);
  });

  it("is undone by Back, and done again by Forward", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    await app.does(closeChat);
    expect(await app.back()).toBe(`/tasks?chat=${CHAT}`);
    // It is open again, so it is there in the next section.
    expect(recent().getSnapshot().closed).toBe(false);
    expect(await app.forward()).toBe("/tasks");
    expect(recent().getSnapshot().closed).toBe(true);
    expect(await app.go(at.designs())).toBe("/design");
  });

  it("leads to Home's own page where the chat was all of it", async () => {
    const app = await appAt(`/w/acme?chat=${CHAT}`);
    expect(await app.does(closeChat)).toBe("/");
    // Nothing was beside it: that says nothing about the other sections.
    expect(recent().getSnapshot().closed).toBe(false);
  });

  it("isn't there for a chat alone on Chats, and does nothing", async () => {
    const app = await appAt(`/w/acme/chats/${compact(CHAT)}`);
    expect(await app.does(closeChat)).toBe(`/chats/${compact(CHAT)}`);
  });

  it("leaves the file that was beside it on Chats, on its own page", async () => {
    const app = await appAt(`/w/acme/chats/${compact(CHAT)}?file=${FILE}`);
    expect(await app.does(closeChat)).toBe(`/files/${compact(FILE)}`);
    expect(app.place()).toMatchObject({ section: "files", chat: null, page: true });
    expect(recent().getSnapshot().closed).toBe(true);
    expect(await app.back()).toBe(`/chats/${compact(CHAT)}?file=${FILE}`);
  });
});

describe("× on the page", () => {
  it("gives the chat the whole width: on its own page, and Back brings the page", async () => {
    const app = await appAt(`/w/acme/tasks/MKT-1/find-leads?chat=${CHAT}`);
    app.queryClient.setQueryData<Chat[]>(chatsListQuery(ACME).queryKey, [listed(CHAT)]);
    expect(await app.does(closePage)).toBe(`/chats/launch-plan-${compact(CHAT)}`);
    expect(app.place()).toMatchObject({ section: "chats", chat: CHAT, page: false });
    expect(await app.back()).toBe(`/tasks/MKT-1/find-leads?chat=${CHAT}`);
  });

  it("a new chat too", async () => {
    const app = await appAt("/w/acme/tasks?chat=new");
    expect(await app.does(closePage)).toBe("/chats");
    expect(app.place()).toMatchObject({ chat: "new", page: false });
  });

  it("stays in Home where the page was a file", async () => {
    const app = await appAt(`/w/acme/files/launch-plan-${compact(FILE)}?chat=${CHAT}`);
    expect(await app.does(closePage)).toBe(`/?chat=${CHAT}`);
    expect(app.place()).toMatchObject({ section: "files", chat: CHAT, page: false });
    expect(await app.back()).toBe(`/files/launch-plan-${compact(FILE)}?chat=${CHAT}`);
  });

  it("stays in Chats where something was beside the chat there", async () => {
    const app = await appAt(`/w/acme/chats/${compact(CHAT)}?file=${FILE}`);
    expect(await app.does(closePage)).toBe(`/chats/${compact(CHAT)}`);
    expect(await app.back()).toBe(`/chats/${compact(CHAT)}?file=${FILE}`);
  });

  it("isn't there without a chat", async () => {
    const app = await appAt("/w/acme/inbox");
    expect(await app.does(closePage)).toBe("/inbox");
  });
});

describe("a chat they open from a list", () => {
  it("is beside the page they are on, in place of the one there", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(await app.does(() => showChat(OTHER))).toBe(`/tasks?chat=${OTHER}`);
    expect(recentIds()).toEqual([OTHER, CHAT]);
    expect(await app.back()).toBe(`/tasks?chat=${CHAT}`);
  });

  it("opens the column they closed", async () => {
    recent().setClosed(true);
    const app = await appAt("/w/acme/tasks");
    expect(await app.does(() => showChat(OTHER))).toBe(`/tasks?chat=${OTHER}`);
    expect(await app.go(at.designs())).toBe(`/design?chat=${OTHER}`);
    // Back to before they opened it: closed, as it was.
    await app.back();
    expect(await app.back()).toBe("/tasks");
    expect(recent().getSnapshot().closed).toBe(true);
  });

  it("takes the place of Home's own page, and of the page asked for by `?ask=1`", async () => {
    const app = await appAt("/w/acme?ask=1");
    expect(await app.does(() => showChat(CHAT))).toBe(`/?chat=${CHAT}`);
    expect(app.place()).toMatchObject({ section: "files", chat: CHAT, page: false });
  });

  it("opens on Chats while they are there, and a file beside it stays", async () => {
    const app = await appAt(`/w/acme/chats/${compact(CHAT)}?file=${FILE}`);
    expect(await app.does(() => showChat(OTHER))).toBe(`/chats/${compact(OTHER)}?file=${FILE}`);
    expect(await app.does(() => showChat("new"))).toBe(`/chats?file=${FILE}`);
  });

  it("opens beside Settings too", async () => {
    const app = await appAt("/w/acme/settings/workspace");
    expect(await app.does(() => showChat(CHAT))).toBe(`/settings/workspace?chat=${CHAT}`);
  });

  it("keeps the place on the page, and what else the address says", async () => {
    const app = await appAt("/w/acme/inbox?item=approval%3Aa1#comment-7");
    expect(await app.does(() => showChat(CHAT))).toBe(`/inbox?item=approval%3Aa1&chat=${CHAT}#comment-7`);
  });

  it("stays quiet when it is there already", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    const before = app.router.history.length;
    expect(await app.does(() => showChat(CHAT, { focus: true }))).toBe(`/tasks?chat=${CHAT}`);
    expect(app.router.history.length).toBe(before);
  });

  it("gives back a place that was lent", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    column.lend({ title: "History", content: null });
    await app.does(() => showChat(CHAT));
    expect(column.get().guest).toBeNull();
  });
});

describe("⌘-click on a chat", () => {
  it("opens a tab of the browser, and they stay where they are", async () => {
    const opened = vi.fn();
    vi.stubGlobal("open", opened);
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(await app.does(() => openBehind({ id: OTHER, title: "Launch plan" }, "acme"))).toBe(`/tasks?chat=${CHAT}`);
    expect(opened).toHaveBeenCalledWith(`/w/acme/chats/launch-plan-${compact(OTHER)}`, "_blank", "noopener");
  });
});

describe("⌘J", () => {
  it("brings the chat this tab showed last, else a new one", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    await app.does(closeChat);
    expect(await app.does(pressJ(null))).toBe(`/tasks?chat=${CHAT}`);
    resetRecentChats();
    sessionStorage.clear();
    localStorage.clear();
    const fresh = await appAt("/w/acme/inbox");
    expect(await fresh.does(pressJ(null))).toBe("/inbox?chat=new");
  });

  it("brings it although it is another person's: they asked for it", async () => {
    had(CHAT, { own: false });
    recent().showed(CHAT);
    const app = await appAt("/w/acme/inbox");
    expect(await app.does(pressJ(null))).toBe(`/inbox?chat=${CHAT}`);
  });

  it("puts the cursor in the box of the one on screen, and closes it from there", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(await app.does(pressJ(false))).toBe(`/tasks?chat=${CHAT}`);
    expect(await app.does(pressJ(true))).toBe("/tasks");
  });

  it("closes nothing where the chat is all there is", async () => {
    const app = await appAt(`/w/acme/chats/${compact(CHAT)}`);
    expect(await app.does(pressJ(true))).toBe(`/chats/${compact(CHAT)}`);
  });

  it("gives back a place that was lent, and the chat stays", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    column.lend({ title: "History", content: null });
    expect(await app.does(pressJ(null))).toBe(`/tasks?chat=${CHAT}`);
    expect(column.get().guest).toBeNull();
    // Without a chat behind it, one opens.
    const none = await appAt("/w/acme/inbox");
    column.lend({ title: "History", content: null });
    recent().showed(CHAT);
    expect(await none.does(pressJ(null))).toBe(`/inbox?chat=${CHAT}`);
    expect(column.get().guest).toBeNull();
  });
});

describe("⌥⌘B and the layouts of the workspace's menu", () => {
  it("shows the chat alone, and goes back to the page with it", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(await app.does(togglePage)).toBe(`/chats/${compact(CHAT)}`);
    expect(await app.does(togglePage)).toBe(`/tasks?chat=${CHAT}`);
    // Another chat by then: that one is beside the page.
    await app.does(togglePage);
    await app.does(() => showChat(OTHER));
    expect(await app.does(togglePage)).toBe(`/tasks?chat=${OTHER}`);
  });

  it("goes back to a file beside a chat on Chats, and to one in Home", async () => {
    const chats = await appAt(`/w/acme/chats/${compact(CHAT)}?file=${FILE}`);
    expect(await chats.does(togglePage)).toBe(`/chats/${compact(CHAT)}`);
    expect(await chats.does(togglePage)).toBe(`/chats/${compact(CHAT)}?file=${FILE}`);
    const home = await appAt(`/w/acme/files/launch-plan-${compact(FILE)}?chat=${CHAT}`);
    expect(await home.does(togglePage)).toBe(`/?chat=${CHAT}`);
    expect(await home.does(togglePage)).toBe(`/files/launch-plan-${compact(FILE)}?chat=${CHAT}`);
  });

  it("shows the last chat alone where none is on screen, and goes back to that page with it", async () => {
    recent().showed(CHAT);
    const app = await appAt("/w/acme/inbox?item=approval%3Aa1");
    expect(await app.does(togglePage)).toBe(`/chats/${compact(CHAT)}`);
    expect(canGoBackToPage()).toBe(true);
    expect(await app.does(togglePage)).toBe(`/inbox?item=approval%3Aa1&chat=${CHAT}`);
  });

  it("goes back to Home's own page without it: nothing stands beside a chat there", async () => {
    recent().showed(CHAT);
    const app = await appAt("/w/acme");
    expect(await app.does(togglePage)).toBe(`/chats/${compact(CHAT)}`);
    expect(canGoBackToPage()).toBe(false);
    expect(await app.does(togglePage)).toBe("/");
    // They closed nothing.
    expect(recent().getSnapshot().closed).toBe(false);
  });

  it("has nothing to go back to for a chat that was always alone", async () => {
    const app = await appAt(`/w/acme/chats/${compact(CHAT)}`);
    expect(await app.does(togglePage)).toBe(`/chats/${compact(CHAT)}`);
  });

  it("doesn't go back to a page of the person who was signed in here before", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(await app.does(togglePage)).toBe(`/chats/${compact(CHAT)}`);
    expect(canGoBackToPage()).toBe(true);
    const alex = app.queryClient.getQueryData<Me>(queryKeys.me)!;
    app.queryClient.setQueryData(queryKeys.me, { ...alex, user: { ...alex.user, id: "u-sam" } });
    await app.go(at.chat({ id: OTHER }));
    expect(canGoBackToPage()).toBe(false);
    expect(await app.does(togglePage)).toBe(`/chats/${compact(OTHER)}`);
  });

  it("Chat and page, Page only, Chat only", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(await app.does(() => showLayout("page"))).toBe("/tasks");
    expect(await app.does(() => showLayout("page"))).toBe("/tasks");
    expect(await app.does(() => showLayout("both"))).toBe(`/tasks?chat=${CHAT}`);
    expect(await app.does(() => showLayout("chat"))).toBe(`/chats/${compact(CHAT)}`);
    expect(await app.does(() => showLayout("chat"))).toBe(`/chats/${compact(CHAT)}`);
    expect(await app.does(() => showLayout("both"))).toBe(`/tasks?chat=${CHAT}`);
    await app.does(() => showLayout("chat"));
    // From the chat alone to the page alone: the chat is closed.
    expect(await app.does(() => showLayout("page"))).toBe("/tasks");
    expect(recent().getSnapshot().closed).toBe(true);
  });

  it("Chat and page brings the new chat that an empty page kept away", async () => {
    const app = await appAt("/w/acme/tasks?chat=new");
    column.pageIsEmpty();
    expect(app.says(useChatBeside).chat).toBeNull();
    expect(await app.does(() => showLayout("both"))).toBe("/tasks?chat=new");
    expect(app.says(useChatBeside).chat).toBe("new");
    // From the chat alone, back to that page, too.
    newChat.leave();
    expect(await app.does(() => showLayout("chat"))).toBe("/chats");
    expect(await app.does(() => showLayout("both"))).toBe("/tasks?chat=new");
    expect(app.says(useChatBeside).chat).toBe("new");
  });

  it("Page only, for what was beside a chat on Chats: its page in Home", async () => {
    const app = await appAt(`/w/acme/chats/${compact(CHAT)}?file=${FILE}`);
    await app.does(() => showLayout("chat"));
    expect(await app.does(() => showLayout("page"))).toBe(`/files/${compact(FILE)}`);
  });
});

describe("⌃Tab through the recent chats", () => {
  const all = () => true;

  it("goes from the last one to the one before it, and back, as one step in the history", async () => {
    had(THIRD, { ago: 3 });
    had(OTHER, { ago: 2 });
    had(CHAT, { ago: 1 });
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    const before = app.router.history.length;
    expect(await app.does(() => passThroughChats(1, all))).toBe(`/tasks?chat=${OTHER}`);
    expect(await app.does(() => passThroughChats(1, all))).toBe(`/tasks?chat=${THIRD}`);
    // Passing one by doesn't make it a chat they used: the order holds while ⌃ is down.
    expect(recentIds()).toEqual([CHAT, OTHER, THIRD]);
    stopPassing();
    expect(recentIds()).toEqual([THIRD, CHAT, OTHER]);
    expect(app.router.history.length).toBe(before + 1);
    expect(await app.back()).toBe(`/tasks?chat=${CHAT}`);
  });

  it("goes the other way with ⇧, round the end, and past what isn't in the list of chats", async () => {
    had(THIRD, { ago: 3 });
    had(OTHER, { ago: 2 });
    had(CHAT, { ago: 1 });
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(await app.does(() => passThroughChats(-1, (id) => id !== THIRD))).toBe(`/tasks?chat=${OTHER}`);
    expect(await app.does(() => passThroughChats(1, all))).toBe(`/tasks?chat=${CHAT}`);
    stopPassing();
  });

  it("does nothing without a chat, or with only this one", async () => {
    const app = await appAt("/w/acme/inbox");
    expect(await app.does(() => passThroughChats(1, all))).toBe("/inbox");
    const one = await appAt(`/w/acme/inbox?chat=${CHAT}`);
    expect(await one.does(() => passThroughChats(1, all))).toBe(`/inbox?chat=${CHAT}`);
    stopPassing();
  });
});

describe("the first message of a new chat", () => {
  it("puts the chat it made in the address, in place of the new one", async () => {
    const app = await appAt("/w/acme/tasks?chat=new");
    const before = app.router.history.length;
    expect(await app.does(() => chatMade(CHAT, ACME))).toBe(`/tasks?chat=${CHAT}`);
    expect(app.router.history.length).toBe(before);
    const chats = await appAt("/w/acme/chats");
    expect(await chats.does(() => chatMade(CHAT, ACME))).toBe(`/chats/${compact(CHAT)}`);
  });

  it("doesn't call them back from another chat, from none, or from another workspace", async () => {
    const other = await appAt(`/w/acme/tasks?chat=${OTHER}`);
    expect(await other.does(() => chatMade(CHAT, ACME))).toBe(`/tasks?chat=${OTHER}`);
    const none = await appAt("/w/acme/inbox");
    expect(await none.does(() => chatMade(CHAT, ACME))).toBe("/inbox");
    const moved = await appAt("/w/blue-fern/tasks?chat=new");
    expect(moved.place()).toMatchObject({ workspace: GLOBEX, chat: "new" });
    expect(await moved.does(() => chatMade(CHAT, ACME))).toBe("/w/blue-fern/tasks?chat=new");
  });
});

describe("a chat they wrote in", () => {
  it("is their last one, and theirs alone when the message made it", async () => {
    const app = await appAt("/w/acme/tasks?chat=new");
    await app.does(() => chatMade(CHAT, ACME));
    await app.does(() => wroteIn(CHAT, ACME, true));
    expect(recent().getSnapshot().chats).toMatchObject([{ id: CHAT, own: true }]);
    expect(recent().here).toBe(CHAT);
    // So it comes along, and comes by itself the next time.
    expect((await appAt("/w/acme/design")).address()).toBe(`/design?chat=${CHAT}`);
  });

  it("doesn't take the place of another they have on screen by now", async () => {
    had(OTHER);
    const app = await appAt(`/w/acme/tasks?chat=${OTHER}`);
    expect(await app.does(() => wroteIn(CHAT, ACME, true))).toBe(`/tasks?chat=${OTHER}`);
    expect(recent().getSnapshot().chats).toMatchObject([{ id: OTHER }, { id: CHAT, own: true }]);
    expect(recent().here).toBe(OTHER);
  });

  it("never opens the column they closed while the message waited", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    await app.does(closeChat);
    expect(await app.does(() => wroteIn(CHAT, ACME))).toBe("/tasks");
    expect(recent().getSnapshot().closed).toBe(true);
    expect(await app.go(at.designs())).toBe("/design");
    expect(await app.does(pressJ(null))).toBe(`/design?chat=${CHAT}`);
  });

  it("counts in the workspace it was sent from", async () => {
    const app = await appAt("/w/blue-fern/inbox");
    await app.does(() => wroteIn(CHAT, ACME, true));
    expect(recent(GLOBEX).getSnapshot().chats).toEqual([]);
    expect(recent().getSnapshot().chats).toMatchObject([{ id: CHAT, own: true }]);
  });
});

describe("a chat that goes", () => {
  /** Two chats that aren't there for this person: they never load. */
  const NOT_THEIRS = { opens: (id: string) => id !== CHAT && id !== THIRD };
  /** An item in the Inbox with a chat of its own. */
  const item = (id: string, chat: string) => ({ ...at.activity("/inbox"), search: { item: id, chat } });

  it("while on screen: a new one takes its place, and it isn't remembered", async () => {
    had(OTHER);
    had(CHAT);
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    const before = app.router.history.length;
    expect(await app.does(() => chatGone(CHAT))).toBe("/tasks?chat=new");
    expect(app.router.history.length).toBe(before);
    expect(recentIds()).toEqual([OTHER]);
    const chats = await appAt(`/w/acme/chats/${compact(CHAT)}`);
    expect(await chats.does(() => chatGone(CHAT))).toBe("/chats");
    const elsewhere = await appAt(`/w/acme/tasks?chat=${OTHER}`);
    expect(await elsewhere.does(() => chatGone(CHAT))).toBe(`/tasks?chat=${OTHER}`);
  });

  it("that a link brought beside a page and they can't open goes without a trace", async () => {
    const app = await appAt(`/w/acme/inbox?item=approval%3Aa1&chat=${CHAT}`, NOT_THEIRS);
    const before = app.router.history.length;
    expect(await app.does(() => outOfReach(CHAT))).toBe("/inbox?item=approval%3Aa1");
    expect(app.router.history.length).toBe(before);
    expect(recentIds()).toEqual([]);
    expect(recent().getSnapshot().closed).toBe(false);
  });

  it("leaves the page with the chat it would have had without that link", async () => {
    had(OTHER);
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`, NOT_THEIRS);
    expect(await app.does(() => outOfReach(CHAT))).toBe(`/tasks?chat=${OTHER}`);
  });

  it("never opens the column they closed: a link they can't open is no chat they opened", async () => {
    had(OTHER);
    recent().setClosed(true);
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`, NOT_THEIRS);
    expect(await app.does(() => outOfReach(CHAT))).toBe("/tasks");
    expect(recent().getSnapshot().closed).toBe(true);
    expect(await app.go(at.designs())).toBe("/design");
    // One they can open does.
    const theirs = await appAt(`/w/acme/tasks?chat=${OTHER}`);
    expect(await theirs.does(closeChat)).toBe("/tasks");
    expect((await appAt(`/w/acme/history?chat=${OTHER}`)).address()).toBe(`/history?chat=${OTHER}`);
    expect(recent().getSnapshot().closed).toBe(false);
  });

  it("gives its place back to the chat they had, where an item brought it", async () => {
    const app = await appAt(`/w/acme/inbox?chat=${OTHER}`, NOT_THEIRS);
    expect(await app.go(item("approval:a1", CHAT))).toBe(`/inbox?item=approval%3Aa1&chat=${CHAT}`);
    expect(await app.does(() => outOfReach(CHAT))).toBe(`/inbox?item=approval%3Aa1&chat=${OTHER}`);
    // Two in a row, the second before anything was heard of the first.
    await app.go(item("approval:a1", CHAT));
    await app.go(item("approval:a2", THIRD));
    expect(await app.does(() => outOfReach(THIRD))).toBe(`/inbox?item=approval%3Aa2&chat=${OTHER}`);
    // It is still the one ⌘J brings.
    await app.does(closeChat);
    expect(await app.does(pressJ(null))).toBe(`/inbox?item=approval%3Aa2&chat=${OTHER}`);
  });

  it("does so too when the app knew before the page was there", async () => {
    const app = await appAt(`/w/acme/inbox?chat=${OTHER}`, NOT_THEIRS);
    const move = () => {
      void app.router.navigate(item("approval:a1", CHAT) as never);
      outOfReach(CHAT);
    };
    expect(await app.does(move)).toBe(`/inbox?item=approval%3Aa1&chat=${OTHER}`);
    // Nothing to give back in another workspace: this one's chats stay here. Its page is there by now, the move isn't over.
    const stop = app.router.subscribe("onLoad", () => {
      stop();
      outOfReach(CHAT);
    });
    await app.go({ to: "/w/$workspace/inbox", params: { workspace: "blue-fern" }, search: { chat: CHAT } });
    expect(await app.does(() => undefined)).toBe("/w/blue-fern/inbox");
  });

  it("stays where they asked for it, to say why; what they had comes back with ⌘J", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${OTHER}`, NOT_THEIRS);
    expect(await app.does(() => showChat(CHAT))).toBe(`/tasks?chat=${CHAT}`);
    expect(await app.does(() => outOfReach(CHAT))).toBe(`/tasks?chat=${CHAT}`);
    expect(recentIds()).toEqual([OTHER]);
    // It comes along like any chat, until they close it.
    expect(await app.go(at.designs())).toBe(`/design?chat=${CHAT}`);
    await app.does(closeChat);
    expect(await app.does(pressJ(null))).toBe(`/design?chat=${OTHER}`);
    // The app knew already, from the time before.
    const again = () => {
      showChat(CHAT);
      outOfReach(CHAT);
    };
    expect(await app.does(again)).toBe(`/design?chat=${CHAT}`);
    // Later, by Back, it is one that came with the page.
    await app.go({ ...at.tasks(), search: { chat: OTHER } });
    expect(await app.back()).toBe(`/design?chat=${CHAT}`);
    expect(await app.does(() => outOfReach(CHAT))).toBe(`/design?chat=${OTHER}`);
  });

  it("counts once it opens after all, for someone who asked for access", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${OTHER}`, NOT_THEIRS);
    await app.does(() => showChat(CHAT));
    outOfReach(CHAT);
    expect([recent().here, recentIds()]).toEqual([OTHER, [OTHER]]);
    chatIsHere(CHAT);
    expect([recent().here, recentIds()]).toEqual([CHAT, [CHAT, OTHER]]);
  });

  it("gives its place to a new one where they only asked for the last one they had", async () => {
    recent().showed(CHAT);
    const app = await appAt("/w/acme/history", NOT_THEIRS);
    expect(await app.does(pressJ(null))).toBe(`/history?chat=${CHAT}`);
    const before = app.router.history.length;
    expect(await app.does(() => outOfReach(CHAT))).toBe("/history?chat=new");
    expect(app.router.history.length).toBe(before);
    // Alone too, and then with the page.
    recent().showed(CHAT);
    const alone = await appAt("/w/acme/history", NOT_THEIRS);
    expect(await alone.does(togglePage)).toBe(`/chats/${compact(CHAT)}`);
    expect(await alone.does(() => outOfReach(CHAT))).toBe("/chats");
    expect(await alone.does(togglePage)).toBe("/history?chat=new");
  });

  it("alone it stays, to say why", async () => {
    for (const [url, address] of [
      [`/w/acme/chats/${compact(CHAT)}`, `/chats/${compact(CHAT)}`],
      [`/w/acme?chat=${CHAT}`, `/?chat=${CHAT}`],
    ] as const) {
      const app = await appAt(url, NOT_THEIRS);
      expect(await app.does(() => outOfReach(CHAT)), url).toBe(address);
    }
  });

  it("leads to Home's own page where Home had only shown it last", async () => {
    recent().setHome(CHAT);
    const app = await appAt("/w/acme/inbox", NOT_THEIRS);
    expect(await app.go(at.home())).toBe(`/?chat=${CHAT}`);
    expect(await app.does(() => outOfReach(CHAT))).toBe("/");
    await app.go(at.activity("/inbox"));
    expect(await app.go(at.home())).toBe("/");
  });

  it("that is another workspace's: beside a page it goes, alone it opens in its own", async () => {
    const inIts = { opens: (_: string, workspaceId: string | null) => workspaceId === GLOBEX };
    const beside = await appAt(`/w/acme/history?chat=${CHAT}`, inIts);
    expect(await beside.does(() => chatElsewhere(CHAT, "blue-fern"))).toBe("/history");
    for (const alone of [`/w/acme/chats/${compact(CHAT)}`, `/w/acme?chat=${CHAT}`]) {
      const app = await appAt(alone, inIts);
      const before = app.router.history.length;
      expect(await app.does(() => chatElsewhere(CHAT, "blue-fern")), alone).toBe(`/w/blue-fern/chats/${compact(CHAT)}`);
      expect(app.router.history.length).toBe(before);
    }
    // It isn't one of the chats they had here, and the one its own workspace showed last.
    expect(recentIds()).toEqual([]);
    expect(recent(GLOBEX).here).toBe(CHAT);
  });
});

describe("a question about something on the page", () => {
  it("goes to the chat beside it, or brings a new one", async () => {
    const beside = await appAt(`/w/acme/inbox?chat=${CHAT}`);
    expect(await beside.does(bringChat)).toBe(`/inbox?chat=${CHAT}`);
    const none = await appAt("/w/acme/inbox");
    expect(await none.does(bringChat)).toBe("/inbox?chat=new");
    // They asked for it: it comes along.
    expect(await none.go(at.designs())).toBe("/design?chat=new");
  });
});

describe("words for a new chat", () => {
  const written = (workspaceId = ACME) => draftsOf(workspaceId).get(NEW_CHAT_DRAFT).text;
  /** What the message box does as the person types. */
  const type = (text: string) => draftsOf(ACME).write(NEW_CHAT_DRAFT, text);

  it("typed and not sent, stay through five moves, a reload and another workspace", async () => {
    const app = await appAt("/w/acme/tasks");
    type("Which of these can wait");
    for (const [target, path] of [
      [at.designs(), "/design"],
      [at.activity("/inbox"), "/inbox"],
      [at.routines(), "/routines"],
      [at.activity("/plugins"), "/plugins"],
      [at.tasks(), "/tasks"],
    ] as const) {
      expect(await app.go(target), path).toBe(`${path}?chat=new`);
    }
    expect(written()).toBe("Which of these can wait");
    // A reload: the store of what is written is read again, and the address has the new chat.
    expect((await appAt("/w/acme/tasks?chat=new")).address()).toBe("/tasks?chat=new");
    const away = await appAt("/w/blue-fern/tasks");
    expect(away.address()).toBe("/w/blue-fern/tasks?chat=new");
    expect(written(GLOBEX)).toBe("");
    expect(written()).toBe("Which of these can wait");
  });

  it("are what they had last: ⌘J and the next section bring the new chat back, not the one before it", async () => {
    had(CHAT);
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    await app.does(() => showChat("new"));
    type("Which of these can wait");
    await app.does(closeChat);
    expect(await app.does(pressJ(null))).toBe("/tasks?chat=new");
    // A visit elsewhere without a chat, then a section that opens with one.
    expect((await appAt("/w/acme/design")).address()).toBe("/design?chat=new");
    // Nothing in it any more: the chat before it is the last one again.
    type("");
    newChat.leave();
    expect((await appAt("/w/acme/design")).address()).toBe(`/design?chat=${CHAT}`);
  });

  it("left by a button go into the one that is there already, after what they typed", async () => {
    const app = await appAt("/w/acme/tasks?chat=new");
    type("Look at this.");
    const heard: string[] = [];
    const stop = hearNewChatText({ chatId: null, inPanel: true }, (text) => heard.push(text));
    expect(await app.does(() => showChat("new", { text: "Use the Acme database." }))).toBe("/tasks?chat=new");
    stop();
    expect(heard).toEqual(["Use the Acme database."]);
  });
});
