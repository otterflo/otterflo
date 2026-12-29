import { createElement, useEffect, useState, type ReactElement } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterContextProvider } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageHeader } from "@otterflo/ui/components/page-header";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { currentLayout } from "@/shell/layout-store";
import { recentChatsStore, resetRecentChats } from "../../recent-chats";
import { column, resetColumn } from "../column";
import { closeChat, closePage, resetMoves, showChat, togglePage } from "../moves";
import { newChat } from "../new-chat";
import { resetRemembered } from "../remember";
import { ACME, ALEX, appAt, chatId, memoryStorage, personAt } from "./app-at";
import { blankPage, type BlankPage, type Box } from "./blank-page";

/*
 * The chat's column in the app's frame, with React's own effects: it is built once and stays as the
 * page beside it changes, and it hears its keys. The chat in it is a stand-in, for what is built and
 * what goes.
 */
const { built, broken, readOnly } = vi.hoisted(() => ({ built: [] as string[], broken: new Set<string | null>(), readOnly: new Set<string | null>() }));
vi.mock("../../chat-panel", () => ({
  ChatPanel: ({ chatId: id, alone }: { chatId: string | null; alone: boolean }) => {
    if (broken.has(id)) throw new Error("a mistake in it");
    useEffect(() => {
      built.push("chat");
      return () => void built.push("chat gone");
    }, []);
    return createElement("section", { "data-pane": "chat", "data-chat": id ?? "new", "data-alone": String(alone) }, readOnly.has(id) ? null : createElement("textarea", { "data-message-box": "" }));
  },
}));

const { ChatBeside } = await import("../chat-beside");
const { WindowControlsSlot } = await import("@/shell/window-chrome");
const { useStopKey } = await import("../keys");
const { useOwnChat } = await import("../use-chat-beside");

const [CHAT, OTHER] = [chatId(1), chatId(2)];
const recent = () => recentChatsStore(ALEX, ACME);

let page: BlankPage;

beforeEach(() => {
  built.length = 0;
  broken.clear();
  readOnly.clear();
  page = blankPage();
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.stubGlobal("innerWidth", 1440);
  resetRecentChats();
  resetMoves();
  resetRemembered();
  resetColumn();
  newChat.leave();
});
afterEach(() => page.leave());

/** The page in the frame: a stand-in too, with a word when it is built. */
function Page(): ReactElement {
  useEffect(() => {
    built.push("page");
    return () => void built.push("page gone");
  }, []);
  return createElement("p", null, "The page");
}

async function frameAt(url: string, content = createElement(Page)) {
  const app = await appAt(url);
  // Nothing here asks the server: what isn't loaded stays that way.
  app.queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity, queryFn: () => new Promise(() => undefined) } });
  const draw = () =>
    page.draw(
      createElement(
        RouterContextProvider,
        { router: app.router } as never,
        createElement(
          QueryClientProvider,
          { client: app.queryClient },
          createElement(ActiveWorkspaceContext, { value: personAt(app.place()?.workspace) }, createElement(ChatBeside, null, content)),
        ),
      ),
    );
  await draw();
  const go = (move: () => unknown) => page.after(() => app.does(move));
  const chat = () => page.body.querySelector("[data-pane=chat]");
  const main = () => page.body.querySelector("main");
  return { ...app, draw, go, chat, main };
}

const shown = (box: Box | null): boolean => {
  for (let each = box; each; each = each.parentNode) if (each.hasAttribute("hidden")) return false;
  return box !== null;
};

describe("the chat's column", () => {
  it("is built once and stays as they go from section to section", async () => {
    const app = await frameAt(`/w/acme/tasks?chat=${CHAT}`);
    const [chat, main] = [app.chat(), app.main()];
    for (const target of [at.designs(), at.routines(), at.activity("/inbox"), at.activity("/plugins"), at.guide(), at.task({ id: "MKT-1" }), at.tasks()]) {
      await app.go(() => app.router.navigate(target as never));
    }
    await app.go(() => app.router.history.back());
    expect(app.address()).toBe(`/tasks/MKT-1?chat=${CHAT}`);
    expect(app.chat()).toBe(chat);
    expect(app.main()).toBe(main);
    expect([...built].sort()).toEqual(["chat", "page"]);
  });

  it("shows another chat in the same column, and the page isn't built anew", async () => {
    const app = await frameAt(`/w/acme/tasks?chat=${CHAT}`);
    const chat = app.chat();
    await app.go(() => showChat(OTHER));
    expect(app.chat()).toBe(chat);
    expect(app.chat()!.getAttribute("data-chat")).toBe(OTHER);
    await app.go(closeChat);
    expect(app.chat()).toBeNull();
    expect(shown(app.main())).toBe(true);
    await app.go(() => showChat(CHAT));
    expect(built.filter((what) => what.startsWith("page"))).toEqual(["page"]);
  });

  it("alone, hides the page and keeps it", async () => {
    const app = await frameAt(`/w/acme/files/plan-f0000000000040008000000000000001?chat=${CHAT}`);
    const chat = app.chat();
    await app.go(closePage);
    expect(app.address()).toBe(`/?chat=${CHAT}`);
    expect([app.chat(), app.chat()!.getAttribute("data-alone"), shown(app.main())]).toEqual([chat, "true", false]);
    await app.go(() => app.router.history.back());
    expect([app.chat(), shown(app.main())]).toEqual([chat, true]);
    expect(built).not.toContain("page gone");
  });

  it("lends its place: the chat waits behind, as it was", async () => {
    const app = await frameAt(`/w/acme/tasks?chat=${CHAT}`);
    const chat = app.chat();
    await page.after(() => column.lend({ title: "History", content: createElement("p", null, "What changed") }));
    const guest = page.body.querySelector("[data-pane=guest]")!;
    expect(guest.getAttribute("aria-label")).toBe("History");
    expect(guest.textContent).toContain("What changed");
    expect(app.chat()).toBe(chat);
    expect(chat!.closest("[inert]")).not.toBeNull();
    // ⌘W with the cursor in it gives the place back.
    guest.focus();
    expect(page.press("w")).toBe(true);
    expect(page.body.querySelector("[data-pane=guest]")).toBeNull();
    expect([app.chat(), chat!.closest("[inert]")]).toEqual([chat, null]);
  });

  it("lends its place without a chat too, and the place goes with the page that asked for it", async () => {
    const app = await frameAt("/w/acme/inbox");
    await page.after(() => column.lend({ title: "History", content: "What changed" }));
    expect(shown(page.body.querySelector("[data-pane=guest]"))).toBe(true);
    expect(app.chat()).toBeNull();
    await app.go(() => app.router.navigate(at.guide() as never));
    expect(page.body.querySelector("[data-pane=guest]")).toBeNull();
    // One that stays until it is closed: the changes this computer made.
    await page.after(() => column.lend({ title: "Changes from this computer", content: "Three files", stays: true }));
    await app.go(() => app.router.navigate(at.activity("/inbox") as never));
    expect(page.body.querySelector("[data-pane=guest]")).not.toBeNull();
  });

  it("isn't drawn beside a page with nothing in it for a new chat that came by itself", async () => {
    const app = await frameAt("/w/acme/tasks?chat=new");
    expect(app.chat()).not.toBeNull();
    let full = () => undefined as void;
    await page.after(() => void (full = column.pageIsEmpty()));
    expect(app.chat()).toBeNull();
    // Asked for with ⌘J, it is.
    expect(page.press("j")).toBe(true);
    await page.after(() => undefined);
    expect(app.chat()).not.toBeNull();
    await page.after(() => full());
    expect(app.chat()).not.toBeNull();
  });

  it("doesn't come along with a thing that has a chat of its own where the side panel would have to go", async () => {
    let own: object | undefined;
    const Row = () => {
      own = useOwnChat()(OTHER);
      return null;
    };
    const app = await frameAt("/w/acme/inbox", createElement(Row));
    expect(own).toEqual({ chat: OTHER });
    await page.resize(1100);
    expect(own).toEqual({});
    await page.resize(1440);
    expect(own).toEqual({ chat: OTHER });
    expect(app.address()).toBe("/inbox");
  });

  it("covers the page in a window too narrow for both, and the page can't be reached", async () => {
    vi.stubGlobal("innerWidth", 740);
    const app = await frameAt(`/w/acme/tasks?chat=${CHAT}`);
    const chat = app.chat();
    expect([shown(chat), shown(app.main()), app.main()!.hasAttribute("inert")]).toEqual([true, true, true]);
    // What stands above the rest of the page stays under the chat with it.
    expect(app.main()!.getAttribute("class")).toContain("isolate");
    // The window grows: both are there, and neither was built anew.
    await page.resize(1000);
    expect([app.chat(), app.main()!.hasAttribute("inert")]).toEqual([chat, false]);
    await page.resize(740);
    await app.go(closeChat);
    expect([app.chat(), app.main()!.hasAttribute("inert")]).toEqual([null, false]);
    expect(built).not.toContain("page gone");
  });
});

describe("the layouts in the workspace's menu", () => {
  const layouts = () => currentLayout().presets.filter((preset) => ["both", "page", "chat"].includes(preset.id)).map((preset) => `${preset.label}${preset.active ? " (now)" : ""}`);

  it("are there where a chat and a page can be on screen together", async () => {
    const app = await frameAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(layouts()).toEqual(["Chat and page (now)", "Page only", "Chat only"]);
    await app.go(closeChat);
    expect(layouts()).toEqual(["Chat and page", "Page only (now)", "Chat only"]);
    // The last chat over the whole width: that page can have it beside it.
    await app.go(togglePage);
    expect(layouts()).toEqual(["Chat and page", "Page only", "Chat only (now)"]);
  });

  it("aren't on Home's own page, nor for the chat that took its place", async () => {
    const app = await frameAt("/w/acme");
    expect(layouts()).toEqual([]);
    await app.go(togglePage);
    expect(app.place()).toMatchObject({ section: "chats", page: false });
    expect(layouts()).toEqual([]);
    // With a file open in Home they are.
    await app.go(() => app.router.navigate(at.file({ id: "f0000000-0000-4000-8000-000000000001", name: "Launch plan.md" } as never) as never));
    expect(layouts()).toEqual(["Chat and page", "Page only (now)", "Chat only"]);
  });
});

describe("a chat that can't be drawn", () => {
  const Broken = () => {
    throw new Error("a mistake in it");
  };
  const buttonsIn = (box: Box | null) => box!.querySelectorAll("button").map((each) => each.getAttribute("aria-label") ?? each.textContent);

  beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));

  it("fails in its own place: the page stays, and another chat opens there", async () => {
    broken.add(CHAT);
    const app = await frameAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(app.chat()!.textContent).toBe("ChatSomething went wrongTry again");
    expect(buttonsIn(app.chat())).toEqual(["Close the chat", "Try again"]);
    expect(app.main()!.textContent).toContain("The page");
    await app.go(() => showChat(OTHER));
    expect(app.chat()!.getAttribute("data-chat")).toBe(OTHER);
    await app.go(() => app.router.history.back());
    expect(app.chat()!.textContent).toContain("Something went wrong");
    await app.go(closeChat);
    expect([app.address(), app.chat()]).toEqual(["/tasks", null]);
    expect(built.filter((what) => what.startsWith("page"))).toEqual(["page"]);
  });

  it("has no × where it is all there is", async () => {
    broken.add(CHAT);
    const app = await frameAt(`/w/acme/chats/${CHAT}`);
    expect(app.chat()!.textContent).toBe("ChatSomething went wrongTry again");
    expect(buttonsIn(app.chat())).toEqual(["Try again"]);
  });

  it("keeps the × of what has its place for a moment, when that fails", async () => {
    const app = await frameAt(`/w/acme/tasks?chat=${CHAT}`);
    const chat = app.chat();
    await page.after(() => column.lend({ title: "History", content: createElement(Broken) }));
    const guest = () => page.body.querySelector("[data-pane=guest]");
    expect(guest()!.textContent).toBe("HistorySomething went wrongTry again");
    expect(buttonsIn(guest())).toEqual(["Close", "Try again"]);
    await page.after(column.giveBack);
    expect([guest(), app.chat()]).toEqual([null, chat]);
  });
});

describe("the chat's part of the page's top row", () => {
  const tools = () => page.body.querySelectorAll("main button").map((button) => button.getAttribute("aria-label"));

  it("is in the page's own row, once: a button that brings a chat, or × for the page while one is beside", async () => {
    const Row = () => createElement("header", null, createElement(WindowControlsSlot));
    const app = await frameAt("/w/acme/inbox", createElement(Row));
    expect(tools()).toEqual(["Chat"]);
    // A screen reader says the key by its name.
    expect(page.body.querySelector("main button")!.getAttribute("aria-keyshortcuts")).toBe("Meta+J");
    expect(app.main()!.querySelectorAll("header button")).toHaveLength(1);
    await app.go(() => showChat(CHAT));
    expect(tools()).toEqual(["Close the page"]);
  });

  it("stands as far from the page's own buttons as the shared row's ×", async () => {
    const Row = () => createElement(PageHeader, { onClose: () => undefined, actions: createElement(WindowControlsSlot) }, "Tasks");
    const app = await frameAt("/w/acme/inbox", createElement(Row));
    const looks = () => page.body.querySelectorAll("main button").map((button) => button.getAttribute("class"));
    const [chat, shared] = looks();
    expect(chat).toBe(shared);
    await app.go(() => showChat(CHAT));
    expect(looks()).toEqual([shared, shared]);
  });

  it("is in a row of the frame's on a page that has none, for as long as it has none", async () => {
    let come: (there: boolean) => void = () => undefined;
    const Late = () => {
      const [there, setThere] = useState(false);
      come = setThere;
      return there ? createElement("header", null, createElement(WindowControlsSlot)) : createElement("p", null, "That design isn't here");
    };
    const app = await frameAt(`/w/acme/design?chat=${CHAT}`, createElement(Late));
    expect(tools()).toEqual(["Close the page"]);
    expect(app.main()!.querySelectorAll("header button")).toHaveLength(0);
    await page.after(() => come(true));
    expect(tools()).toEqual(["Close the page"]);
    expect(app.main()!.querySelectorAll("header button")).toHaveLength(1);
    await page.after(() => come(false));
    expect(tools()).toEqual(["Close the page"]);
  });
});

describe("its keys", () => {
  const box = () => page.body.querySelector("[data-message-box]")!;

  it("⌘J brings the chat, then the cursor, then closes it", async () => {
    recent().showed(CHAT);
    const app = await frameAt("/w/acme/inbox");
    expect(page.press("j")).toBe(true);
    await app.go(() => undefined);
    expect(app.address()).toBe(`/inbox?chat=${CHAT}`);
    // The cursor is on the page: it goes in the box, and the chat stays.
    page.body.focus();
    page.press("j");
    await app.go(() => undefined);
    expect(app.address()).toBe(`/inbox?chat=${CHAT}`);
    box().focus();
    page.press("j");
    await app.go(() => undefined);
    expect(app.address()).toBe("/inbox");
  });

  it("⌘J closes a chat without a message box from anywhere: one they only read", async () => {
    readOnly.add(CHAT);
    const app = await frameAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(page.press("j")).toBe(true);
    await app.go(() => undefined);
    expect(app.address()).toBe("/tasks");
    page.press("j");
    await app.go(() => undefined);
    expect(app.address()).toBe(`/tasks?chat=${CHAT}`);
  });

  it("⌘W and ⌃Tab are the chat's with the cursor in it, and nobody's elsewhere", async () => {
    recent().use(OTHER, true, Date.now() - 2);
    recent().use(CHAT, true, Date.now() - 1);
    const app = await frameAt(`/w/acme/tasks?chat=${CHAT}`);
    page.body.focus();
    expect(page.press("w")).toBe(false);
    expect(page.press("Tab", { ctrlKey: true })).toBe(false);
    box().focus();
    expect(page.press("w")).toBe(true);
    await app.go(() => undefined);
    expect(app.address()).toBe("/tasks");
  });

  it("⌥⌘B gives the chat the whole width and takes it back", async () => {
    const app = await frameAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(page.press("b", { metaKey: true, altKey: true })).toBe(true);
    await app.go(() => undefined);
    expect(app.place()).toMatchObject({ section: "chats", page: false });
    page.press("b", { metaKey: true, altKey: true });
    await app.go(() => undefined);
    expect(app.address()).toBe(`/tasks?chat=${CHAT}`);
  });

  it("leaves a key alone that something nearer took, and every key behind an open dialog", async () => {
    const app = await frameAt(`/w/acme/tasks?chat=${CHAT}`);
    box().focus();
    page.press("j", { metaKey: true }, true);
    await app.go(() => undefined);
    expect(app.address()).toBe(`/tasks?chat=${CHAT}`);
    const dialog = (document as unknown as { createElement: (name: string) => Box }).createElement("div");
    dialog.setAttribute("data-shortcut-scope", "modal");
    dialog.setAttribute("data-open", "");
    page.body.appendChild(dialog);
    for (const [key, mods] of [["j", undefined], ["w", undefined], ["b", { metaKey: true, altKey: true }]] as const) expect(page.press(key, mods), key).toBe(false);
    page.body.removeChild(dialog);
    expect(page.press("j")).toBe(true);
  });
});

describe("⌘. while the chat's agent works", () => {
  let stopped: number;
  /** The chat's part of the key: `useStopKey` is on screen as long as its panel is. */
  const Working = (props: { running?: boolean; blocked?: boolean }) => {
    useStopKey({ running: true, blocked: false, stop: () => (stopped += 1), ...props });
    return null;
  };
  beforeEach(() => {
    stopped = 0;
  });

  it("stops it from anywhere on the page, once for a key held down", async () => {
    await page.draw(createElement(Working));
    expect(page.press(".")).toBe(true);
    page.press(".", { metaKey: true, repeat: true });
    expect(stopped).toBe(1);
  });

  it("stops the page's own agent where it has one, as on a task's page, and not the chat's", async () => {
    await page.draw(createElement(Working));
    // The page hears the key before the window does, and takes it (`ShortcutScope page`).
    page.press(".", { metaKey: true }, true);
    expect(stopped).toBe(0);
  });

  it("stops the page's own from the side panel too, where a click on its row leaves the cursor, and the chat's from the chat", async () => {
    const task = createElement("main", null, createElement("button", { "aria-keyshortcuts": "Meta+Period" }));
    const chat = createElement("section", { "data-pane": "chat" }, createElement("textarea"));
    await page.draw(createElement("div", null, createElement("aside", null, createElement("a")), chat, task, createElement(Working)));
    let ownStopped = 0;
    Object.assign(page.body.querySelector("main button")!, { click: () => (ownStopped += 1) });
    page.body.querySelector("aside a")!.focus();
    expect(page.press(".")).toBe(true);
    expect([ownStopped, stopped]).toEqual([1, 0]);
    page.body.querySelector("textarea")!.focus();
    expect(page.press(".")).toBe(true);
    expect([ownStopped, stopped]).toEqual([1, 1]);
    // In a narrow window the chat covers the page: what they see is what stops.
    page.body.focus();
    page.body.querySelector("main")!.setAttribute("inert", "");
    expect(page.press(".")).toBe(true);
    expect([ownStopped, stopped]).toEqual([1, 2]);
  });

  it("does nothing while nobody works, for somebody who can't stop it, and behind what has the chat's place", async () => {
    await page.draw(createElement(Working, { running: false }));
    expect(page.press(".")).toBe(false);
    await page.draw(createElement(Working, { blocked: true }));
    expect(page.press(".")).toBe(false);
    await page.draw(createElement(Working));
    await page.after(() => column.lend({ title: "History", content: null }));
    expect(page.press(".")).toBe(false);
    await page.after(() => column.giveBack());
    expect(page.press(".")).toBe(true);
    expect(stopped).toBe(1);
  });
});
