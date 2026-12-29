import { describe, expect, it } from "vitest"
import { COLOR_ICON_NAMES, COLOR_ICONS } from "../color-icons"

const HEX = /^#[0-9A-F]{6}$/

describe("the colorful icons' drawings", () => {
  it("has every drawing once, by a plain lowercase name", () => {
    expect(COLOR_ICON_NAMES).toHaveLength(72)
    expect(COLOR_ICON_NAMES).toEqual([...COLOR_ICON_NAMES].sort())
    for (const name of COLOR_ICON_NAMES) expect(name).toMatch(/^[a-z]+$/)
  })

  it.each(COLOR_ICON_NAMES)("%s: two to four colors, each in light and dark, all of them used", (name) => {
    const { colors, shapes } = COLOR_ICONS[name]
    expect(colors.length).toBeGreaterThanOrEqual(2)
    expect(colors.length).toBeLessThanOrEqual(4)
    for (const pair of colors) {
      expect(pair).toHaveLength(2)
      for (const color of pair) expect(color).toMatch(HEX)
      // One that didn't change would be a dark drawing left behind.
      expect(pair[0]).not.toBe(pair[1])
    }
    const used = new Set(shapes.flatMap(([, { fill, stroke }]) => [fill, stroke]).filter((place) => place !== undefined))
    expect([...used].sort()).toEqual(colors.map((_, place) => place))
  })

  it.each(COLOR_ICON_NAMES)("%s: every shape is painted, and every line has a width", (name) => {
    for (const [tag, attributes] of COLOR_ICONS[name].shapes) {
      expect(attributes.fill ?? attributes.stroke, tag).toBeDefined()
      if (attributes.stroke !== undefined) expect(attributes.strokeWidth, tag).toBeGreaterThanOrEqual(1)
      // An id or a reference would clash when the same icon is on the page twice.
      expect(JSON.stringify(attributes)).not.toMatch(/url\(|"id"|href/)
    }
  })

  it("shows a drawing's strongest shape on a page and on a selected row, but for the yellow ones in light", () => {
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    const contrast = (a: string, b: string) => {
      const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x)
      return (lighter! + 0.05) / (darker! + 0.05)
    }
    const faintOn = (mode: 0 | 1, ground: string) => COLOR_ICON_NAMES.filter((name) => Math.max(...COLOR_ICONS[name].colors.map((pair) => contrast(pair[mode], ground))) < 3)
    // A darker yellow wouldn't be yellow, and the name always stands beside the icon.
    expect(faintOn(0, "#FFFFFF")).toEqual(["favorite", "sun"])
    expect(faintOn(0, "#E4E5EA")).toEqual(["favorite", "slides", "sun"])
    for (const ground of ["#282828", "#3B3B3B"]) expect(faintOn(1, ground)).toEqual([])
  })

  it("gives no two icons the same drawing in the same colors", () => {
    const drawings = COLOR_ICON_NAMES.map((name) => JSON.stringify(COLOR_ICONS[name]))
    expect(new Set(drawings).size).toBe(drawings.length)
  })
})
