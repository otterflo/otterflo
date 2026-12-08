import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ResizeHandle } from "@otterflo/ui/components/resize-handle";
import { isNumber, useStoredState } from "@/lib/local-storage";
import { PaneSide } from "./window-chrome";

/** The side panel's width (W04): 260px by default, dragged between 200 and 480, kept on this device. */
export const SIDE_PANEL_WIDTH = { default: 260, min: 200, max: 480 } as const;

export function clampSidePanelWidth(width: number): number {
  return Math.round(Math.min(Math.max(width, SIDE_PANEL_WIDTH.min), SIDE_PANEL_WIDTH.max));
}

/** Keeps a width between its bounds; the primary view keeps at least `minPrimary`. */
export function clampSplitWidth(width: number, container: number, min: number, minPrimary: number): number {
  const max = Math.max(min, container - minPrimary - 1);
  return Math.round(Math.min(Math.max(width, min), max));
}

/**
 * The main area's split (W04): the primary view takes the remaining width and the secondary
 * panel sits at the right (or the left, `secondarySide`) with a width the person drags. The width
 * is remembered on this device under `storageKey`, whichever side the panel is on. `extraWidth` widens the panel while something inside it is open,
 * such as the 280px history drawer (W05). `syncedWidth` and `onWidthChange` keep the width
 * somewhere else too (the person's UI settings): a width from there replaces this device's, and
 * every drag (or a reset, as null) is reported.
 */
export function SplitView({
  primary,
  secondary,
  storageKey,
  defaultWidth = 480,
  minWidth = 360,
  minPrimaryWidth = 320,
  extraWidth = 0,
  label = "Resize panels",
  secondarySide = "right",
  syncedWidth,
  onWidthChange,
}: {
  primary: ReactNode;
  /** Leave out to give the primary view the whole width. */
  secondary?: ReactNode;
  storageKey: string;
  defaultWidth?: number;
  minWidth?: number;
  minPrimaryWidth?: number;
  extraWidth?: number;
  label?: string;
  /** Where the secondary panel sits: at the right (default) or the left. */
  secondarySide?: "left" | "right";
  /** The width kept elsewhere; null or left out: this device's. */
  syncedWidth?: number | null;
  /** Each new width the person drags to, or null when they reset it. */
  onWidthChange?: (width: number | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [stored, setStored] = useStoredState(`otterflo.split.${storageKey}`, defaultWidth, isNumber);
  useEffect(() => {
    if (syncedWidth != null) setStored(syncedWidth);
  }, [syncedWidth, setStored]);
  const report = useRef(onWidthChange);
  report.current = onWidthChange;

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setContainerWidth(entry?.contentRect.width ?? 0));
    observer.observe(element);
    setContainerWidth(element.getBoundingClientRect().width);
    return () => observer.disconnect();
  }, []);

  const width = containerWidth
    ? clampSplitWidth(stored + extraWidth, containerWidth, minWidth + extraWidth, minPrimaryWidth)
    : stored + extraWidth;

  const left = secondarySide === "left";
  const handle = secondary ? (
    <ResizeHandle
      key="handle"
      label={label}
      value={width}
      min={minWidth}
      onResize={(delta) =>
        setStored((previous) => {
          // Dragging toward the primary view widens the panel: left for a panel at the right.
          const next = clampSplitWidth(previous + extraWidth + (left ? delta : -delta), containerWidth, minWidth + extraWidth, minPrimaryWidth) - extraWidth;
          report.current?.(next);
          return next;
        })
      }
      onReset={() => {
        setStored(defaultWidth);
        report.current?.(null);
      }}
    />
  ) : null;
  const panel = secondary ? (
    <div key="secondary" className="flex min-w-0 shrink-0 flex-col" style={{ width }}>
      <PaneSide side={left ? "left" : "right"}>{secondary}</PaneSide>
    </div>
  ) : null;

  // Keyed, so moving the panel to the other side keeps both views mounted.
  const main = (
    <div key="primary" className="flex min-w-0 flex-1 flex-col">
      {/* Which window edges each side touches, for its top row (./window-chrome.tsx). */}
      <PaneSide side={!secondary ? "both" : left ? "right" : "left"}>{primary}</PaneSide>
    </div>
  );
  return (
    <div ref={containerRef} className="flex min-h-0 min-w-0 flex-1">
      {left ? [panel, handle, main] : [main, handle, panel]}
    </div>
  );
}
