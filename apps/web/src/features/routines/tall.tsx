import { useLayoutEffect, useRef, useState, type FocusEvent, type ReactNode } from "react";
import { OpenChevron } from "@otterflo/ui/components/open-row";
import { cn } from "@otterflo/ui/lib/utils";

/** What is a little too tall isn't cut: a button in the place of two lines helps nobody. */
const SLACK = 96;

/**
 * Something long that shows only its beginning, with all of it a click away. `most` is how tall that
 * beginning is. Children that would take long to draw can be a function: until all of it shows, more than
 * `most` needs is not drawn.
 */
export function Tall({
  most,
  label,
  inCard = false,
  className,
  children,
}: {
  most: number;
  /** What its button shows all of, for screen readers: "the instructions". */
  label: string;
  /** It fills a card, and its button is the card's last row. */
  inCard?: boolean;
  className?: string;
  children: ReactNode | ((isOpen: boolean) => ReactNode);
}) {
  const inside = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const box = inside.current;
    if (!box) return;
    const measure = () => setHeight(box.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const isTall = height > most + SLACK;
  const isCut = isTall && !open;

  /** What the keyboard reaches under the cut is shown. */
  const showFocused = ({ currentTarget, target }: FocusEvent<HTMLDivElement>) => {
    if (isCut && target.getBoundingClientRect().bottom > currentTarget.getBoundingClientRect().bottom - 32) setOpen(true);
  };

  const words = (
    <span>
      {open ? "Show less" : "Show all"}
      <span className="sr-only"> of {label}</span>
    </span>
  );
  return (
    <div className={className}>
      {/* Only its height is cut: marks and buttons may stand beside it. */}
      <div className={cn("relative", isCut && "overflow-y-clip")} style={isCut ? { height: most } : undefined} onFocus={showFocused}>
        <div ref={inside} className="flow-root">
          {typeof children === "function" ? children(open) : children}
        </div>
        {isCut ? <span aria-hidden className={cn("pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-linear-to-t to-transparent", inCard ? "from-card" : "from-background")} /> : null}
      </div>
      {!isTall ? null : inCard ? (
        <div className="mt-px border-t border-line-subtle pt-px">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="flex min-h-11 w-full items-center justify-between rounded-[9px] pr-3 pl-3.5 text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
          >
            {words}
            <OpenChevron open={open} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="mt-1.5 -ml-2 flex min-h-7 items-center rounded-md px-2 text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
        >
          {words}
        </button>
      )}
    </div>
  );
}
