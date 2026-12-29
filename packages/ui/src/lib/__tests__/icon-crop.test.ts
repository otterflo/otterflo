import { describe, expect, it } from "vitest"
import { cropBox, cropFor, inkFor, slotOf } from "../icon-crop"

describe("how large an icon is drawn in its slot", () => {
  it("crops by the slot, and in between for a slot between two", () => {
    expect([8, 11, 14, 16, 28, 48].map(cropFor)).toEqual([22, 22, 22.4, 18.96, 24.22, 24.22])
    expect(cropFor(15)).toBe(20.68)
    expect(cropFor(22)).toBe(21.59)
  })

  it("shows the middle of a drawing, whichever grid it is on", () => {
    expect(cropBox(32, 18.96)).toBe("6.52 6.52 18.96 18.96")
    expect(cropBox(24, 18.96)).toBe("2.52 2.52 18.96 18.96")
    expect(cropBox(24, 24.22)).toBe("-0.11 -0.11 24.22 24.22")
  })

  it("says how wide a colorful icon looks, which grows with its slot", () => {
    expect([12, 14, 16, 28, 40].map((slot) => Math.round(inkFor(slot)))).toEqual([11, 13, 17, 24, 34])
    for (let slot = 8; slot < 64; slot++) expect(inkFor(slot + 1), `${slot + 1}px`).toBeGreaterThan(inkFor(slot))
  })

  it("reads the slot from a size class", () => {
    expect(slotOf("mt-px size-3.5 shrink-0")).toBe(14)
    expect(slotOf("size-4 size-[11px]")).toBe(11)
    expect(slotOf("sm:size-7 [&>svg]:size-7 size-full")).toBeUndefined()
    expect(slotOf(undefined)).toBeUndefined()
  })
})
