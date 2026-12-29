import { beforeEach, describe, expect, it, vi } from "vitest";
import { filesStore } from "@/features/files/files-store";
import { at } from "@/lib/links";
import { recentChatsStore, resetRecentChats } from "../../recent-chats";
import { newChat } from "../new-chat";
import { ACME, ALEX, appAt, chatId, GLOBEX, memoryStorage } from "./app-at";

/*
 * The chat beside the page, through the app's own router: which links take it along and which drop
 * it, and what a section opens with. Drawing is ./chat-beside.test.ts.
 */

const [CHAT, OTHER, THIRD] = [chatId(1), chatId(2), chatId(3)];
const FILE = "f0000000-0000-4000-8000-000000000001";
const compact = (id: string) => id.replaceAll("-", "");

const recent = () => recentChatsStore(ALEX, ACME);
/** The chat they had last, theirs alone unless a test says otherwise. */
const had = (id: string, { own = true, ago = 0 } = {}) => recent().use(id, own, Date.now() - ago);

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.stubGlobal("innerWidth", 1440);
  resetRecentChats();
  const files = filesStore(ACME);
  for (const id of files.getSnapshot().tabs.tabs) files.closeFile(id);
  newChat.leave();
});

describe("a link and the chat beside the page", () => {
  it("keeps it when it says nothing about it, in every section", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    for (const [target, path] of [
      [at.designs(), "/design"],
      [at.routines(), "/routines"],
      [at.activity("/plugins"), "/plugins"],
      [at.activity("/inbox"), "/inbox"],
      [at.guide(), "/guide"],
      [at.task({ id: "MKT-1", title: "Find leads" }), "/tasks/MKT-1/find-leads"],
    ] as const) {
      expect(app.link(target), path).toBe(`${path}?chat=${CHAT}`);
    }
    expect(await app.go(at.designs())).toBe(`/design?chat=${CHAT}`);
    expect(await app.go(at.activity("/inbox"))).toBe(`/inbox?chat=${CHAT}`);
    expect(app.place()).toMatchObject({ section: "inbox", chat: CHAT, page: true });
  });

  it("keeps it beside a page's own search, which stays too", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(await app.go({ ...at.activity("/inbox"), search: { item: "approval:a1" } })).toBe(`/inbox?item=approval%3Aa1&chat=${CHAT}`);
    expect(await app.go({ to: ".", search: (previous: object) => ({ ...previous, item: "approval:a2" }) })).toBe(`/inbox?item=approval%3Aa2&chat=${CHAT}`);
    expect(await app.go({ to: ".", search: {} })).toBe(`/inbox?chat=${CHAT}`);
    // A repo's page in Home keeps its tab in the address.
    const repo = await appAt(`/w/acme/files/api-${compact(FILE)}?tab=branches&chat=${CHAT}`);
    expect(repo.router.state.location.search).toEqual({ tab: "branches", chat: CHAT });
    expect(await repo.go({ to: ".", search: (previous: object) => ({ ...previous, tab: undefined }) })).toBe(`/files/api-${compact(FILE)}?chat=${CHAT}`);
  });

  it("keeps it where nothing is at the address, such as a page that is gone", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    const gone = { to: "/w/$workspace/$", params: { workspace: "acme", _splat: "january-plan" } };
    expect(await app.go(gone)).toBe(`/january-plan?chat=${CHAT}`);
    expect(app.place()).toMatchObject({ section: null, chat: CHAT, page: true });
    expect(await app.go(at.designs())).toBe(`/design?chat=${CHAT}`);
    // A new one that came by itself, with nothing in it, stays behind there as on any other page.
    had(CHAT, { ago: 13 * 60 * 60 * 1000 });
    const fresh = await appAt("/w/acme/tasks");
    expect(fresh.address()).toBe("/tasks?chat=new");
    expect(await fresh.go(gone)).toBe("/january-plan");
  });

  it("drops it when it says so", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(app.link({ ...at.designs(), search: { chat: undefined } })).toBe("/design");
    expect(await app.go({ to: ".", search: (previous: object) => ({ ...previous, chat: undefined }) })).toBe("/tasks");
    expect(app.place()).toMatchObject({ section: "tasks", chat: null, page: true });
  });

  it("puts another in its place when it names one", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(await app.go({ ...at.activity("/inbox"), search: { chat: OTHER } })).toBe(`/inbox?chat=${OTHER}`);
  });

  it("leaves it out of Chats, where the chat is in the path", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(await app.go(at.chat({ id: OTHER, title: "Launch plan" }))).toBe(`/chats/launch-plan-${compact(OTHER)}`);
    expect(app.place()).toEqual({ workspace: ACME, section: "chats", chat: OTHER, page: false });
  });

  it("doesn't take it to another workspace, whatever the link says", async () => {
    const app = await appAt(`/w/acme/activity?chat=${CHAT}`);
    await app.go({ ...at.activity("/inbox"), search: { chat: CHAT } });
    expect(await app.go({ to: "/w/$workspace/inbox", params: { workspace: "blue-fern" }, search: {} })).toBe("/w/blue-fern/inbox");
    expect(app.place()).toEqual({ workspace: GLOBEX, section: "inbox", chat: null, page: true });
  });

  it("opens the one a link to another workspace names itself", async () => {
    const app = await appAt(`/w/acme/activity?chat=${CHAT}`);
    await app.go({ ...at.activity("/inbox"), search: { chat: CHAT } });
    expect(await app.go({ to: "/w/$workspace/inbox", params: { workspace: "blue-fern" }, search: { chat: OTHER } })).toBe(`/w/blue-fern/inbox?chat=${OTHER}`);
  });

  it("knows nothing of a chat that isn't one", async () => {
    const app = await appAt("/w/acme/inbox?chat=nonsense");
    expect(app.place()).toMatchObject({ section: "inbox", chat: null, page: true });
    expect(app.link(at.activity("/inbox"))).toBe("/inbox");
    // It goes out of the address, so no page takes it for one: Home would make room for that chat.
    expect(app.address()).toBe("/inbox");
    for (const [made, right] of [["/w/acme?chat=nonsense", "/"], ["/w/acme?chat=", "/"], [`/w/acme/history?chat=${CHAT}&chat=${CHAT}`, "/history"], [`/w/acme/chats/${compact(CHAT)}?chat=nonsense`, `/chats/${compact(CHAT)}`]]) {
      const page = await appAt(made!);
      expect(page.address(), made).toBe(right);
      expect(page.router.history.length, made).toBe(1);
    }
  });
});

describe("a chat that has the whole width", () => {
  it("was the page itself: it stays behind", async () => {
    const app = await appAt(`/w/acme/chats/launch-plan-${compact(CHAT)}`);
    expect(app.place()).toMatchObject({ chat: CHAT, page: false });
    expect(app.link(at.activity("/inbox"))).toBe("/inbox");
    const home = await appAt(`/w/acme?chat=${CHAT}`);
    expect(home.place()).toMatchObject({ section: "files", chat: CHAT, page: false });
    expect(home.link(at.activity("/inbox"))).toBe("/inbox");
  });

  it("makes room in Home for the file you open", async () => {
    const app = await appAt(`/w/acme?chat=${CHAT}`);
    expect(await app.go(at.file({ id: FILE, name: "Launch plan.md" }))).toBe(`/files/launch-plan-${compact(FILE)}?chat=${CHAT}`);
    expect(app.place()).toMatchObject({ section: "files", chat: CHAT, page: true });
  });

  it("comes along from Chats once a file is beside it", async () => {
    const app = await appAt(`/w/acme/chats/${compact(CHAT)}?file=${FILE}`);
    expect(app.place()).toEqual({ workspace: ACME, section: "chats", chat: CHAT, page: true });
    expect(await app.go(at.activity("/inbox"))).toBe(`/inbox?chat=${CHAT}`);
  });

  it("keeps the file beside it when another chat opens in Chats", async () => {
    const app = await appAt(`/w/acme/chats/${compact(CHAT)}?file=${FILE}`);
    expect(await app.go(at.chat({ id: OTHER }))).toBe(`/chats/${compact(OTHER)}?file=${FILE}`);
    expect(await app.go({ ...at.chat({ id: OTHER }), search: { file: undefined } })).toBe(`/chats/${compact(OTHER)}`);
  });
});

describe("arriving in a section that has a chat beside it from the start", () => {
  const SECTIONS = [
    [at.tasks(), "/tasks"],
    [at.designs(), "/design"],
    [at.design({ id: FILE, name: "Invite screen" }), `/design/invite-screen-${compact(FILE)}`],
    [at.routines(), "/routines"],
    [at.activity("/plugins"), "/plugins"],
  ] as const;

  it("opens the chat they had last", async () => {
    had(CHAT);
    for (const [target, path] of SECTIONS) {
      const app = await appAt("/w/acme/inbox");
      expect(await app.go(target), path).toBe(`${path}?chat=${CHAT}`);
    }
  });

  it("opens a new one when there is none", async () => {
    const app = await appAt("/w/acme/inbox");
    expect(await app.go(at.tasks())).toBe("/tasks?chat=new");
    expect(app.place()).toMatchObject({ chat: "new", page: true });
  });

  it("does so for a link from outside and a reload too, and keeps the place on the page", async () => {
    had(CHAT);
    const app = await appAt("/w/acme/tasks/MKT-1/find-leads#comment-7");
    expect(app.address()).toBe(`/tasks/MKT-1/find-leads?chat=${CHAT}#comment-7`);
    const same = await appAt(`/w/acme/tasks?chat=${OTHER}`);
    expect(same.address()).toBe(`/tasks?chat=${OTHER}`);
  });

  it("never opens one with other people in it, or one that is archived or gone", async () => {
    had(CHAT);
    had(OTHER, { own: false });
    const app = await appAt("/w/acme/tasks");
    expect(app.address()).toBe("/tasks?chat=new");
    // Deleted: it isn't remembered any more, and the one before it is the last.
    recent().forget([OTHER]);
    expect((await appAt("/w/acme/tasks")).address()).toBe(`/tasks?chat=${CHAT}`);
    // The list of chats says it isn't theirs alone.
    recent().sync([]);
    expect((await appAt("/w/acme/tasks")).address()).toBe("/tasks?chat=new");
  });

  it("starts over after 12 hours, although they keep going to Tasks", async () => {
    const hour = 60 * 60 * 1000;
    had(CHAT, { ago: 11 * hour });
    const app = await appAt("/w/acme/tasks");
    expect(app.address()).toBe(`/tasks?chat=${CHAT}`);
    expect(app.router.state.location.state.cameByItself).toBe(true);
    vi.useFakeTimers({ now: Date.now() + 2 * hour, toFake: ["Date"] });
    try {
      expect((await appAt("/w/acme/tasks")).address()).toBe("/tasks?chat=new");
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens none after they closed it, on any of them, until they open one", async () => {
    had(CHAT);
    recent().setClosed(true);
    for (const [, path] of SECTIONS) expect((await appAt(`/w/acme${path}`)).address(), path).toBe(path);
    had(CHAT);
    expect((await appAt("/w/acme/tasks")).address()).toBe(`/tasks?chat=${CHAT}`);
  });

  it("opens none in a window under 1160, or where the side panel would have to go", async () => {
    vi.stubGlobal("innerWidth", 1159);
    expect((await appAt("/w/acme/tasks")).address()).toBe("/tasks");
    vi.stubGlobal("innerWidth", 1160);
    expect((await appAt("/w/acme/tasks")).address()).toBe("/tasks?chat=new");
    localStorage.setItem("otterflo.shell.side-panel-width", "480");
    expect((await appAt("/w/acme/tasks")).address()).toBe("/tasks");
    localStorage.setItem("otterflo.shell.side-panel", "false");
    expect((await appAt("/w/acme/tasks")).address()).toBe("/tasks?chat=new");
  });

  it("isn't every section: Inbox, Home's own page and a file open without one", async () => {
    had(CHAT);
    for (const path of ["/inbox", "/", "/guide", `/files/launch-plan-${compact(FILE)}`]) {
      const app = await appAt(`/w/acme${path === "/" ? "" : path}`);
      expect(app.address(), path).toBe(path);
    }
  });

  it("leaves the chat alone within the section", async () => {
    had(CHAT);
    const app = await appAt("/w/acme/tasks");
    // They took it away with Back, or a page of the section had none: no move within it brings one.
    await app.go({ to: ".", search: { chat: undefined } });
    expect(await app.go(at.allTasks())).toBe("/tasks/all");
  });

  it("Back leads to where they came from, and Forward to the page with its chat", async () => {
    had(CHAT);
    const app = await appAt("/w/acme/inbox");
    await app.go(at.tasks());
    expect(app.address()).toBe(`/tasks?chat=${CHAT}`);
    expect(await app.back()).toBe("/inbox");
    expect(await app.forward()).toBe(`/tasks?chat=${CHAT}`);
  });

  it("Back undoes closing and opening, without one coming by itself", async () => {
    had(CHAT);
    const app = await appAt("/w/acme/tasks");
    await app.go({ to: ".", search: { chat: undefined } });
    expect(await app.back()).toBe(`/tasks?chat=${CHAT}`);
    expect(await app.forward()).toBe("/tasks");
    // Nor from another section.
    await app.go({ ...at.activity("/inbox"), search: {} });
    expect(await app.back()).toBe("/tasks");
  });

  it("only looks while the mouse is over a link", async () => {
    const app = await appAt("/w/acme/inbox");
    await app.router.preloadRoute(at.tasks() as never);
    expect(app.address()).toBe("/inbox");
    expect(recent().getSnapshot().chats).toEqual([]);
  });
});

describe("a new chat that came by itself", () => {
  it("stays within the section and is left behind by the next", async () => {
    const app = await appAt("/w/acme/tasks");
    expect(await app.go(at.allTasks())).toBe("/tasks/all?chat=new");
    expect(app.link(at.activity("/inbox"))).toBe("/inbox");
    expect(await app.go(at.activity("/inbox"))).toBe("/inbox");
  });

  it("makes way for the chat they had last", async () => {
    const app = await appAt("/w/acme/tasks");
    expect(app.address()).toBe("/tasks?chat=new");
    had(CHAT);
    expect(await app.go(at.designs())).toBe(`/design?chat=${CHAT}`);
  });

  it("comes along once they opened it or wrote in it", async () => {
    const app = await appAt("/w/acme/tasks");
    newChat.setBusy(true);
    expect(await app.go(at.activity("/inbox"))).toBe("/inbox?chat=new");
    newChat.leave();
    newChat.open();
    expect(await app.go(at.designs())).toBe("/design?chat=new");
  });
});

describe("Home and Chats from another section", () => {
  it("Home takes the chat along when a file is open there", async () => {
    filesStore(ACME).openFile(FILE);
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(await app.go(at.home())).toBe(`/?chat=${CHAT}`);
    expect(app.place()).toMatchObject({ section: "files", chat: CHAT, page: true });
  });

  it("Home shows this chat when it showed a chat last, else its own page", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(await app.go(at.home())).toBe("/");
    recent().setHome(OTHER);
    const again = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(await again.go(at.home())).toBe(`/?chat=${CHAT}`);
    expect(again.place()).toMatchObject({ page: false });
  });

  it("Home without a chat beside shows what was last open there", async () => {
    recent().setHome(OTHER);
    const app = await appAt("/w/acme/inbox");
    expect(await app.go(at.home())).toBe(`/?chat=${OTHER}`);
    // Its own page, asked for by its address.
    const asked = await appAt("/w/acme/inbox");
    expect(await asked.go({ ...at.home(), search: { ask: true } })).toBe("/?ask=true");
    // From Home itself, its own page is one step away.
    expect(await app.go({ ...at.home(), search: { chat: undefined } })).toBe("/");
  });

  it("Chats shows the chat beside the page, alone; without one, a new chat", async () => {
    const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(await app.go(at.chats())).toBe(`/chats/${compact(CHAT)}`);
    expect(app.place()).toMatchObject({ section: "chats", chat: CHAT, page: false });
    expect(await app.back()).toBe(`/tasks?chat=${CHAT}`);
    const without = await appAt("/w/acme/inbox");
    expect(await without.go(at.chats())).toBe("/chats");
    expect(without.place()).toMatchObject({ chat: "new", page: false });
  });

  it("New chat within Chats is a new chat", async () => {
    const app = await appAt(`/w/acme/chats/${compact(THIRD)}`);
    expect(await app.go(at.chats())).toBe("/chats");
  });

  it("back from Chats, Tasks opens with the chat this tab showed", async () => {
    had(CHAT);
    had(OTHER);
    recent().showed(CHAT);
    const app = await appAt(`/w/acme/chats/${compact(CHAT)}`);
    expect(await app.go(at.tasks())).toBe(`/tasks?chat=${CHAT}`);
  });
});
