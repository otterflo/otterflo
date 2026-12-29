import { useLayoutEffect, useState } from "react";

/** How far outside the screen still counts as near, in px: what scrolls in next is ready before it shows. */
const NEAR = 600;

/**
 * Whether an element is on the screen or near it: true as it comes near, false again once it is far
 * away. For what costs to read and to draw, such as a design's picture in a long list.
 */
export function useNear(margin = NEAR): [(element: Element | null) => void, boolean] {
  const [element, setElement] = useState<Element | null>(null);
  // Where nothing can watch it, everything is near.
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  useLayoutEffect(() => {
    if (!element || typeof IntersectionObserver === "undefined") return;
    // The first answer at once, so a picture that is ready comes with its card and not a moment later.
    const box = element.getClientRects()[0];
    setNear(Boolean(box && box.bottom > -margin && box.top < window.innerHeight + margin && box.right > -margin && box.left < window.innerWidth + margin));
    const around = `${margin}px`;
    // rootMargin only reaches past the window. In a list that scrolls by itself scrollMargin does; an
    // engine that doesn't know it says near when the element shows.
    const options: IntersectionObserverInit & { scrollMargin: string } = { rootMargin: around, scrollMargin: around };
    const observer = new IntersectionObserver((entries) => setNear(entries[entries.length - 1]!.isIntersecting), options);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, margin]);
  return [setElement, near];
}
