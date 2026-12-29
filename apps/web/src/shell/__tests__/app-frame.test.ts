import { createElement, useContext, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider, type AnyRoute } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Add01Icon } from "@otterflo/ui/lib/icons";
import { blankPage } from "@/features/chats/beside/__tests__/blank-page";
import type { ActivityDefinition } from "../activity";
import type { MenuClick, MenuOrder } from "../menu";

/*
 * The frame around every page, drawn with made-up sections: which panel shows, how wide, and where
 * the workspace row's parts stand. The menus read the signed-in person's data, so each is a mark.
 */
const app = vi.hoisted(() => ({ menu: { top: [], bottom: [] } as unknown as MenuOrder, activities: [] as ActivityDefinition[], hidden: [] as string[] }));
const mark = (name: string) => ({ place }: { place: string }) => createElement("i", { "data-part": name, "data-place": place });
vi.mock("../registry", () => ({
  get menu() {
    return app.menu;
  },
  get activities() {
    return app.activities;
  },
  slots: { overlays: [] },
  statusItems: [mark("status")],
  commandSources: [],
  paletteSearch: null,
}));
vi.mock("../menu", async (original) => ({ ...(await original<typeof import("../menu")>()), useMenuApps: () => ({ hidden: app.hidden }) }));
vi.mock("../account-menu", () => ({ AccountMenu: mark("workspace") }));
vi.mock("@/features/desktop/account-menu", () => ({ DesktopAccountMenu: mark("workspace") }));
vi.mock("../help-menu", () => ({ HelpMenu: mark("help") }));
vi.mock("@/features/runs/running-popover", () => ({ AgentsAtWork: mark("agents") }));
/** Whether a file or a chat is open on Home, how often the frame sent the person to its own page or moved the panel, and what the left menu calls for the open section. */
const clicked = vi.hoisted(() => ({ away: false, home: 0, panel: 0, again: null as null | ((section: ActivityDefinition) => MenuClick) }));
vi.mock("../home-page", () => ({ useHomePage: () => ({ isAway: () => clicked.away, go: () => void (clicked.home += 1) }) }));
vi.mock("../left-menu", async (original) => {
  const { LeftMenu } = await original<typeof import("../left-menu")>();
  return {
    LeftMenu: (menu: Parameters<typeof LeftMenu>[0]) => {
      clicked.again = menu.onOpenAgain;
      return createElement(LeftMenu, menu);
    },
  };
});
// No chat is beside these pages, so the side panel has its place whenever the person wants it (features/chats/beside has its own tests).
vi.mock("@/features/chats/beside/chat-beside", () => ({ ChatBeside: ({ children }: { children: ReactNode }) => createElement("main", null, children) }));
// It answers with a toggle of its own, as the real one does: what shows and what the person chose are two things while a chat is beside a page.
vi.mock("@/features/chats/beside/panel-room", () => ({ usePanelRoom: (choice: object) => ({ ...choice, toggle: () => void (clicked.panel += 1), over: room.over }) }));
/**
 * What the sidebar parts, which listen for ⌘B, were given to call, and whether the choice behind it was asked for a section with a panel;
 * and what the same key in a narrow window and the panel's own button call. `page` is what the page's top row knows of the panel.
 */
const key = vi.hoisted(() => ({ calls: null as unknown, sets: null as unknown, hasPanel: null as boolean | null, narrow: null as unknown, button: null as unknown, page: null as unknown }));
vi.mock("../side-panel-open", async (original) => {
  const real = await original<typeof import("../side-panel-open")>();
  return {
    ...real,
    useSidePanelOpen: (hasPanel: boolean) => {
      const choice = real.useSidePanelOpen(hasPanel);
      Object.assign(key, { hasPanel, sets: choice.set });
      return choice;
    },
    useNarrowWindowKey: (toggle: () => void) => void (key.narrow = toggle),
  };
});
vi.mock("@otterflo/ui/components/sidebar", async (original) => ({
  ...(await original<typeof import("@otterflo/ui/components/sidebar")>()),
  SidebarProvider: ({ onOpenChange, children }: { onOpenChange: unknown; children: ReactNode }) => {
    key.calls = onOpenChange;
    return children;
  },
}));

/** Whether the open panel lies over the page, which has no room for it. */
const room = vi.hoisted(() => ({ over: false }));

const { ShellLayout } = await import("../app-frame");
const { activityRoutes } = await import("../routes");
const { SidePanelControlContext } = await import("../side-panel-header");
const { CommandPaletteContext } = await import("../command-palette-state");

function MadeUpPanel({ id }: { id: string }) {
  key.button = useContext(SidePanelControlContext)?.toggle;
  return createElement("p", null, `The ${id} panel`);
}

function MadeUpPage({ id }: { id: string }) {
  key.page = useContext(SidePanelControlContext);
  return createElement("h1", null, `The ${id} page`);
}

const section = (id: string, path: string, panel = true): ActivityDefinition => ({
  id,
  label: id.charAt(0).toUpperCase() + id.slice(1),
  icon: Add01Icon,
  path,
  sidePanel: panel ? () => createElement(MadeUpPanel, { id }) : undefined,
  routes: (parent: AnyRoute) => [createRoute({ getParentRoute: () => parent, path, component: () => createElement(MadeUpPage, { id }) })],
});
const [home, tasks, code, apps, help] = [section("home", "/"), section("tasks", "/tasks"), section("code", "/code", false), section("apps", "/apps"), section("help", "/help")];

/** What the device keeps. */
let kept: Record<string, string> = {};
beforeEach(() => {
  app.menu = { top: [home!, tasks!, code!], bottom: [apps!] };
  app.activities = [...app.menu.top, ...app.menu.bottom, help!];
  app.hidden = [];
  room.over = false;
  Object.assign(clicked, { away: false, home: 0, panel: 0 });
  kept = {};
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept[key] ?? null, setItem: () => undefined, removeItem: () => undefined });
});
afterEach(() => vi.unstubAllGlobals());

async function routerAt(path: string, inBrowser = false) {
  const root = createRootRoute();
  const workspace = createRoute({ getParentRoute: () => root, path: "/w/$workspace" });
  const shell = createRoute({ getParentRoute: () => workspace, id: "shell", component: ShellLayout });
  const router = createRouter({
    routeTree: root.addChildren([workspace.addChildren([shell.addChildren(activityRoutes(app.activities, shell))])]),
    history: createMemoryHistory({ initialEntries: [`/w/acme${path === "/" ? "" : path}`] }),
    ...(inBrowser ? { isServer: false, origin: "http://app.otterflo.localhost" } : {}),
  });
  await router.load();
  return router;
}

async function frameAt(path: string) {
  const markup = renderToStaticMarkup(createElement(RouterProvider, { router: await routerAt(path) }));
  return {
    page: /<h1>([^<]*)<\/h1>/.exec(markup)?.[1] ?? null,
    panel: /<aside aria-label="([^"]*)"[^>]*style="width:(\d+)px"[^>]*><p>([^<]*)<\/p>/.exec(markup)?.slice(1) ?? null,
    panelClass: /<aside [^>]*class="([^"]*)"/.exec(markup)?.[1] ?? "",
    /** The width said by the line a person drags at the panel's edge. */
    edge: /<div role="separator"[^>]*aria-label="Resize the side panel"[^>]*aria-valuenow="(\d+)"/.exec(markup)?.[1] ?? null,
    marked: [...markup.matchAll(/<a [^>]*aria-current="([^"]*)"[^>]*>.*?<\/a>/g)].map(([link, how]) => `${/href="([^"]*)"/.exec(link)![1]} ${how}`),
    parts: [...markup.matchAll(/data-part="([^"]*)" data-place="([^"]*)"/g)].map(([, part, place]) => `${part} ${place}`),
    /** Whether the parts beside the workspace stand in the row (after it) or in the menu's column (before it). */
    order: [...markup.matchAll(/data-part="([^"]*)"/g)].map(([, part]) => part),
  };
}

describe("the frame around a page", () => {
  it("has the menu, the open section's panel, 270 wide with its line, and the page", async () => {
    expect(await frameAt("/tasks")).toMatchObject({ page: "The tasks page", panel: ["Tasks", "269", "The tasks panel"], marked: ["/w/acme/tasks page"] });
  });

  it("is the container the rows of every side panel measure", async () => {
    expect((await frameAt("/tasks")).panelClass.split(" ")).toContain("@container/panel");
  });

  it("marks Home on Home alone, though every address starts with it", async () => {
    expect((await frameAt("/")).marked).toEqual(["/w/acme page"]);
    expect((await frameAt("/code")).marked).toEqual(["/w/acme/code page"]);
  });

  it("keeps the width somebody gave the panel, and hides the panel when it was hidden", async () => {
    kept["otterflo.shell.side-panel-width"] = "346";
    expect((await frameAt("/tasks")).panel?.[1]).toBe("345");
    kept["otterflo.shell.side-panel"] = "false";
    expect((await frameAt("/tasks")).panel).toBeNull();
  });

  it("has an edge to drag beside the panel, and none where the panel has no place of its own", async () => {
    kept["otterflo.shell.side-panel-width"] = "346";
    expect((await frameAt("/tasks")).edge).toBe("346");
    expect((await frameAt("/code")).edge).toBeNull();
    room.over = true;
    expect((await frameAt("/tasks")).edge).toBeNull();
    room.over = false;
    kept["otterflo.shell.side-panel"] = "false";
    expect((await frameAt("/tasks")).edge).toBeNull();
  });

  it("has every part of the workspace row once: in the row, or over the square in the menu's column", async () => {
    const shown = await frameAt("/tasks");
    expect(shown.order).toEqual(["workspace", "status", "agents", "help"]);
    expect(shown.parts).toEqual(expect.arrayContaining(["workspace row", "agents row", "help row"]));

    kept["otterflo.shell.side-panel"] = "false";
    const hidden = await frameAt("/tasks");
    expect(hidden.order).toEqual(["status", "agents", "help", "workspace"]);
    expect(hidden.parts).toEqual(expect.arrayContaining(["workspace column", "agents column", "help column"]));
  });

  it("lays the panel over the page when there is no room for both, with the workspace row as while it is hidden", async () => {
    room.over = true;
    const over = await frameAt("/tasks");
    expect(over).toMatchObject({ page: "The tasks page", panel: ["Tasks", "270", "The tasks panel"], order: ["status", "agents", "help", "workspace"] });
    expect(over.panelClass.split(" ")).toContain("absolute");
    // The page's row stays as while the panel is hidden, and has no second button under the panel's.
    expect(key.page).toMatchObject({ open: false, covered: true });
    room.over = false;
    await frameAt("/tasks");
    expect(key.page).not.toHaveProperty("covered");
  });

  it("is the menu and the page in a section without a side panel", async () => {
    expect(await frameAt("/code")).toMatchObject({ page: "The code page", panel: null, order: ["status", "agents", "help", "workspace"] });
  });

  it("hides and shows the panel with ⌘B only in a section that has one", async () => {
    await frameAt("/tasks");
    expect(key).toMatchObject({ hasPanel: true, calls: key.sets });
    await frameAt("/code");
    expect(key).toMatchObject({ hasPanel: false, calls: key.sets });
    expect(key.calls).toBeTypeOf("function");
  });

  it("does the same with ⌘B in a narrow window as the panel's own button", async () => {
    await frameAt("/tasks");
    expect(key.button).toBeTypeOf("function");
    expect(key.narrow).toBe(key.button);
  });

  it("moves the panel with a click on the open section, and on Home with something open goes to Home's own page first", async () => {
    const again = async (path: string, section: ActivityDefinition) => {
      await frameAt(path);
      return [clicked.again!(section), clicked.home, clicked.panel];
    };
    clicked.away = true;
    expect(await again("/", home!)).toEqual(["home", 1, 0]);
    // What is open on Home doesn't matter to another section.
    expect(await again("/tasks", tasks!)).toEqual(["panel", 1, 1]);
    clicked.away = false;
    expect(await again("/", home!)).toEqual(["panel", 1, 2]);
    // With no panel to move, the click follows the section's link.
    expect(await again("/code", code!)).toEqual(["link", 1, 2]);
  });

  it("gives a section that isn't in the menu its pages and its side panel, and marks nothing", async () => {
    expect(await frameAt("/help")).toMatchObject({ page: "The help page", panel: ["Help", "269", "The help panel"], marked: [] });
  });

  it("marks Apps for a section the person took out of the menu, whose panel still shows", async () => {
    app.hidden = ["tasks"];
    expect(await frameAt("/tasks")).toMatchObject({ page: "The tasks page", panel: ["Tasks", "269", "The tasks panel"], marked: ["/w/acme/apps true"] });
  });
});

describe("a part of the frame that fails", () => {
  const fails = () => {
    throw new Error("a mistake in it");
  };
  /** What is left on the page, with every link of the left menu. */
  async function leftAt(path: string) {
    const page = blankPage();
    // The left menu brings the open section into view.
    Object.assign(HTMLElement.prototype, { scrollIntoView: () => undefined });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const app = createElement(RouterProvider, { router: await routerAt(path, true) });
    await page.draw(createElement(CommandPaletteContext, { value: { open: () => undefined, close: () => undefined } }, app));
    const { body } = page;
    const left = {
      menu: body.querySelectorAll("nav a").length,
      panel: body.querySelector("aside")?.textContent ?? null,
      page: body.querySelector("main")?.textContent ?? null,
    };
    page.leave();
    return left;
  }

  it("is only the page, when it's the page", async () => {
    app.activities = app.activities.map((each) =>
      each === tasks ? { ...tasks, routes: (parent: AnyRoute) => [createRoute({ getParentRoute: () => parent, path: "/tasks", component: fails })] } : each,
    );
    expect(await leftAt("/tasks")).toEqual({ menu: 4, panel: "The tasks panel", page: "Something went wrongTry again" });
  });

  it("is only the side panel, when it's the side panel", async () => {
    app.activities = app.activities.map((each) => (each === tasks ? { ...tasks, sidePanel: fails } : each));
    expect(await leftAt("/tasks")).toEqual({ menu: 4, panel: "TasksCan't load this panel. Try again", page: "The tasks page" });
  });

  it("is only the page's place, when nothing is at the address", async () => {
    expect(await leftAt("/january-plan")).toEqual({ menu: 4, panel: null, page: "This page isn’t here anymoreIt was deleted, or moved somewhere you can’t open.Search for it" });
  });
});
