/*
 * When Files Home counts as seen (contracts/product-api.md, "Files Home", "Visits"): once it has
 * been on screen for 5 seconds in a visible tab, so a quick reload or a glance passing through
 * doesn't move "since you were here"; then every 5 minutes while it stays on screen; and when the
 * person opens something from it. Plain TypeScript with its clock passed in, so tests drive it.
 */

export const SEEN_AFTER_MS = 5_000;
export const SEEN_EVERY_MS = 5 * 60_000;
/** Opening things from Home says so at most this often. */
const INTERACTION_GAP_MS = 10_000;

export interface SeenClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface SeenTimer {
  /** The page became visible or hidden. */
  setVisible(visible: boolean): void;
  /** The person opened something from Home: they saw it. */
  interacted(): void;
  stop(): void;
}

/** Starts counting from now, as Home goes on screen. `visible` is whether the tab is. */
export function startSeenTimer(ping: () => void, clock: SeenClock, visible: boolean): SeenTimer {
  let timer: unknown = null;
  let lastPing: number | null = null;
  let stopped = false;

  const clear = () => {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
  };
  const send = () => {
    lastPing = clock.now();
    ping();
  };
  const schedule = (ms: number) => {
    clear();
    timer = clock.setTimeout(() => {
      timer = null;
      if (stopped) return;
      send();
      schedule(SEEN_EVERY_MS);
    }, ms);
  };

  if (visible) schedule(SEEN_AFTER_MS);

  return {
    setVisible(next) {
      if (stopped) return;
      // Hidden, nothing counts; visible again, it takes the full 5 seconds again.
      if (next) schedule(SEEN_AFTER_MS);
      else clear();
    },
    interacted() {
      if (stopped) return;
      if (lastPing !== null && clock.now() - lastPing < INTERACTION_GAP_MS) return;
      send();
    },
    stop() {
      stopped = true;
      clear();
    },
  };
}
