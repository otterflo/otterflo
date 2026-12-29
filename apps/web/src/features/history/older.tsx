import { useEffect, useRef, type RefObject } from "react";
import { Button } from "@otterflo/ui/components/button";
import { TryAgain } from "@/features/files/home/home-section";
import { LineSkeletons } from "./skeletons";
import type { Older } from "./use-history";

/** Older changes are read this far before the end of the list. */
const AHEAD_PX = 1_000;

/** The end of the list, which reads on as someone comes near it. `isEmpty`: nothing is above it, so the page speaks for itself. */
export function OlderChanges({ older: { state, read }, lines, scroller, isEmpty }: { older: Older; lines: number; scroller: RefObject<HTMLElement | null>; isEmpty: boolean }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state !== "more" || !end.current) return;
    // Made anew after each page, so that it reads on when the end is still in sight.
    const observer = new IntersectionObserver((entries) => entries.at(-1)!.isIntersecting && read(), { root: scroller.current, rootMargin: `${AHEAD_PX}px 0px` });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [state, read, lines, scroller]);
  return (
    <div ref={end} className={isEmpty ? undefined : "pt-5"}>
      {isEmpty ? null : state === "reading" || state === "more" ? (
        <LineSkeletons count={2} />
      ) : state === "failed" ? (
        <TryAgain onRetry={read}>Couldn't load older changes.</TryAgain>
      ) : state === "quiet" ? (
        <Button variant="ghost" className="ml-8 text-muted-foreground hover:text-foreground focus-visible:text-foreground" onClick={read}>
          Look further back
        </Button>
      ) : null}
    </div>
  );
}
