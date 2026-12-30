import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { blankPage } from "@/features/chats/beside/__tests__/blank-page";

let desktop = false;
let shell: { topRow?: number } | null = null;
vi.mock("@/features/desktop/bridge", async (original) => ({
  ...(await original<typeof import("@/features/desktop/bridge")>()),
  isDesktop: () => desktop,
  desktopShell: () => shell,
}));

const chrome = await import("../window-chrome");
const { ShellSlotsContext } = await import("../slots");
const { CommandPaletteContext } = await import("../command-palette-state");
const { SidePanelHeader, SidePanelControlContext } = await import("../side-panel-header");
const { panelToggleLabel } = await import("../layout-controls");

function onPlatform(platform: string) {
  desktop = true;
  vi.stubGlobal("navigator", { platform, userAgent: platform });
}

afterEach(() => {
  desktop = false;
  shell = null;
  vi.unstubAllGlobals();
});

/** Draws the edges a pane sees, as "left,right". */
function Edges() {
  const edges = chrome.usePaneEdges();
  return createElement("i", null, `${edges.left},${edges.right}`);
}

const html = (node: ReactNode) => renderToStaticMarkup(createElement("div", null, node));

describe("the window's chrome", () => {
  it("is the browser's outside the Otterflo app, the Mac's on a Mac, and the app's elsewhere", () => {
    expect(chrome.chromeOf(false, "MacIntel")).toBe("browser");
    expect(chrome.chromeOf(true, "MacIntel")).toBe("mac");
    expect(chrome.chromeOf(true, "macOS")).toBe("mac");
    expect(chrome.chromeOf(true, "Win32")).toBe("desktop");
    expect(chrome.chromeOf(true, "Linux x86_64")).toBe("desktop");
  });

  it("keeps a header beside the left menu 12 px clear of the traffic lights, which end inside the menu", () => {
    expect(chrome.TRAFFIC_LIGHTS.end).toBe(chrome.TRAFFIC_LIGHTS.left + 3 * 12 + 2 * 8);
    expect(chrome.TRAFFIC_LIGHTS.end).toBeLessThan(chrome.LEFT_MENU_WIDTH);
    expect(chrome.LEFT_MENU_WIDTH + chrome.TRAFFIC_LIGHTS_INSET).toBe(chrome.TRAFFIC_LIGHTS.end + 12);
  });

  it.each(["mac", "desktop", "browser"])("limits the %s preview to the shell gallery", (mode) => {
    const search = `?chrome=${mode}`;
    vi.stubGlobal("location", { pathname: "/dev/shell", search });
    expect(chrome.windowChrome()).toBe(mode);
    expect(html(createElement(chrome.DevTrafficLights)).includes("rounded-full")).toBe(mode === "mac");
    vi.stubGlobal("location", { pathname: "/w/acme", search });
    expect(chrome.windowChrome()).toBe("browser");
  });

  it("has a lower top row on the Mac, once the app there puts the traffic lights in the middle of it", () => {
    expect(chrome.topRow()).toBe(48);
    onPlatform("MacIntel");
    // An app from before 0.35 says nothing, and has them in the middle of 48.
    expect(chrome.topRow()).toBe(48);
    shell = { topRow: 40 };
    expect(chrome.topRow()).toBe(40);
    expect(chrome.topRowStyle()).toEqual({ "--top-row": "40px" });
    onPlatform("Win32");
    expect(chrome.topRow()).toBe(48);
  });

  it("shows the Mac's window in a browser tab from one address, and keeps it for that tab (development only)", () => {
    const kept = new Map<string, string>();
    const tab = (search: string) => vi.stubGlobal("location", { pathname: "/w/acme", search });
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) });
    tab("");
    expect(chrome.windowChrome()).toBe("browser");
    tab("?chrome=mac");
    expect(chrome.windowChrome()).toBe("mac");
    tab("");
    expect([chrome.windowChrome(), chrome.topRow()]).toEqual(["mac", 40]);
    tab("?chrome=browser");
    expect(chrome.windowChrome()).toBe("browser");
  });

  it("draws one line under the top rows on the Mac, across the window, and none elsewhere", () => {
    const rows = () => html(createElement(chrome.WindowRows, { children: "rows" }));
    expect(rows()).not.toContain("top-line");
    onPlatform("Win32");
    expect(rows()).not.toContain("top-line");
    onPlatform("MacIntel");
    expect(rows().match(/data-slot="top-line"/g)).toHaveLength(1);
    expect(rows()).toMatch(/data-slot="top-line" class="[^"]*\binset-x-0 top-\[calc\(var\(--top-row\)-1px\)\]/);
  });

  it("makes drag regions only in the Otterflo app", () => {
    expect(chrome.windowDragRegion()).toEqual({});
    onPlatform("Win32");
    expect(chrome.windowDragRegion()).toEqual({ "data-tauri-drag-region": "deep" });
  });
});

describe("a pane's edges", () => {
  it("splits the window's edges between the two sides of a split", () => {
    const pane = (side: "left" | "right" | "both") => createElement(chrome.PaneSide, { key: side, side, children: createElement(Edges) });
    const tree = createElement(chrome.PaneEdgesProvider, { left: true, right: true, children: [pane("left"), pane("right"), pane("both")] });
    expect(html(tree)).toBe("<div><i>true,false</i><i>false,true</i><i>true,true</i></div>");
  });

  it("never gives a pane an edge its parent doesn't have", () => {
    const tree = createElement(chrome.PaneEdgesProvider, { left: false, right: true, children: createElement(chrome.PaneSide, { side: "left", children: createElement(Edges) }) });
    expect(html(tree)).toBe("<div><i>false,false</i></div>");
  });
});

describe("the window's buttons on Windows and Linux", () => {
  const Controls = () => createElement("b", null, "controls");
  const slot = (edges: { left: boolean; right: boolean }) =>
    html(
      createElement(
        ShellSlotsContext,
        { value: { overlays: [], windowControls: Controls } },
        createElement(chrome.PaneEdgesProvider, { ...edges, children: createElement(chrome.WindowControlsSlot) }),
      ),
    );

  it("go at the end of the rightmost pane's top row, in the app on Windows and Linux", () => {
    onPlatform("Win32");
    expect(slot({ left: false, right: true })).toContain("controls");
    expect(slot({ left: true, right: false })).not.toContain("controls");
  });

  it("aren't drawn in a browser or on the Mac, which has its traffic lights", () => {
    expect(slot({ left: false, right: true })).not.toContain("controls");
    onPlatform("MacIntel");
    expect(slot({ left: false, right: true })).not.toContain("controls");
  });

  it("leave a page with no header a drag row only in the app", () => {
    expect(html(createElement(chrome.WindowDragRow))).toBe("<div></div>");
    onPlatform("MacIntel");
    expect(html(createElement(chrome.WindowDragRow))).toContain('data-tauri-drag-region="deep"');
  });
});

describe("the side panel's button", () => {
  /** The panel's own header while it is open, else the top row of the page beside the menu; the page has a button of its own. `over`: the panel lies over the page. */
  const frame = (open: boolean, over = false) => {
    const control = { id: "side", label: "Side panel", place: "side" as const, open, toggle: () => undefined };
    return createElement(
      "div",
      null,
      open
        ? createElement(
            CommandPaletteContext,
            { value: { open: () => undefined, close: () => undefined } },
            createElement(SidePanelControlContext, { value: control }, createElement(SidePanelHeader, null, "Home")),
          )
        : null,
      createElement(
        SidePanelControlContext,
        { value: over ? { ...control, open: false, covered: true } : control },
        createElement(chrome.PaneEdgesProvider, { left: over || !open, right: true, children: createElement(chrome.LeadingPanelToggle) }),
      ),
      createElement("button", { "aria-label": "New task" }),
    );
  };
  const focused = () => (document.activeElement as HTMLElement).getAttribute("aria-label");

  it("keeps the keyboard as it goes from the panel to the page's row and back: pressed again, it brings back what it hid", async () => {
    const page = blankPage();
    await page.draw(frame(true));
    page.body.querySelector("button")!.focus();
    expect(focused()).toBe("Hide side panel");
    await page.draw(frame(false));
    expect(focused()).toBe("Show side panel");
    await page.draw(frame(true));
    expect(focused()).toBe("Hide side panel");
    page.leave();
  });

  it("is one button while the panel lies over the page, with the keyboard on it, and the page's row keeps its place", async () => {
    const page = blankPage();
    await page.draw(frame(false));
    page.body.querySelector("button")!.focus();
    await page.draw(frame(true, true));
    expect(focused()).toBe("Hide side panel");
    expect(page.body.querySelectorAll("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Hide side panel", "Search", "New task"]);
    expect(page.body.querySelectorAll("span").at(-1)!.getAttribute("class")).toBe("size-7 shrink-0");
    await page.draw(frame(false));
    expect(focused()).toBe("Show side panel");
    page.leave();
  });

  it("leaves the keyboard where it is when it is somewhere else", async () => {
    const page = blankPage();
    await page.draw(frame(true));
    page.body.querySelectorAll("button").at(-1)!.focus();
    await page.draw(frame(false));
    expect(focused()).toBe("New task");
    page.leave();
  });
});

describe("the side panel's header", () => {
  const control = { id: "side", label: "Side panel", place: "side" as const, open: true, toggle: () => undefined, shortcut: "mod+b" };
  const header = (menu?: ReactNode) =>
    html(
      createElement(
        CommandPaletteContext,
        { value: { open: () => undefined, close: () => undefined } },
        createElement(SidePanelControlContext, { value: control }, createElement(SidePanelHeader, { menu, children: createElement("span", null, "Home") })),
      ),
    );

  it("is as high as the top row of the page beside it, with no line of its own", () => {
    onPlatform("MacIntel");
    for (const row of [header(), html(createElement(chrome.WindowDragRow))]) expect(row).toContain("h-(--top-row)");
    // On the Mac one line runs under all of them (WindowRows).
    expect(header()).not.toMatch(/shadow-\[inset|border-b/);
  });

  it("shows ··· under the pointer and for the keyboard, before search, and only for a panel that has view actions", () => {
    expect(header()).not.toContain('aria-label="View options"');
    const markup = header(createElement("i"));
    const button = markup.match(/<button[^>]*aria-label="View options"[^>]*>/)![0];
    expect(button).toContain("opacity-0");
    expect(button).toContain("group-hover/panel-header:opacity-100");
    expect(button).toContain("group-has-[:focus-visible]/panel-header:opacity-100");
    expect(button).toContain("aria-expanded:opacity-100");
    expect(button).not.toContain("tabindex=\"-1\"");
    expect(markup.indexOf('aria-label="View options"')).toBeLessThan(markup.indexOf('aria-label="Search"'));
  });

  it("has the toggle, the title, then search (⌘K) in a browser too, with no drag region", () => {
    const markup = header();
    expect(markup).toContain("Home");
    // Its key in the words screen readers know, not as the chip shows it (⌘K).
    expect(markup).toMatch(/aria-keyshortcuts="(Meta|Control)\+K"[^>]* aria-label="Search"/);
    expect(markup.indexOf('aria-label="Hide side panel"')).toBeGreaterThan(-1);
    expect(markup.indexOf('aria-label="Hide side panel"')).toBeLessThan(markup.indexOf(">Home<"));
    expect(markup).not.toContain("data-tauri-drag-region");
  });

  it("aligns the desktop toggle before the title on Windows and Linux", () => {
    for (const platform of ["Win32", "Linux x86_64"]) {
      onPlatform(platform);
      const markup = header();
      expect(markup).toContain('aria-label="Hide side panel"');
      expect(markup.indexOf('aria-label="Hide side panel"')).toBeLessThan(markup.indexOf(">Home<"));
      expect(markup).toContain(`padding-left:${chrome.panelToggleInset()}px`);
      expect(chrome.panelToggleInset()).toBe(8);
      expect(markup).toMatch(/data-slot="sidebar-title"[^>]+pl-0/);
    }
  });

  it("aligns the Mac toggle before the title, clear of the traffic lights", () => {
    onPlatform("MacIntel");
    const markup = header();
    expect(markup).toContain('data-tauri-drag-region="deep"');
    expect(chrome.panelToggleInset()).toBe(chrome.TRAFFIC_LIGHTS_INSET);
    expect(markup).toContain(`padding-left:${chrome.panelToggleInset()}px`);
    expect(markup).toMatch(/data-slot="sidebar-title"[^>]+pl-0/);
    expect(markup).toContain('aria-label="Hide side panel"');
    expect(markup.indexOf('aria-label="Hide side panel"')).toBeLessThan(markup.indexOf(">Home<"));
    expect(markup.indexOf(">Home<")).toBeLessThan(markup.indexOf('aria-label="Search"'));
  });
});

describe("a panel's button", () => {
  it("says what it does", () => {
    expect(panelToggleLabel({ label: "Side panel", open: true })).toBe("Hide side panel");
    expect(panelToggleLabel({ label: "File panel", open: false })).toBe("Show file panel");
  });
});

describe("the side panel's reopen button (the founder, 2026-12-13)", () => {
  const closed = { id: "side", label: "Side panel", place: "side" as const, open: false, toggle: () => undefined, shortcut: "mod+b" };
  const pane = (control: typeof closed | null, left: boolean, node: ReactNode) =>
    html(
      createElement(
        SidePanelControlContext,
        { value: control },
        createElement(chrome.PaneEdgesProvider, { left, right: true, children: node }),
      ),
    );

  it("sits only in the pane at the window's left edge, and only while the panel is closed", () => {
    expect(pane(closed, true, createElement(chrome.LeadingPanelToggle))).toContain('aria-label="Show side panel"');
    expect(pane(closed, false, createElement(chrome.LeadingPanelToggle))).toBe("<div></div>");
    expect(pane({ ...closed, open: true }, true, createElement(chrome.LeadingPanelToggle))).toBe("<div></div>");
    expect(pane(null, true, createElement(chrome.LeadingPanelToggle))).toBe("<div></div>");
  });

  it("gives a page with no header a top row for it in a browser too", () => {
    expect(pane(closed, true, createElement(chrome.WindowDragRow))).toContain('aria-label="Show side panel"');
    expect(pane(closed, true, createElement(chrome.WindowDragRow))).not.toContain("data-tauri-drag-region");
    expect(pane({ ...closed, open: true }, true, createElement(chrome.WindowDragRow))).toBe("<div></div>");
  });
});

describe("the side panel's button never moves (the founder, 2026-12-13)", () => {
  const control = { id: "side", label: "Side panel", place: "side" as const, open: true, toggle: () => undefined, shortcut: "mod+b" };
  const inset = (markup: string) => Number(markup.match(/padding-left:(\d+)px/)?.[1]);
  const open = () =>
    html(
      createElement(
        CommandPaletteContext,
        { value: { open: () => undefined, close: () => undefined } },
        createElement(SidePanelControlContext, { value: control }, createElement(SidePanelHeader, { children: createElement("span", null, "Home") })),
      ),
    );
  const closed = () =>
    html(
      createElement(
        SidePanelControlContext,
        { value: { ...control, open: false } },
        createElement(chrome.PaneEdgesProvider, { left: true, right: true, children: createElement(chrome.WindowDragRow) }),
      ),
    );

  it.each(["Win32", "Linux x86_64", "MacIntel"])("sits at the same inset open or closed on %s", (platform) => {
    onPlatform(platform);
    expect(inset(open())).toBe(chrome.panelToggleInset());
    expect(inset(closed())).toBe(chrome.panelToggleInset());
  });

  it("sits at the same inset open or closed in a browser", () => {
    expect(inset(open())).toBe(8);
    expect(inset(closed())).toBe(8);
  });
});
