import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/** Under this width the panels beside a model and a board fold: what they are about needs the room. */
export const FOLD_WIDTH = 860;

/** Whether the panels fold: the place is narrower than FOLD_WIDTH, or whoever draws it says so. */
export function useFold(says: boolean): [RefObject<HTMLDivElement | null>, boolean] {
  const root = useRef<HTMLDivElement>(null);
  const [folds, setFolds] = useState(says);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const measure = () => setFolds(element.clientWidth > 0 && element.clientWidth < FOLD_WIDTH);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [root, says || folds];
}
