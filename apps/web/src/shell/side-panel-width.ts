import { useCallback } from "react";
import { readStored, useStoredState } from "@/lib/local-storage";

/** The side panel's width, the line at its right included: to start with, and how far it can be dragged. */
export const SIDE_PANEL_WIDTH = { default: 270, min: 200, max: 480 } as const;

export function clampSidePanelWidth(width: number): number {
  return Math.round(Math.min(Math.max(width, SIDE_PANEL_WIDTH.min), SIDE_PANEL_WIDTH.max));
}

const KEY = "otterflo.shell.side-panel-width";

/** What the device keeps: the width the person dragged it to, or null while they never did. */
type KeptWidth = { width: number } | null;

/**
 * An earlier version kept a bare number, also for those who never dragged: 280, what it started
 * with then. Every other number is a width somebody chose.
 */
const STARTED_WITH = 280;

const isWidth = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isKept = (value: unknown): value is KeptWidth | number =>
  value === null || isWidth(value) || (typeof value === "object" && isWidth((value as { width?: unknown }).width));

/** The panel's width from what the device keeps. */
export function sidePanelWidth(kept: KeptWidth | number): number {
  const chosen = typeof kept === "number" ? (kept === STARTED_WITH ? null : kept) : (kept?.width ?? null);
  return chosen === null ? SIDE_PANEL_WIDTH.default : clampSidePanelWidth(chosen);
}

/** Its width as the device keeps it now, for code outside a component. */
export const sidePanelWidthNow = (): number => sidePanelWidth(readStored<KeptWidth | number>(KEY, null, isKept));

/** One width for every section, kept on this device. `reset` goes back to what it starts with. */
export function useSidePanelWidth(): { width: number; drag: (delta: number) => void; reset: () => void } {
  const [kept, setKept] = useStoredState<KeptWidth | number>(KEY, null, isKept);
  const drag = useCallback((delta: number) => setKept((previous) => ({ width: clampSidePanelWidth(sidePanelWidth(previous) + delta) })), [setKept]);
  const reset = useCallback(() => setKept(null), [setKept]);
  return { width: sidePanelWidth(kept), drag, reset };
}
