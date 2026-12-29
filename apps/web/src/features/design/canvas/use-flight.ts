import { useCallback, useEffect, useRef } from "react";
import { viewBetween, type Viewport } from "./geometry";

const FLIGHT_MS = 240;

/**
 * Moves the canvas to another view in a short flight, so the eye can follow where it went. A scroll, a
 * pinch or a drag meanwhile wins at once. For someone who asked for less motion it is there in one step.
 */
export function useFlight(view: Viewport, setView: (view: Viewport) => void, size: () => { width: number; height: number }): (to: Viewport) => void {
  const latest = useRef({ view, size });
  latest.current = { view, size };
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return useCallback(
    (to) => {
      cancelAnimationFrame(frame.current);
      const from = latest.current.view;
      if (from === to) return;
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
        setView(to);
        return;
      }
      const start = performance.now();
      const over = latest.current.size();
      const own = new Set<Viewport>([from]);
      const step = () => {
        if (!own.has(latest.current.view)) return;
        const part = Math.min(1, (performance.now() - start) / FLIGHT_MS);
        const next = part === 1 ? to : viewBetween(from, to, 1 - (1 - part) ** 3, over);
        own.add(next);
        setView(next);
        if (part < 1) frame.current = requestAnimationFrame(step);
      };
      frame.current = requestAnimationFrame(step);
    },
    [setView],
  );
}
