import { createElement, useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterContextProvider } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { resetRecentChats } from "../../recent-chats";
import { column, resetColumn } from "../column";
import { closeChat, resetMoves } from "../moves";
import { usePanelRoom } from "../panel-room";
import { resetRemembered } from "../remember";
import { appAt, chatId, memoryStorage, personAt } from "./app-at";
import { blankPage, type BlankPage, type Box } from "./blank-page";

/** Where the keyboard is after a part of the window went with it. */

vi.mock("../../chat-panel", () => ({
  ChatPanel: ({ chatId: id }: { chatId: string | null }) => createElement("section", { "data-pane": "chat", "data-chat": id ?? "new" }, createElement("textarea", { "data-message-box": "" })),
}));

const { ChatBeside } = await import("../chat-beside");

const CHAT = chatId(1);
let page: BlankPage;

beforeEach(() => {
  page = blankPage();
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.stubGlobal("innerWidth", 1440);
  resetRecentChats();
  resetMoves();
  resetRemembered();
  resetColumn();
});
afterEach(() => page.leave());

/** The side panel where there is room for it, or laid over the page. */
function SidePanel() {
  const [open, set] = useState(true);
  const room = usePanelRoom({ open, set }, 270);
  toggle = room.toggle;
  return room.open
    ? createElement("aside", null, createElement("button", { "data-slot": "row-control" }, "All tasks"), createElement("a", { "data-slot": "row-control", "aria-current": "page" }, "My tasks"))
    : null;
}
let toggle: () => void;

async function frameAt(url: string) {
  const app = await appAt(url);
  app.queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity, queryFn: () => new Promise(() => undefined) } });
  const inside = createElement("div", null, createElement(SidePanel), createElement(ChatBeside, null, createElement("button", null, "Say yes or no")));
  await page.draw(
    createElement(
      RouterContextProvider,
      { router: app.router } as never,
      createElement(QueryClientProvider, { client: app.queryClient }, createElement(ActiveWorkspaceContext, { value: personAt(app.place()?.workspace) }, inside)),
    ),
  );
  /** What a person does, and everything that follows it. */
  const go = async (move: () => unknown) => {
    await page.after(() => app.does(move));
    await page.after(() => new Promise((done) => setTimeout(done, 5)));
  };
  return { ...app, go };
}

const find = (selector: string) => page.body.querySelector(selector)!;
const box = () => find("[data-message-box]");
/** Something on the page itself, not one of the frame's buttons in its top row. */
const onPage = () => page.body.querySelectorAll("main button").find((button) => button.textContent === "Say yes or no")!;
const press = (key: string, mods?: Partial<KeyboardEvent>) => () => void page.press(key, mods);
const panel = () => page.body.querySelector("aside") !== null;
/** Where the keyboard is, in words. */
const keyboard = () => {
  const { activeElement: on, startsAt } = document as unknown as { activeElement: Box; startsAt?: Box };
  // Nothing has it, so the page's own keys answer, and Tab goes on from the page's top.
  if (on === page.body) return startsAt === page.body.querySelector("main") ? "the page" : "nowhere";
  return on === page.body.querySelector("[data-message-box]") ? "the chat's box" : on.textContent;
};

describe("the keyboard, as the chat closes with it", () => {
  it("goes back to where it was on the page", async () => {
    const app = await frameAt(`/w/acme/tasks?chat=${CHAT}`);
    onPage().focus();
    box().focus();
    await app.go(press("j"));
    expect([app.address(), keyboard()]).toEqual(["/tasks", "Say yes or no"]);
  });

  it("goes to the page itself when it was nowhere before", async () => {
    const app = await frameAt(`/w/acme/tasks?chat=${CHAT}`);
    box().focus();
    await app.go(press("w"));
    expect([app.address(), keyboard()]).toEqual(["/tasks", "the page"]);
  });

  it("stays on the page when it wasn't in the chat", async () => {
    const app = await frameAt(`/w/acme/tasks?chat=${CHAT}`);
    box().focus();
    onPage().focus();
    await app.go(closeChat);
    expect([app.address(), keyboard()]).toEqual(["/tasks", "Say yes or no"]);
  });
});

describe("the keyboard, as the page makes room for the chat", () => {
  it("goes to the chat's box", async () => {
    const app = await frameAt(`/w/acme/tasks?chat=${CHAT}`);
    onPage().focus();
    await app.go(press("b", { metaKey: true, altKey: true }));
    expect(app.place()).toMatchObject({ section: "chats", page: false });
    expect(keyboard()).toBe("the chat's box");
  });
});

describe("the keyboard in a side panel that lies over the page", () => {
  const over = async () => {
    vi.stubGlobal("innerWidth", 960);
    const app = await frameAt(`/w/acme/tasks?chat=${CHAT}`);
    expect(panel()).toBe(false);
    box().focus();
    await app.go(() => toggle());
    return app;
  };

  it("goes into it, to the row of where they are, and back with Esc or ⌘B", async () => {
    const app = await over();
    expect([panel(), keyboard()]).toEqual([true, "My tasks"]);
    await app.go(press("Escape", {}));
    expect([panel(), keyboard()]).toEqual([false, "the chat's box"]);
    await app.go(() => toggle());
    expect([panel(), keyboard()]).toEqual([true, "My tasks"]);
    await app.go(() => toggle());
    expect([panel(), keyboard()]).toEqual([false, "the chat's box"]);
  });

  it("lets the panel go when Tab or a click goes on to what lies under it", async () => {
    const app = await over();
    await app.go(() => box().focus());
    expect([panel(), keyboard()]).toEqual([false, "the chat's box"]);
    await app.go(() => toggle());
    await page.point(find("main"));
    expect(panel()).toBe(false);
  });

  it("leaves the panel there for what it opened itself, such as a row's menu", async () => {
    const app = await over();
    const menu = (document as unknown as { createElement: (name: string) => Box }).createElement("div");
    page.body.appendChild(menu);
    await page.point(menu);
    await app.go(() => menu.focus());
    expect(panel()).toBe(true);
  });

  it("goes on to the page they picked in it", async () => {
    const app = await over();
    await app.go(() => app.router.navigate(at.designs() as never));
    expect([app.address(), panel(), keyboard()]).toEqual([`/design?chat=${CHAT}`, false, "the page"]);
  });
});
