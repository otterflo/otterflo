import { useLayoutEffect, useRef, useState } from "react";

/** The room inside an element, as it is laid out. Null until it was measured. */
export function useBoxSize<T extends HTMLElement = HTMLDivElement>(): [React.RefObject<T | null>, { width: number; height: number } | null] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Before the first picture of the page: what is drawn to this size is there with it.
    setSize({ width: element.clientWidth, height: element.clientHeight });
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size];
}
