import { createElement, type ReactNode, type Ref } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { blankPage, Box } from "@/features/chats/beside/__tests__/blank-page";
import { at } from "@/lib/links";
import type { ActivityDefinition } from "../activity";
import type { MenuClick } from "../menu";

interface LinkProps {
  to: string;
  ref?: Ref<HTMLAnchorElement>;
  className?: string;
  children?: ReactNode;
  "aria-current"?: "page" | "true";
  "data-active"?: string;
  onMouseDown: (event: unknown) => void;
  onClick: (event: unknown) => void;
}

/** The last link drawn to each address, to click it. */
const links = vi.hoisted(() => new Map<string, LinkProps>());
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: (props: LinkProps) => {
    links.set(props.to, props);
    return createElement("a", { ref: props.ref, href: props.to, className: props.className, "aria-current": props["aria-current"], "data-active": props["data-active"] }, props.children);
  },
}));

// In the Otterflo app or a browser tab (./window-chrome.tsx reads it with the platform).
const desktop = vi.hoisted(() => ({ value: false }));
vi.mock("@/features/desktop/bridge", async (original) => ({
  ...(await original<typeof import("@/features/desktop/bridge")>()),
  isDesktop: () => desktop.value,
}));

// The app's own registry brings every screen with it: imported with the file, so loading it never
// counts against a test's time limit.
const registry = await import("../registry");
const { LeftMenu } = await import("../left-menu");

let count: number | null = null;
const readCount = vi.fn(() => count);
/** The app's own menu; its counts come from the workspace's live data, so the test has its own. */
const counted = (section: ActivityDefinition) => (section.useBadge ? { ...section, useBadge: readCount } : section);
const menu = { top: registry.menu.top.map(counted), bottom: registry.menu.bottom.map(counted) };

const again = vi.fn((_section: ActivityDefinition): MenuClick => "panel");
function draw(openId: string | null, hidden: string[] = []) {
  links.clear();
  return renderToStaticMarkup(createElement(LeftMenu, { menu, openId, hidden, onOpenAgain: again }));
}

/** The links drawn: their name, whether they are drawn as the one the person is in, and what a screen reader hears of that. */
function drawn(markup: string) {
  return [...markup.matchAll(/<a ([^>]*)>(.*?)<\/a>/g)].map(([, tag, inside]) => ({
    name: inside!.replace(/<svg.*?<\/svg>/g, "").replace(/<span aria-hidden.*$/, "").replace(/<[^>]*>/g, ""),
    marked: tag!.includes(' data-active="'),
    current: /aria-current="([^"]*)"/.exec(tag!)?.[1] ?? null,
  }));
}

/** What comes before the first section. */
const head = (markup: string) => markup.slice(0, markup.indexOf("<a "));

type Mouse = Partial<Record<"button" | "detail", number> & Record<"metaKey" | "ctrlKey" | "shiftKey" | "altKey", boolean>>;
/** What the browser would do with it by itself, unless the menu says no. */
function own(on: "onMouseDown" | "onClick", path: string, event: Mouse) {
  const preventDefault = vi.fn();
  links.get(at.activity(path).to)![on]({ button: 0, detail: 1, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...event, preventDefault });
  return preventDefault.mock.calls.length === 0;
}
/** A click on the section at `path`; answers whether the link was followed. */
const click = (path: string, event: Mouse = {}) => own("onClick", path, event);
/** The mouse goes down on it; answers whether it takes the cursor. */
const press = (path: string, event: Mouse = {}) => own("onMouseDown", path, event);

afterEach(() => {
  count = null;
  desktop.value = false;
  readCount.mockClear();
  again.mockReset().mockReturnValue("panel");
  vi.unstubAllGlobals();
});

describe("the left menu", () => {
  it("has the app's sections in their order, each with its icon and its name", () => {
    const markup = draw("files");
    expect(drawn(markup).map((each) => each.name)).toEqual(["Home", "Inbox", "Chats", "Tasks", "Designs", "Code", "Apps", "Routines", "History", "Plugins"]);
    expect(markup.match(/data-slot="color-icon"/g)).toHaveLength(10);
  });

  it("marks the section that is open, and no other", () => {
    for (const { id, label } of [...menu.top, ...menu.bottom]) {
      expect(drawn(draw(id)).filter((each) => each.marked || each.current)).toEqual([{ name: label, marked: true, current: "page" }]);
    }
  });

  it("marks nothing while a section is open that isn't in the menu", () => {
    for (const openId of ["settings", "something-new", null]) {
      expect(drawn(draw(openId)).filter((each) => each.marked || each.current)).toEqual([]);
    }
  });

  it("leaves out what the person took out of it, and marks Apps while that is open", () => {
    const sections = drawn(draw("code", ["code", "design"]));
    expect(sections.map((each) => each.name)).toEqual(["Home", "Inbox", "Chats", "Tasks", "Apps", "Routines", "History", "Plugins"]);
    // Apps isn't the page that is open, so it is current without being the current page.
    expect(sections.filter((each) => each.marked || each.current)).toEqual([{ name: "Apps", marked: true, current: "true" }]);
  });

  it("draws every section the same whichever is open, so none of them moves or changes weight", () => {
    const shape = (openId: string | null) => draw(openId).replace(/ (aria-current|data-active)="[^"]*"/g, "");
    expect(new Set(["files", "tasks", "plugins", "settings", null].map(shape)).size).toBe(1);
  });
});

describe("the count in the left menu", () => {
  it("says how many wait, and reads the count once", () => {
    count = 2;
    const markup = draw("files");
    expect(drawn(markup).map((each) => each.name)).toContain("Inbox, 2 new");
    expect(markup).toMatch(/aria-hidden="true"[^>]*><span[^>]*>2<\/span>/);
    // The Inbox's count also keeps every "agent at work" mark live: twice would do that work twice.
    expect(readCount).toHaveBeenCalledTimes(1);
  });

  it("is never longer than 99+, and still says the real number", () => {
    count = 99;
    expect(draw("files")).toContain(">99</span>");
    count = 120;
    expect(draw("files")).toContain(">99+</span>");
    expect(drawn(draw("files")).map((each) => each.name)).toContain("Inbox, 120 new");
  });

  it("isn't there while nothing waits, or while that isn't known yet", () => {
    for (const none of [0, null]) {
      count = none;
      expect(draw("files")).not.toContain(" new</span>");
    }
  });
});

describe("a click in the left menu", () => {
  it("opens another section by its link", () => {
    draw("files");
    expect(click("/tasks")).toBe(true);
    expect(again).not.toHaveBeenCalled();
  });

  it("on the open section does what the frame says, in place of its link", () => {
    draw("tasks");
    expect(click("/tasks")).toBe(false);
    expect(again).toHaveBeenCalledWith(expect.objectContaining({ id: "tasks" }));
    // A section without a side panel: its link goes back to its first page.
    again.mockReturnValue("link");
    expect(click("/tasks")).toBe(true);
  });

  it("with a key held or the middle button opens a new tab, from the open section too", () => {
    draw("tasks");
    for (const event of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      expect(click("/tasks", event)).toBe(true);
      expect(click("/inbox", event)).toBe(true);
    }
    expect(again).not.toHaveBeenCalled();
  });

  it("on Apps follows its link while Apps is marked for a section that isn't in the menu", () => {
    draw("code", ["code"]);
    expect(click("/apps")).toBe(true);
    expect(again).not.toHaveBeenCalled();
  });

  it("counts once when it is a double-click, so the panel of the section it opened stays", () => {
    draw("files");
    expect(click("/tasks")).toBe(true);
    // Tasks is open by now, or on its way: the second click neither hides its panel nor opens it again.
    expect(click("/tasks", { detail: 2 })).toBe(false);
    // Home, away from its own page: the first click goes there, the second doesn't hide the panel.
    again.mockReturnValue("home");
    expect(click("/")).toBe(false);
    expect(click("/", { detail: 2 })).toBe(false);
    expect(again).toHaveBeenCalledTimes(1);
  });

  it("leaves the cursor where the first click of a double-click put it, such as Home's ask box", () => {
    draw("files");
    again.mockReturnValue("home");
    expect(press("/")).toBe(true);
    click("/");
    expect(press("/", { detail: 2 })).toBe(false);
    // Hiding and showing the panel puts it nowhere: the section keeps it, as after any click.
    again.mockReturnValue("panel");
    click("/");
    expect(press("/", { detail: 2 })).toBe(true);
  });

  it("hides and shows the side panel as often as it comes", () => {
    draw("files");
    for (const detail of [1, 2, 3]) click("/", { detail });
    expect(again).toHaveBeenCalledTimes(3);
    // From the keyboard every press is a click of its own.
    click("/", { detail: 0 });
    expect(again).toHaveBeenCalledTimes(4);
  });
});

describe("in a window too low for every section", () => {
  /** The top group's height, and how far the open section's lower edge is from the group's top. */
  const sizes = { group: 350, end: 346 };
  const shown: string[] = [];
  let lower: () => void = () => undefined;

  /** The menu with Apps open, the last of its top group, on a page where only these two have a size. */
  async function appsOpen() {
    const page = blankPage();
    class Sizes {
      constructor(changed: () => void) {
        lower = changed;
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", Sizes);
    vi.spyOn(Box.prototype, "getBoundingClientRect").mockImplementation(function (this: Box) {
      return { left: 0, top: 0, width: 0, height: 0, bottom: this.localName === "a" ? sizes.end : 0 };
    });
    Object.assign(Box.prototype, {
      scrollIntoView(this: Box) {
        shown.push(this.textContent);
      },
    });
    Object.defineProperty(Box.prototype, "clientHeight", { get: () => sizes.group, configurable: true });
    await page.draw(createElement(LeftMenu, { menu, openId: "apps", hidden: [], onOpenAgain: again }));
    return page;
  }
  afterEach(() => {
    shown.length = 0;
    Object.assign(sizes, { group: 350, end: 346 });
    for (const name of ["scrollIntoView", "clientHeight"]) Reflect.deleteProperty(Box.prototype, name);
    vi.restoreAllMocks();
  });

  it("brings the open section into view, and again when an agent's button or a status takes room under the menu", async () => {
    const page = await appsOpen();
    expect(shown).toEqual(["Apps"]);
    sizes.group = 285;
    lower();
    expect(shown).toEqual(["Apps", "Apps"]);
    page.leave();
  });

  it("leaves it alone while it still shows, or after the person scrolled it away", async () => {
    const page = await appsOpen();
    sizes.group = 348;
    lower();
    // Scrolled past the lower edge already, before the menu gets lower.
    Object.assign(sizes, { group: 300, end: 400 });
    lower();
    expect(shown).toEqual(["Apps"]);
    page.leave();
  });
});

describe("the left menu's first row", () => {
  const everywhere = [...menu.top, ...menu.bottom].map((section) => section.id);

  it("never holds the side panel's button: the panel's header or the page beside the menu does", () => {
    for (const id of everywhere) expect(draw(id)).not.toContain("side panel");
  });

  it.each([
    ["a browser", false, "Win32"],
    ["Windows", true, "Win32"],
    ["Linux", true, "Linux x86_64"],
  ])("has the logo in %s, on every page", (_, inApp, platform) => {
    desktop.value = inApp;
    vi.stubGlobal("navigator", { platform, userAgent: platform });
    for (const id of everywhere) expect(head(draw(id))).toContain('data-slot="otter-logo"');
    expect(head(draw("files")).includes("data-tauri-drag-region")).toBe(inApp);
  });

  it("stays empty in the Mac app, where the window's own buttons are, and moves the window", () => {
    desktop.value = true;
    vi.stubGlobal("navigator", { platform: "MacIntel", userAgent: "Macintosh" });
    const row = head(draw("files"));
    expect(row).not.toContain("<svg");
    expect(row).toMatch(/<div data-tauri-drag-region="deep" class="[^"]*\bh-\(--top-row\)[^"]*"><\/div>/);
  });

  it("has as much room over its first section and under its last one as at their sides", () => {
    const markup = draw("files");
    expect(markup).toContain("--edge:6px");
    expect(markup).toMatch(/class="[^"]*\bpb-\(--edge\)/);
    expect(markup).toMatch(/class="[^"]*\bpt-\(--edge\)/);
  });

  it("draws no line beside the window's own buttons: the menu's edge starts under them", () => {
    const edge = () => /<div class="([^"]*w-\[70px\][^"]*)"/.exec(draw("files"))![1]!.split(" ");
    expect(edge()).toContain("border-border");
    desktop.value = true;
    vi.stubGlobal("navigator", { platform: "MacIntel", userAgent: "Macintosh" });
    // Its width stays, so the sections don't move.
    expect(edge()).toEqual(expect.arrayContaining(["border-r", "border-transparent", "after:top-(--top-row)"]));
    expect(edge()).not.toContain("border-border");
  });
});
