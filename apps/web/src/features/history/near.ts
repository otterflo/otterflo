import { useEffect, useMemo, useState, type RefObject } from "react";

/** So far from what shows of the list a line is drawn. Its picture is read much later, right before it shows. */
const NEAR_PX = 1_500;

export interface NearWatch {
  /** Says once when this comes near what shows of the list. */
  watch: (element: Element, isNear: () => void) => () => void;
}

/** One observer for all lines of a list. */
export function useNearWatch(scroller: RefObject<Element | null>): NearWatch {
  const watched = useMemo(() => {
    const waiting = new Map<Element, () => void>();
    let observer: IntersectionObserver | null = null;
    return {
      waiting,
      start(root: Element | null) {
        observer = new IntersectionObserver(
          (entries) => {
            for (const { target, isIntersecting } of entries) if (isIntersecting) waiting.get(target)?.();
          },
          { root, rootMargin: `${NEAR_PX}px 0px` },
        );
        for (const element of waiting.keys()) observer.observe(element);
        return () => {
          observer?.disconnect();
          observer = null;
        };
      },
      watch(element: Element, isNear: () => void) {
        waiting.set(element, isNear);
        observer?.observe(element);
        return () => {
          waiting.delete(element);
          observer?.unobserve(element);
        };
      },
    };
  }, []);
  // The lines ask first: their effects come before the list's.
  useEffect(() => watched.start(scroller.current), [watched, scroller]);
  return watched;
}

/** Whether a line was ever near what shows. Then it stays drawn. */
export function useWasNear(element: RefObject<Element | null>, { watch }: NearWatch, from: boolean): boolean {
  const [near, setNear] = useState(from);
  useEffect(() => (near || !element.current ? undefined : watch(element.current, () => setNear(true))), [near, element, watch]);
  return near;
}
