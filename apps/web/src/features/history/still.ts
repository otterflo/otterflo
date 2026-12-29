import { useCallback, useLayoutEffect, useRef, type MouseEvent } from "react";

/** This long after the lines moved, a click may have been meant for the one that stood there before. */
const STILL_AFTER_MS = 1_000;

/** Whether the lines that were there stand where they stood. More of them at the end moves none. */
export const isStill = (before: readonly string[], now: readonly string[]): boolean => before.length <= now.length && before.every((key, index) => key === now[index]);

/**
 * New lines come in at the top on their own, and push the others down under a resting pointer. A click on
 * a line's button right then would undo another change than the one that was aimed at, so it does nothing.
 * The second half of a double click doesn't either.
 */
export function useAimed(keys: readonly string[]): (click: MouseEvent) => void {
  const seen = useRef<{ keys: readonly string[]; movedAt: number | null }>({ keys, movedAt: null });
  useLayoutEffect(() => {
    if (!isStill(seen.current.keys, keys)) seen.current.movedAt = performance.now();
    seen.current.keys = keys;
  }, [keys]);
  return useCallback((click) => {
    const { detail, timeStamp } = click.nativeEvent;
    const { movedAt } = seen.current;
    // A key that presses a button has no `detail`: it goes to the button that has the focus, wherever that moved.
    const isMissed = detail > 1 || (detail === 1 && movedAt !== null && timeStamp - movedAt < STILL_AFTER_MS);
    if (!isMissed || !(click.target instanceof Element) || !click.target.closest("[data-slot=row-actions], [data-slot=row-buttons]")) return;
    click.preventDefault();
    click.stopPropagation();
  }, []);
}
