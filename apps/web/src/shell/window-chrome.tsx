import { createContext, useContext, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { desktopShell, isDesktop } from "@/features/desktop/bridge";
import { ShellSlotsContext } from "./slots";
import { useKeepFocus } from "./keep-focus";
import { PanelToggle } from "./layout-controls";
import type { PanelControl } from "./layout-store";

/*
 * The window around the app, now that there is no title bar (2026-12-08): the top row of each
 * pane is the window's top. In the Otterflo app those rows move the window: the left menu's first
 * row, the side panel's header, the chat header, the file panel's tab bar and the pages' top rows
 * are drag regions (`data-tauri-drag-region="deep"`: their empty space and text drag, their buttons
 * and tabs still click, and a double-click zooms). On the Mac the traffic lights stand in the left
 * menu's first row, which has no logo there, and end just before its edge, so the header beside
 * them leaves a little room. One line runs under all of those rows there, across the window
 * (`WindowRows`), and the menu's own edge starts below it: nothing crosses the lights. On Windows and Linux the window's own buttons go at the right end of
 * the rightmost pane's top row (`WindowControlsSlot`).
 */

/** Where the app runs: a browser tab, the Mac app (traffic lights at the top left), or the app on Windows or Linux. */
export type WindowChrome = "browser" | "mac" | "desktop";

/**
 * Development only: `?chrome=mac` on any address draws the Mac app's chrome in that browser tab until
 * `?chrome=browser`, and `localStorage["otterflo.dev.window-chrome"] = "mac"` in every tab, for screenshots.
 */
export const DEV_CHROME_KEY = "otterflo.dev.window-chrome";

function devChrome(): WindowChrome | null {
  if (!import.meta.env.DEV) return null;
  // Preview a single shell without changing the mode for other browser tabs.
  if (globalThis.location?.pathname === "/dev/shell") {
    const preview = new URLSearchParams(globalThis.location.search).get("chrome");
    if (preview === "desktop" || preview === "mac" || preview === "browser") return preview;
  }
  try {
    const asked = new URLSearchParams(globalThis.location?.search).get("chrome");
    // Kept for the tab, because the pages opened from here don't have it in their address.
    if (asked === "mac" || asked === "browser") globalThis.sessionStorage?.setItem(DEV_CHROME_KEY, asked);
    return (globalThis.sessionStorage?.getItem(DEV_CHROME_KEY) ?? globalThis.localStorage?.getItem(DEV_CHROME_KEY)) === "mac" ? "mac" : null;
  } catch {
    return null;
  }
}

/** Which chrome a page in `desktop` (the Otterflo app or not) on `platform` (`navigator.platform` or the user agent) gets. */
export function chromeOf(desktop: boolean, platform: string): WindowChrome {
  if (!desktop) return "browser";
  return /mac/i.test(platform) ? "mac" : "desktop";
}

/** This page's chrome. It never changes while the page lives. */
export function windowChrome(): WindowChrome {
  const forced = devChrome();
  if (forced) return forced;
  const nav = globalThis.navigator as (Navigator & { userAgentData?: { platform?: string } }) | undefined;
  return chromeOf(isDesktop(), nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || "");
}

/** Whether the traffic lights are drawn over the page (the Mac app, or the development stand-in). */
export function hasTrafficLights(): boolean {
  return windowChrome() === "mac";
}

/**
 * The Mac's traffic lights (apps/desktop/src-tauri/src/windows.rs): three 12 px buttons 8 apart,
 * 14 px from the window's left edge, their middle that of the top row (`topRow`). They end 66 px in;
 * a header keeps 12 px clear of them, so its text starts 78 px in.
 */
export const TRAFFIC_LIGHTS = { left: 14, end: 66, clear: 78 } as const;

/** How high the top row of every pane is, in a browser and in the app on Windows and Linux. */
const TOP_ROW = 48;
/** On the Mac, its line included. */
const MAC_TOP_ROW = 40;

/**
 * How high the top row of every pane is here. The Mac app puts its traffic lights in the middle of
 * it and says for which height (`otterfloDesktopShell.topRow`): one from before 0.35 has them in the
 * middle of 48, and keeps that row until it is updated.
 */
export function topRow(): number {
  if (!hasTrafficLights()) return TOP_ROW;
  return devChrome() === "mac" || desktopShell()?.topRow === MAC_TOP_ROW ? MAC_TOP_ROW : TOP_ROW;
}

/** `--top-row`, the height every top row reads (packages/ui/src/styles/globals.css has the browser's). */
export function topRowStyle(): CSSProperties {
  return { "--top-row": `${topRow()}px` } as CSSProperties;
}

/**
 * What stands side by side in the window: the left menu, the side panel and the page. In the Mac app
 * one line runs across all of them under their top rows. It is one line and not each row's own, so
 * it can't break between two panes, whatever page is open.
 */
export function WindowRows({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn("relative flex min-h-0 flex-1 overflow-clip", className)} style={topRowStyle()}>
      {children}
      {hasTrafficLights() ? <div aria-hidden data-slot="top-line" className="pointer-events-none absolute inset-x-0 top-[calc(var(--top-row)-1px)] z-30 h-px bg-border" /> : null}
    </div>
  );
}

/** The left menu's width, its line included (./left-menu.tsx). */
export const LEFT_MENU_WIDTH = 70;

/** How far into a pane, at the left menu's edge, the traffic lights reach with their 12 px gap. */
export const TRAFFIC_LIGHTS_INSET = TRAFFIC_LIGHTS.clear - LEFT_MENU_WIDTH;

/** Props that make an element a drag region in the Otterflo app; nothing in a browser. */
export function windowDragRegion(): { "data-tauri-drag-region"?: "deep" } {
  return windowChrome() === "browser" ? {} : { "data-tauri-drag-region": "deep" };
}

/** Whether a pane touches the window's left edge (right after the left menu) and its right edge. */
export interface PaneEdges {
  left: boolean;
  right: boolean;
}

const PaneEdgesContext = createContext<PaneEdges>({ left: false, right: false });

/** The edges the pane around this one touches. */
export function usePaneEdges(): PaneEdges {
  return useContext(PaneEdgesContext);
}

/**
 * Marks which window edges the panes inside touch. The shell's main view starts with the right
 * edge, and the left one while the side panel is hidden; a split (./split-view.tsx) gives each
 * side its own share.
 */
export function PaneEdgesProvider({ left, right, children }: PaneEdges & { children: ReactNode }) {
  return <PaneEdgesContext value={{ left, right }}>{children}</PaneEdgesContext>;
}

/** The pane's share of its parent's edges: the left pane of a split keeps the left edge, the right pane the right one. */
export function PaneSide({ side, children }: { side: "left" | "right" | "both"; children: ReactNode }) {
  const edges = usePaneEdges();
  return (
    <PaneEdgesContext value={{ left: edges.left && side !== "right", right: edges.right && side !== "left" }}>{children}</PaneEdgesContext>
  );
}

/**
 * Where the side panel's button sits, from the left menu's edge, with the panel open (before its
 * title) or closed (at the start of the pane's top row), so it never moves (the founder, 2026-12-13):
 * just clear of the Mac's traffic lights, else 8 px in.
 */
export function panelToggleInset(): number {
  return hasTrafficLights() ? TRAFFIC_LIGHTS_INSET : 8;
}

/** Extra room at the left of a pane's top row while the traffic lights reach into it; 0 elsewhere. */
export function useLeadingInset(): number {
  const edges = usePaneEdges();
  return edges.left && hasTrafficLights() ? TRAFFIC_LIGHTS_INSET : 0;
}

/** The side panel's show and hide control, for its header and the pane beside the left menu. */
export const SidePanelControlContext = createContext<SidePanelControl | null>(null);

export interface SidePanelControl extends PanelControl {
  /** For the page the panel lies over: the panel's own button lies on the place of the page's. */
  covered?: boolean;
}

/**
 * The side panel's button, in the panel's own header or in the page's top row. It looks as if it never moved, and the keyboard
 * stays on it too: pressed again, it brings back what it hid.
 */
export function SidePanelToggle({ control, className }: { control: PanelControl; className?: string }) {
  const around = useRef<HTMLSpanElement>(null);
  useKeepFocus("the side panel's button", around);
  return (
    <span ref={around} className="contents">
      <PanelToggle control={control} className={cn("size-7 shrink-0", className)} />
    </span>
  );
}

/**
 * The side panel's reopen button while the panel is closed, at the start of the top row of the pane
 * at the window's left edge: the left menu's own top row never changes, so
 * its sections never move. An open panel has the button before its own title (SidePanelHeader).
 */
export function LeadingPanelToggle({ className }: { className?: string }) {
  const control = useContext(SidePanelControlContext);
  if (!useLeadingToggle() || !control) return null;
  // Only its place, so the row stays as it is: a second button there could be reached and not be seen.
  if (control.covered) return <span className={cn("size-7 shrink-0", className)} />;
  return <SidePanelToggle control={control} className={className} />;
}

/** Whether this pane's top row holds the closed side panel's reopen button. */
export function useLeadingToggle(): boolean {
  const control = useContext(SidePanelControlContext);
  const edges = usePaneEdges();
  return Boolean(control && !control.open && edges.left);
}

/**
 * The left padding of a pane's top row: the toggle's own inset while the row starts with the reopen
 * button (panelToggleInset), else the row's own padding, kept clear of the traffic lights.
 */
export function useLeadingPadding(own: number): number {
  const toggle = useLeadingToggle();
  const lights = useLeadingInset();
  return toggle ? panelToggleInset() : Math.max(own, lights);
}

/** What every page's top row has for the chat beside it. */
export interface PageToolsPlace {
  /** A button that brings a chat, or × for the page (features/chats/beside/page-tools.tsx). */
  tools: ReactNode;
  /** The page's top row says that it is there, and with the answer that it has gone: a page without one gets a row from the frame. */
  onRow: () => () => void;
}

/** Null outside a page. */
export const PageToolsContext = createContext<PageToolsPlace | null>(null);

/**
 * The right end of a pane's top row: a page's part of the chat beside it, then the window's own
 * buttons (minimize, maximize, close) at the window's right edge, in the Otterflo app on Windows and
 * Linux. The app fills `windowControls` in the shell's slots (./registry.ts) once it draws its own;
 * until then the system's title bar has them and nothing is drawn for them.
 */
export function WindowControlsSlot() {
  const edges = usePaneEdges();
  const page = useContext(PageToolsContext);
  const Controls = useContext(ShellSlotsContext)?.windowControls;
  useLayoutEffect(() => page?.onRow(), [page]);
  return (
    <>
      {page?.tools}
      {edges.right && Controls && windowChrome() === "desktop" ? <Controls /> : null}
    </>
  );
}

/**
 * The top row of a page that has no header of its own (Home, the Guide, a teamspace): the side
 * panel's reopen button, and at its right end the page's part of the chat beside it and the
 * window's own buttons on Windows and Linux. It moves the window in the Otterflo app. In a browser
 * the page starts at the top while there is nothing to put in it.
 */
export function WindowDragRow({ className }: { className?: string }) {
  const toggle = useLeadingToggle();
  const page = useContext(PageToolsContext);
  const paddingLeft = useLeadingPadding(10);
  if (windowChrome() === "browser" && !toggle && !page) return null;
  return (
    <div
      {...windowDragRegion()}
      className={cn("flex h-(--top-row) shrink-0 items-center gap-2 bg-background pr-2.5 select-none", className)}
      style={{ paddingLeft }}
    >
      <LeadingPanelToggle />
      <span className="flex-1" />
      <WindowControlsSlot />
    </div>
  );
}

/** Development only: gray stand-ins for the traffic lights, where the Mac app draws them, while `DEV_CHROME_KEY` asks for them. */
export function DevTrafficLights() {
  if (devChrome() !== "mac") return null;
  return (
    <div aria-hidden className="pointer-events-none fixed z-50 flex gap-2" style={{ left: TRAFFIC_LIGHTS.left, top: topRow() / 2 - 6 }}>
      <span className="size-3 rounded-full bg-[#ff5f57]" />
      <span className="size-3 rounded-full bg-[#febc2e]" />
      <span className="size-3 rounded-full bg-[#28c840]" />
    </div>
  );
}
