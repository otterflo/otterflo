import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

let desktop = false;
vi.mock("@/features/desktop/bridge", async (original) => ({
  ...(await original<typeof import("@/features/desktop/bridge")>()),
  isDesktop: () => desktop,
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

  it("keeps a header beside the activity bar 12 px clear of the traffic lights", () => {
    expect(chrome.TRAFFIC_LIGHTS.end).toBe(chrome.TRAFFIC_LIGHTS.left + 3 * 12 + 2 * 8);
    expect(chrome.ACTIVITY_BAR_WIDTH + chrome.TRAFFIC_LIGHTS_INSET).toBe(chrome.TRAFFIC_LIGHTS.end + 12);
  });

  it.each(["mac", "desktop", "browser"])("limits the %s preview to the shell gallery", (mode) => {
    const search = `?chrome=${mode}`;
    vi.stubGlobal("location", { pathname: "/dev/shell", search });
    expect(chrome.windowChrome()).toBe(mode);
    expect(html(createElement(chrome.DevTrafficLights)).includes("rounded-full")).toBe(mode === "mac");
    vi.stubGlobal("location", { pathname: "/w/acme", search });
    expect(chrome.windowChrome()).toBe("browser");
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
        { value: { chatPanel: () => null, overlays: [], windowControls: Controls } },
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

describe("the side panel's header", () => {
  const control = { id: "side", label: "Side panel", place: "side" as const, open: true, toggle: () => undefined, shortcut: "mod+b" };
  const header = () =>
    html(
      createElement(
        CommandPaletteContext,
        { value: { open: () => undefined, close: () => undefined } },
        createElement(SidePanelControlContext, { value: control }, createElement(SidePanelHeader, { children: createElement("span", null, "Home") })),
      ),
    );

  it("has the toggle, the title, then search (⌘K) in a browser too, with no drag region", () => {
    const markup = header();
    expect(markup).toContain("Home");
    expect(markup).toContain('aria-label="Search"');
    expect(markup.indexOf('aria-label="Hide side panel"')).toBeGreaterThan(-1);
    expect(markup.indexOf('aria-label="Hide side panel"')).toBeLessThan(markup.indexOf(">Home<"));
    expect(markup).toContain("shadow-[inset_0_-1px");
    expect(markup).not.toContain("data-tauri-drag-region");
  });

  it("aligns the desktop toggle before the title above the divider on Windows and Linux", () => {
    for (const platform of ["Win32", "Linux x86_64"]) {
      onPlatform(platform);
      const markup = header();
      expect(markup).toContain('aria-label="Hide side panel"');
      expect(markup.indexOf('aria-label="Hide side panel"')).toBeLessThan(markup.indexOf(">Home<"));
      expect(markup).toContain("shadow-[inset_0_-1px_0_var(--border)]");
      expect(markup).toContain(`padding-left:${chrome.panelToggleInset()}px`);
      expect(chrome.panelToggleInset()).toBe(8);
      expect(markup).toMatch(/data-slot="sidebar-title"[^>]+pl-0/);
    }
  });

  it("aligns the Mac toggle before the title, clear of the traffic lights and above the divider", () => {
    onPlatform("MacIntel");
    const markup = header();
    expect(markup).toContain('data-tauri-drag-region="deep"');
    expect(chrome.panelToggleInset()).toBe(chrome.TRAFFIC_LIGHTS_INSET);
    expect(markup).toContain(`padding-left:${chrome.panelToggleInset()}px`);
    expect(markup).toContain("shadow-[inset_0_-1px_0_var(--border)]");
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
