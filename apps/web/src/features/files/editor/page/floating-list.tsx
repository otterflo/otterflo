import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@otterflo/ui/lib/utils";

/*
 * The popup the "/" and "@" menus share (W65): 300 wide, radius 10, the popover shadow, placed
 * under the caret, or above it when there's no room below. Focus stays in the page.
 */

const GAP = 6;
const MARGIN = 8;

export function FloatingList({
  rect,
  label,
  className,
  children,
}: {
  rect: DOMRect | null;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !rect) return;
    const { width, height } = element.getBoundingClientRect();
    const below = rect.bottom + GAP;
    const top = below + height > window.innerHeight - MARGIN && rect.top - GAP - height > MARGIN ? rect.top - GAP - height : below;
    const left = Math.max(MARGIN, Math.min(rect.left - 6, window.innerWidth - width - MARGIN));
    setPosition({ top, left });
  }, [rect, children]);

  if (!rect) return null;
  return createPortal(
    <div
      ref={ref}
      role="listbox"
      aria-label={label}
      // Clicks pick items without taking focus from the page.
      onMouseDown={(event) => event.preventDefault()}
      style={{ top: position?.top ?? rect.bottom + GAP, left: position?.left ?? rect.left, visibility: position ? "visible" : "hidden" }}
      className={cn(
        "fixed z-50 flex max-h-[min(480px,calc(100vh-32px))] w-75 flex-col overflow-y-auto rounded-lg border border-foreground/10 bg-popover p-1 text-popover-foreground shadow-popover",
        className,
      )}
    >
      {children}
    </div>,
    document.body,
  );
}

/** Text with the typed part in the accent colour (W65's "pric" in pricing-page.md). */
export function Matched({ text, ranges }: { text: string; ranges: ReadonlyArray<readonly [number, number]> }) {
  if (!ranges.length) return <>{text}</>;
  const parts: ReactNode[] = [];
  let at = 0;
  ranges.forEach(([start, end], index) => {
    if (start > at) parts.push(text.slice(at, start));
    parts.push(
      <span key={index} className="text-primary dark:text-link">
        {text.slice(start, end)}
      </span>,
    );
    at = end;
  });
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}
