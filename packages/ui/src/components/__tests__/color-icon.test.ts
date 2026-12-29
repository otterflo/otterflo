import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { COLOR_ICON_NAMES, COLOR_ICONS } from "../../lib/color-icons"
import { ColorIcon } from "../color-icon"

const draw = (props: ComponentProps<typeof ColorIcon>) => renderToStaticMarkup(createElement(ColorIcon, props))

describe("ColorIcon", () => {
  it("draws each shape once: light as the attribute, light and dark in the style over it", () => {
    expect(draw({ name: "audio" })).toBe(
      '<svg viewBox="6.52 6.52 18.96 18.96" fill="none" aria-hidden="true" data-slot="color-icon" data-name="audio" class="shrink-0 overflow-visible" style="width:16px;height:16px">' +
        '<path d="M7 14V18M25 14V18" stroke-width="2.9" stroke-linecap="round" stroke-linejoin="round" stroke="#EAB79D" style="stroke:light-dark(#EAB79D, #D77544)"></path>' +
        '<path d="M11.5 10V22M16 6.8V25.2M20.5 11.2V20.8" stroke-width="2.9" stroke-linecap="round" stroke-linejoin="round" stroke="#D1622A" style="stroke:light-dark(#D1622A, #E9B499)"></path>' +
        "</svg>"
    )
    // A shape can have both a fill and a line.
    expect(draw({ name: "boat" })).toContain('fill="#91C4CE" stroke="#91C4CE" style="fill:light-dark(#91C4CE, #2C8EA1);stroke:light-dark(#91C4CE, #2C8EA1)"')
  })

  it("draws every icon with its own shapes and colors, and nothing by reference", () => {
    for (const name of COLOR_ICON_NAMES) {
      const html = draw({ name })
      expect(html.match(/<(path|rect|circle|ellipse) /g), name).toHaveLength(COLOR_ICONS[name].shapes.length)
      for (const [light, dark] of COLOR_ICONS[name].colors) {
        expect(html, name).toContain(`="${light}"`)
        expect(html, name).toContain(`light-dark(${light}, ${dark})`)
      }
      // Ids are what makes two copies of an icon on one page clash.
      expect(html, name).not.toMatch(/ id=|url\(|<use|<defs|<style|currentColor/)
    }
  })

  it("is the same every time it is drawn", () => {
    const many = renderToStaticMarkup(createElement("div", null, ...Array.from({ length: 50 }, (_, key) => createElement(ColorIcon, { key, name: "folder" }))))
    expect(many).toBe(`<div>${draw({ name: "folder" }).repeat(50)}</div>`)
  })

  /** The part of the drawing in its slot, and how wide all 32 units come out, in pixels. */
  const viewBox = (props: { size?: number; crop?: number }) => /viewBox="([^"]+)"/.exec(draw({ name: "home", ...props }))![1]!
  const width = (size: number) => (size * 32) / Number(viewBox({ size }).split(" ")[2])

  it("fills its slot by the slot's size, around the middle", () => {
    expect(viewBox({})).toBe("6.52 6.52 18.96 18.96")
    expect(viewBox({ size: 14 })).toBe("4.8 4.8 22.4 22.4")
    expect(viewBox({ size: 28 })).toBe("3.89 3.89 24.22 24.22")
    expect(viewBox({ size: 11 })).toBe("5 5 22 22")
    // The widths in the designs.
    expect([11, 14, 16, 28].map((size) => Math.round(width(size)))).toEqual([16, 20, 27, 37])
    // Smaller and larger slots keep the crop of the nearest one.
    expect(viewBox({ size: 8 })).toBe(viewBox({ size: 11 }))
    expect(viewBox({ size: 48 })).toBe(viewBox({ size: 28 }))
  })

  it("never draws a smaller icon in a larger slot", () => {
    for (let size = 8; size < 64; size++) expect(width(size + 1), `${size + 1}px`).toBeGreaterThan(width(size))
  })

  it("fills its slot with as much of the drawing as `crop` says, when it is given", () => {
    expect(viewBox({ crop: 32 })).toBe("0 0 32 32")
    expect(viewBox({ size: 16, crop: 20.48 })).toBe("5.76 5.76 20.48 20.48")
  })

  it("is never clipped by its own box", () => {
    for (const className of [undefined, "size-3.5", "text-muted-foreground"]) expect(draw({ name: "home", className })).toMatch(/class="[^"]*\boverflow-visible\b/)
  })

  it("is decorative without a label, and named with one", () => {
    expect(draw({ name: "inbox" })).toContain('aria-hidden="true"')
    expect(draw({ name: "inbox" })).not.toMatch(/role=|aria-label/)
    const named = draw({ name: "inbox", label: "Inbox" })
    expect(named).toContain('role="img" aria-label="Inbox"')
    expect(named).not.toContain("aria-hidden")
  })

  it("takes a size, classes and anything else an svg takes", () => {
    const html = draw({ name: "inbox", size: 28, className: "mt-px", id: "here", style: { opacity: 0.5 } })
    expect(html).toContain('class="shrink-0 overflow-visible mt-px" style="width:28px;height:28px;opacity:0.5"')
    expect(html).toContain('id="here"')
  })

  it("is the size its classes say, drawn for that size", () => {
    /** Its size, and how many of the drawing's units fill it. */
    const sizeOf = (props: { size?: number; className?: string }) => {
      const [, units, width, height] = /viewBox="\S+ \S+ (\S+) \S+" .*style="width:([\d.]+)px;height:([\d.]+)px"/.exec(draw({ name: "home", ...props }))!
      expect(width).toBe(height)
      return [Number(width), Number(units)]
    }
    expect(sizeOf({ className: "size-4 opacity-60" })).toEqual([16, 18.96])
    expect(sizeOf({ className: "size-3.5 text-muted-foreground" })).toEqual([14, 22.4])
    expect(sizeOf({ className: "mt-px size-[11px]" })).toEqual([11, 22])
    expect(sizeOf({ className: "size-7", size: 16 })).toEqual([28, 24.22])
    expect(sizeOf({ className: "size-4 size-7" })).toEqual([28, 24.22])
    // Sizes for a wider window or for something inside aren't this icon's.
    expect(sizeOf({ className: "sm:size-7 [&>svg]:size-7 min-size-7" })).toEqual([16, 18.96])
  })
})
