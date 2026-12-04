/*
 * The frame loader (W106): the halftone sea beside an artboard's name on the canvas while an agent
 * writes that artboard. When the agent stops writing it (it moves on to another artboard, its run
 * ends, or it goes quiet), the sea lies flat and gray for FLAT_MS, then fades over FADE_MS and is
 * gone. Plain TypeScript: the steps are worked out from the artboards being designed now and the
 * time, so they are tested without a browser; use-frame-loaders.ts runs them on timers.
 */

export type FrameLoaderPhase = "working" | "flat" | "fading";

export interface FrameLoader {
  phase: FrameLoaderPhase;
  /** When it entered the phase (ms). */
  since: number;
}

export type FrameLoaders = ReadonlyMap<string, FrameLoader>;

/** How long the sea lies flat before it fades. */
export const FLAT_MS = 1200;
/** How long it fades (the label's opacity transition, canvas/canvas.tsx). */
export const FADE_MS = 600;

export interface FrameLoaderStep {
  loaders: FrameLoaders;
  /** When the next step is due (ms), or null when nothing waits. */
  wakeAt: number | null;
}

/**
 * The loaders after `now`: every artboard being designed is working; one that stopped goes flat,
 * then fades, then is gone. Under reduced motion it doesn't fade: it is gone after lying flat.
 * The same map comes back when nothing changed.
 */
export function stepFrameLoaders(
  previous: FrameLoaders,
  designing: ReadonlySet<string>,
  now: number,
  options: { reducedMotion?: boolean } = {},
): FrameLoaderStep {
  const next = new Map<string, FrameLoader>();
  let changed = false;
  for (const artboard of designing) {
    const before = previous.get(artboard);
    if (before?.phase === "working") next.set(artboard, before);
    else {
      next.set(artboard, { phase: "working", since: now });
      changed = true;
    }
  }
  for (const [artboard, loader] of previous) {
    if (designing.has(artboard)) continue;
    if (loader.phase === "working") {
      next.set(artboard, { phase: "flat", since: now });
      changed = true;
    } else if (loader.phase === "flat" && now - loader.since >= FLAT_MS) {
      if (!options.reducedMotion) next.set(artboard, { phase: "fading", since: now });
      changed = true;
    } else if (loader.phase === "fading" && now - loader.since >= FADE_MS) {
      changed = true;
    } else next.set(artboard, loader);
  }
  const loaders = changed ? next : previous;
  let wakeAt: number | null = null;
  for (const loader of loaders.values()) {
    const due = loader.phase === "flat" ? loader.since + FLAT_MS : loader.phase === "fading" ? loader.since + FADE_MS : null;
    if (due !== null && (wakeAt === null || due < wakeAt)) wakeAt = due;
  }
  return { loaders, wakeAt };
}

/** Each artboard's loader phase, for the canvas. */
export function frameLoaderPhases(loaders: FrameLoaders): ReadonlyMap<string, FrameLoaderPhase> {
  return new Map([...loaders].map(([artboard, loader]) => [artboard, loader.phase]));
}
