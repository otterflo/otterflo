import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ResizeHandle } from "@otterflo/ui/components/resize-handle";
import { isNumber, useStoredState } from "@/lib/local-storage";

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
 * panel sits at the right with a width the person drags. The width is remembered on this
 * device under `storageKey`. `extraWidth` widens the panel while something inside it is open,
 * such as the 280px history drawer (W05).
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
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [stored, setStored] = useStoredState(`otterflo.split.${storageKey}`, defaultWidth, isNumber);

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

  return (
    <div ref={containerRef} className="flex min-h-0 min-w-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">{primary}</div>
      {secondary ? (
        <>
          <ResizeHandle
            label={label}
            value={width}
            min={minWidth}
            onResize={(delta) =>
              setStored((previous) => {
                const next = clampSplitWidth(previous + extraWidth - delta, containerWidth, minWidth + extraWidth, minPrimaryWidth);
                return next - extraWidth;
              })
            }
            onReset={() => setStored(defaultWidth)}
          />
          <div className="flex min-w-0 shrink-0 flex-col" style={{ width }}>
            {secondary}
          </div>
        </>
      ) : null}
    </div>
  );
}
