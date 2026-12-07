import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/** How far above the end still counts as at the end, in pixels. */
const SLACK = 32;

export interface ScrollMetrics {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
}

/**
 * Whether the person scrolled a column down to its end. A column still at its top isn't, even
 * when everything fits, so a page whose activity loads late never jumps away from its title.
 */
export function atEnd({ scrollTop, clientHeight, scrollHeight }: ScrollMetrics): boolean {
  return scrollTop > 0 && scrollHeight - clientHeight - scrollTop <= SLACK;
}

/**
 * Keeps a scrolled column at its end as activity arrives (a run's new steps, an approval, a
 * comment) while the person is there, following an agent at the bottom of a task. Anywhere else
 * the column stays where they left it. `change` is what grows the column: a new value moves it.
 */
export function useFollowEnd(scroller: RefObject<HTMLElement | null>, change: string | number) {
  const following = useRef(false);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const onScroll = () => {
      following.current = atEnd(element);
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => element.removeEventListener("scroll", onScroll);
  }, [scroller]);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [scroller, change]);
}
