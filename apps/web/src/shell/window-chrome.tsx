import { createContext, useContext, type ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { isDesktop } from "@/features/desktop/bridge";
import { ShellSlotsContext } from "./slots";

/*
 * The window around the app, now that there is no title bar (2026-12-08): the top row of each
 * pane is the window's top. In the Otterflo app those rows move the window: the side panel's
 * header, the chat header, the file panel's tab bar and the pages' top rows are drag regions
 * (`data-tauri-drag-region="deep"`: their empty space and text drag, their buttons and tabs still
 * click, and a double-click zooms). On the Mac the traffic lights sit over the top of the activity
 * bar and run past its 60 px edge, so the header beside them leaves room. On Windows and Linux the
 * window's own buttons go at the right end of the rightmost pane's top row (`WindowControlsSlot`).
 */

/** Where the app runs: a browser tab, the Mac app (traffic lights at the top left), or the app on Windows or Linux. */
export type WindowChrome = "browser" | "mac" | "desktop";

/** Development only: `localStorage["otterflo.dev.window-chrome"] = "mac"` draws the Mac app's chrome in a browser, for screenshots. */
export const DEV_CHROME_KEY = "otterflo.dev.window-chrome";

function devChrome(): WindowChrome | null {
  if (!import.meta.env.DEV) return null;
  try {
    return globalThis.localStorage?.getItem(DEV_CHROME_KEY) === "mac" ? "mac" : null;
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
 * 14 px from the window's left edge, centered on the 40 px top row. They end 66 px in; a header
 * keeps 12 px clear of them, so its text starts 78 px in.
 */
export const TRAFFIC_LIGHTS = { left: 14, end: 66, clear: 78, centerY: 20 } as const;

/** The activity bar's width (./activity-bar.tsx). */
export const ACTIVITY_BAR_WIDTH = 60;

/** How far into a pane, at the activity bar's edge, the traffic lights reach with their 12 px gap. */
export const TRAFFIC_LIGHTS_INSET = TRAFFIC_LIGHTS.clear - ACTIVITY_BAR_WIDTH;

/** Props that make an element a drag region in the Otterflo app; nothing in a browser. */
export function windowDragRegion(): { "data-tauri-drag-region"?: "deep" } {
  return windowChrome() === "browser" ? {} : { "data-tauri-drag-region": "deep" };
}

/** Whether a pane touches the window's left edge (right after the activity bar) and its right edge. */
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

/** Extra room at the left of a pane's top row while the traffic lights reach into it; 0 elsewhere. */
export function useLeadingInset(): number {
  const edges = usePaneEdges();
  return edges.left && hasTrafficLights() ? TRAFFIC_LIGHTS_INSET : 0;
}

/**
 * The window's own buttons (minimize, maximize, close) at the right end of the rightmost pane's top
 * row, in the Otterflo app on Windows and Linux. The app fills `windowControls` in the shell's
 * slots (./registry.ts) once it draws its own; until then the system's title bar has them and
 * this renders nothing.
 */
export function WindowControlsSlot() {
  const edges = usePaneEdges();
  const Controls = useContext(ShellSlotsContext)?.windowControls;
  if (!edges.right || !Controls || windowChrome() !== "desktop") return null;
  return <Controls />;
}

/**
 * The top row of a page that has no header of its own (Home, the Guide, a teamspace): nothing in
 * a browser, where the page starts at the top; a 40 px drag region in the Otterflo app, holding
 * the window's buttons at the right on Windows and Linux.
 */
export function WindowDragRow({ className }: { className?: string }) {
  if (windowChrome() === "browser") return null;
  return (
    <div {...windowDragRegion()} className={cn("flex h-10 shrink-0 items-center justify-end bg-background pr-1.5 select-none", className)}>
      <WindowControlsSlot />
    </div>
  );
}

/** Development only: gray stand-ins for the traffic lights, where the Mac app draws them, while `DEV_CHROME_KEY` asks for them. */
export function DevTrafficLights() {
  if (!devChrome()) return null;
  return (
    <div aria-hidden className="pointer-events-none fixed z-50 flex gap-2" style={{ left: TRAFFIC_LIGHTS.left, top: TRAFFIC_LIGHTS.centerY - 6 }}>
      <span className="size-3 rounded-full bg-[#ff5f57]" />
      <span className="size-3 rounded-full bg-[#febc2e]" />
      <span className="size-3 rounded-full bg-[#28c840]" />
    </div>
  );
}
