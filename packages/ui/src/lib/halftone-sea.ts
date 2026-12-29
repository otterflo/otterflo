/*
 * The halftone sea's geometry and its one animation loop (components/halftone-sea.tsx): a grid of
 * dots under a moving surface, the mark that an agent is working. Plain TypeScript: the dots are
 * worked out without a canvas, and the loop takes what to draw, so both are tested on their own.
 *
 * Rules: dots mean an agent is working, here, now, never a texture;
 * small and contained; the main color while working, gray and flat when done; a run that waits for the
 * person keeps its sea and its words turn amber; the tide rises only with real progress; under
 * reduced motion, one still frame.
 */

export type SeaSize = "dots" | "dots-lg" | "glyph" | "row" | "header" | "frame"

/**
 * CSS pixels, and the dot spacing (pitch) for each size: `dots` and `dots-lg` are `WorkingDots`, at
 * the end of a row and beside a title, `glyph` fills a 16px icon slot (a list row's mark, a step's
 * state), `row` a line of 12px text, `header` a header or banner, `frame` a design's artboard label on
 * the canvas. Three rows of dots are too few for a sea that is 40% air, so the smallest two fill nearly
 * to the top (`air`).
 */
export const SEA_SIZES: Record<SeaSize, { width: number; height: number; pitch: number; air?: number }> = {
  dots: { width: 14, height: 12, pitch: 3.5, air: 0.1 },
  "dots-lg": { width: 20, height: 17, pitch: 5, air: 0.1 },
  glyph: { width: 16, height: 12, pitch: 2.2 },
  row: { width: 22, height: 12, pitch: 2.2 },
  header: { width: 34, height: 18, pitch: 2.8 },
  frame: { width: 64, height: 28, pitch: 3.4 },
}

/** Device pixels per CSS pixel, at most 2: sharper than that costs dots nobody sees. */
export function seaPixelRatio(ratio: number | undefined): number {
  return Math.min(2, ratio && ratio > 0 ? ratio : 1)
}

export interface SeaDot {
  x: number
  y: number
  r: number
}

export interface SeaOptions {
  /** 0 to 1: the water stands higher as the work gets done. Without it the level holds and the surface moves. */
  progress?: number | null
  /** Done: a flat, still surface. */
  flat?: boolean
  /** The share of the height above the water while no progress is known: 0.4. */
  air?: number
}

/**
 * The dots of one frame, in the canvas's own pixels: `width` × `height`, dots `pitch` apart, at
 * `time` seconds. A cell's dot shows below the surface and grows with depth; flat water has one
 * level and one size of dot.
 */
export function seaDots(width: number, height: number, pitch: number, time: number, options: SeaOptions = {}): SeaDot[] {
  if (!(width > 0) || !(height > 0) || !(pitch > 0)) return []
  const flat = options.flat === true
  const cols = Math.max(3, Math.round(width / pitch))
  const rows = Math.max(2, Math.round(height / pitch))
  const cw = width / cols
  const ch = height / rows
  const rMax = Math.min(cw, ch) * 0.48
  const wavelength = Math.max(width * 0.7, pitch * 7)
  const progress = typeof options.progress === "number" && Number.isFinite(options.progress) ? Math.min(1, Math.max(0, options.progress)) : null
  const base = progress !== null ? height * (1 - (0.15 + 0.85 * progress)) : height * (options.air ?? 0.4)
  const dots: SeaDot[] = []
  for (let i = 0; i < cols; i++) {
    const x = (i + 0.5) * cw
    const surface = flat ? height * 0.55 : base + height * 0.17 * Math.sin((2 * Math.PI * x) / wavelength - time * 3.4)
    for (let j = 0; j < rows; j++) {
      const y = (j + 0.5) * ch
      if (y < surface) continue
      const k = flat ? 0.55 : 0.35 + 0.65 * Math.min(1, (y - surface) / (height * 0.6))
      dots.push({ x, y, r: rMax * k })
    }
  }
  return dots
}

/** Whether the person asked for less motion: then every sea is one still frame. */
export function prefersReducedMotion(): boolean {
  try {
    return typeof globalThis.matchMedia === "function" && globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches
  } catch {
    return false
  }
}

// One loop for every sea on the page -----------------------------------------------------------

export interface SeaInstance {
  /** Draws a frame at `now` (milliseconds, the animation clock). */
  draw: (now: number) => void
  /** On screen, as its IntersectionObserver last said. Off-screen seas aren't drawn. */
  visible: boolean
}

const instances = new Set<SeaInstance>()
let frame: number | null = null
let listening = false

const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden"

function tick(now: number): void {
  frame = null
  if (hidden()) return
  for (const instance of instances) if (instance.visible) instance.draw(now)
  wakeSeaLoop()
}

/** Asks for the next frame when a visible sea waits for one, the page is showing and none is asked for yet. */
export function wakeSeaLoop(): void {
  if (frame !== null || hidden() || typeof requestAnimationFrame !== "function") return
  for (const instance of instances) {
    if (!instance.visible) continue
    frame = requestAnimationFrame(tick)
    return
  }
}

function listen(): void {
  if (listening || typeof document === "undefined") return
  listening = true
  // Back in front: the loop starts again. While hidden, `tick` asks for no next frame.
  document.addEventListener("visibilitychange", wakeSeaLoop)
}

/**
 * Shows a sea: draws its first frame now, and, while it is working and motion is welcome, joins
 * the one loop. A done sea, or any sea under reduced motion, stays that one frame. Answers how to
 * take it away.
 */
export function attachSea(instance: SeaInstance, options: { animate: boolean; now?: () => number }): () => void {
  const now = options.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()))
  instance.draw(now())
  if (!options.animate) return () => {}
  listen()
  instances.add(instance)
  wakeSeaLoop()
  return () => {
    instances.delete(instance)
    if (instances.size === 0 && frame !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(frame)
      frame = null
    }
  }
}

/** How many seas the loop moves now, and whether it waits for a frame (for tests). */
export function seaLoopState(): { seas: number; running: boolean } {
  return { seas: instances.size, running: frame !== null }
}
