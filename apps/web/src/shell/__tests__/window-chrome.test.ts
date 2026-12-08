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
const { SidePanelHeader } = await import("../side-panel-header");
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
  const header = () =>
    html(
      createElement(
        CommandPaletteContext,
        { value: { open: () => undefined, close: () => undefined } },
        createElement(SidePanelHeader, { children: createElement("span", null, "Acme Studio") }),
      ),
    );

  it("has the title, then search (⌘K)", () => {
    const markup = header();
    expect(markup).toContain("Acme Studio");
    expect(markup).toContain('aria-label="Search"');
    expect(markup).not.toContain("data-tauri-drag-region");
  });

  it("moves the window in the Mac app and starts clear of the traffic lights", () => {
    onPlatform("MacIntel");
    const markup = header();
    expect(markup).toContain('data-tauri-drag-region="deep"');
    expect(markup).toContain(`padding-left:${chrome.TRAFFIC_LIGHTS_INSET}px`);
  });
});

describe("a panel's button", () => {
  it("says what it does", () => {
    expect(panelToggleLabel({ label: "Side panel", open: true })).toBe("Hide the side panel");
    expect(panelToggleLabel({ label: "File panel", open: false })).toBe("Show the file panel");
  });
});
