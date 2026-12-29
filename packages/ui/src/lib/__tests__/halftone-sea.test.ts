import { afterEach, describe, expect, it, vi } from "vitest"
import { attachSea, prefersReducedMotion, SEA_SIZES, seaDots, seaLoopState, seaPixelRatio } from "../halftone-sea"

// The header size at a pixel ratio of 2: 68 × 36, dots 5.6 apart.
const W = 68
const H = 36
const P = 5.6

/** The highest dot in each column: where the water's surface is. */
function surface(dots: ReturnType<typeof seaDots>): number[] {
  const columns = new Map<number, number>()
  for (const dot of dots) columns.set(dot.x, Math.min(columns.get(dot.x) ?? Infinity, dot.y))
  return [...columns.entries()].sort((a, b) => a[0] - b[0]).map(([, y]) => y)
}
const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

describe("seaDots", () => {
  it("lays dots on a grid at the pitch, only under the surface, larger with depth", () => {
    const dots = seaDots(W, H, P, 0)
    expect(dots.length).toBeGreaterThan(0)
    const xs = new Set(dots.map((dot) => dot.x))
    expect(xs.size).toBe(Math.round(W / P))
    for (const dot of dots) {
      expect(dot.x).toBeGreaterThan(0)
      expect(dot.x).toBeLessThan(W)
      expect(dot.y).toBeLessThan(H)
    }
    const deepest = Math.max(...dots.map((dot) => dot.y))
    const shallow = dots.filter((dot) => dot.y < deepest)
    expect(Math.max(...dots.filter((dot) => dot.y === deepest).map((dot) => dot.r))).toBeGreaterThanOrEqual(Math.max(...shallow.map((dot) => dot.r)))
  })

  it("raises the water with progress", () => {
    const low = seaDots(W, H, P, 1.2, { progress: 0 })
    const half = seaDots(W, H, P, 1.2, { progress: 0.5 })
    const high = seaDots(W, H, P, 1.2, { progress: 1 })
    expect(half.length).toBeGreaterThan(low.length)
    expect(high.length).toBeGreaterThan(half.length)
    expect(average(surface(high))).toBeLessThan(average(surface(half)))
    expect(average(surface(half))).toBeLessThan(average(surface(low)))
    // Out of range is held to 0 to 1.
    expect(seaDots(W, H, P, 1.2, { progress: 4 })).toEqual(high)
  })

  it("moves the surface with time while working", () => {
    expect(seaDots(W, H, P, 0)).not.toEqual(seaDots(W, H, P, 0.4))
  })

  it("is flat when done: one level, one size of dot, the same at any time", () => {
    const flat = seaDots(W, H, P, 0, { flat: true })
    expect(new Set(surface(flat)).size).toBe(1)
    expect(new Set(flat.map((dot) => dot.r)).size).toBe(1)
    expect(seaDots(W, H, P, 9.7, { flat: true })).toEqual(flat)
    // Progress doesn't move flat water.
    expect(seaDots(W, H, P, 0, { flat: true, progress: 1 })).toEqual(flat)
  })

  it("fills the smallest seas nearly to the top: four columns of three dots, whose top row comes and goes", () => {
    const { width, height, pitch, air } = SEA_SIZES.dots
    const counts = [0, 0.4, 0.8, 1.2, 1.6].map((time) => seaDots(width * 2, height * 2, pitch * 2, time, { air }).length)
    expect(Math.max(...counts)).toBeGreaterThan(9)
    expect(Math.max(...counts)).toBeLessThanOrEqual(12)
    // The lower two rows never dry out.
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(8)
    // Real progress sets the water by itself.
    expect(seaDots(W, H, P, 1.2, { progress: 0.5, air: 0.1 })).toEqual(seaDots(W, H, P, 1.2, { progress: 0.5 }))
  })

  it("draws nothing in an element with no size", () => {
    expect(seaDots(0, H, P, 0)).toEqual([])
    expect(seaDots(W, H, 0, 0)).toEqual([])
  })

  it("keeps each size's pitch, and the pixel ratio at most 2", () => {
    expect(SEA_SIZES).toEqual({
      dots: { width: 14, height: 12, pitch: 3.5, air: 0.1 },
      "dots-lg": { width: 20, height: 17, pitch: 5, air: 0.1 },
      glyph: { width: 16, height: 12, pitch: 2.2 },
      row: { width: 22, height: 12, pitch: 2.2 },
      header: { width: 34, height: 18, pitch: 2.8 },
      frame: { width: 64, height: 28, pitch: 3.4 },
    })
    expect(seaPixelRatio(3)).toBe(2)
    expect(seaPixelRatio(1.5)).toBe(1.5)
    expect(seaPixelRatio(undefined)).toBe(1)
  })
})

describe("the seas' one loop", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function frames() {
    const asked: Array<(now: number) => void> = []
    vi.stubGlobal("requestAnimationFrame", vi.fn((callback: (now: number) => void) => asked.push(callback)))
    vi.stubGlobal("cancelAnimationFrame", vi.fn())
    return asked
  }

  it("doesn't start under reduced motion: one still frame", () => {
    const asked = frames()
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" }))
    expect(prefersReducedMotion()).toBe(true)
    const draw = vi.fn()
    const detach = attachSea({ draw, visible: true }, { animate: !prefersReducedMotion(), now: () => 0 })
    expect(draw).toHaveBeenCalledTimes(1)
    expect(asked).toHaveLength(0)
    expect(seaLoopState()).toEqual({ seas: 0, running: false })
    detach()
  })

  it("draws a done sea once and never again", () => {
    const asked = frames()
    const draw = vi.fn()
    attachSea({ draw, visible: true }, { animate: false, now: () => 0 })
    expect(draw).toHaveBeenCalledTimes(1)
    expect(asked).toHaveLength(0)
  })

  it("moves every working sea on one shared frame, skips those off screen, and stops when the last goes", () => {
    const asked = frames()
    const one = { draw: vi.fn(), visible: true }
    const two = { draw: vi.fn(), visible: true }
    const away = { draw: vi.fn(), visible: false }
    const detachOne = attachSea(one, { animate: true, now: () => 0 })
    const detachTwo = attachSea(two, { animate: true, now: () => 0 })
    const detachAway = attachSea(away, { animate: true, now: () => 0 })
    // One frame asked for, however many seas.
    expect(asked).toHaveLength(1)
    expect(seaLoopState()).toEqual({ seas: 3, running: true })
    asked.shift()!(16)
    expect(one.draw).toHaveBeenLastCalledWith(16)
    expect(two.draw).toHaveBeenLastCalledWith(16)
    // Off screen: only its first frame.
    expect(away.draw).toHaveBeenCalledTimes(1)
    expect(asked).toHaveLength(1)
    detachOne()
    detachTwo()
    detachAway()
    expect(seaLoopState()).toEqual({ seas: 0, running: false })
  })
})
