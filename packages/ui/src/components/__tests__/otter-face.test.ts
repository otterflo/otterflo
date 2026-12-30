import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { OtterAppIcon } from "../otter-app-icon"
import { OtterFace, OtterLogo } from "../otter-face"
import { OtterLockup } from "../otter-lockup"

const draw = (part: typeof OtterLogo | typeof OtterFace, props: ComponentProps<typeof OtterLogo> = {}) => renderToStaticMarkup(createElement(part, props))
/** The colors in drawing order: in light, or in dark. */
const colors = (html: string, mode: "light" | "dark") =>
  [...html.matchAll(/<(?:path|circle) ([^>]*)>/g)].map(([, attributes]) => {
    const light = /(?:fill|stroke)="(#[0-9A-F]{6})"/.exec(attributes!)![1]
    const pair = /light-dark\((#[0-9A-F]{6}), (#[0-9A-F]{6})\)/.exec(attributes!)
    if (pair) expect(pair[1]).toBe(light)
    return mode === "light" ? light : (pair?.[2] ?? light)
  })

describe("the otter", () => {
  it("draws the logo in its two sets of colors: water, fur, face, nose, eye", () => {
    const html = draw(OtterLogo)
    expect(colors(html, "light")).toEqual(["#FFA574", "#16306F", "#FFC09C", "#16306F", "#16306F"])
    expect(colors(html, "dark")).toEqual(["#FFA574", "#F8E4D8", "#FFFFFF", "#0B1B45", "#0B1B45"])
    expect(html).toContain('style="width:30px;height:30px"')
  })

  it("gives the logo its smile from the size where it can be seen", () => {
    const shapes = (size: number) => draw(OtterLogo, { size }).match(/<path /g)!.length
    expect([14, 20, 30, 39, 40, 64].map(shapes)).toEqual([5, 5, 5, 5, 6, 6])
    const large = draw(OtterLogo, { size: 40 })
    expect(colors(large, "light")).toEqual(["#FFA574", "#16306F", "#FFC09C", "#16306F", "#16306F", "#16306F"])
    expect(colors(large, "dark")).toEqual(["#FFA574", "#F8E4D8", "#FFFFFF", "#0B1B45", "#0B1B45", "#0B1B45"])
  })

  it("draws the face in a circle of its own, with its mouth", () => {
    const html = draw(OtterFace)
    expect(colors(html, "light")).toEqual(["#FFEDE2", "#FFA574", "#16306F", "#FFC09C", "#16306F", "#16306F", "#16306F"])
    expect(colors(html, "dark")).toEqual(["#213A7E", "#FFA574", "#F8E4D8", "#FFFFFF", "#0B1B45", "#0B1B45", "#0B1B45"])
    expect(html).toContain('<circle fill="#FFEDE2" style="fill:light-dark(#FFEDE2, #213A7E)" cx="16" cy="16" r="16">')
    expect(html).toContain('style="width:28px;height:28px"')
    expect(html.match(/stroke="#16306F"/g)).toHaveLength(1)
  })

  it("stands on its light tile in the same colors in light and in dark", () => {
    const small = draw(OtterAppIcon, { size: 32 })
    expect(small).toContain('<rect fill="#FFEDE2" x="-12" y="-12" width="124.01" height="124.01" rx="29.14">')
    expect(small).not.toContain("light-dark")
    expect(colors(small, "light")).toEqual(["#FFA574", "#16306F", "#FFC09C", "#16306F", "#16306F"])
    const shapes = (size: number) => draw(OtterAppIcon, { size }).match(/<path /g)!.length
    expect([16, 44, 47, 48, 180].map(shapes)).toEqual([5, 5, 5, 6, 6])
  })

  it("is decorative without a label, named with one, and has no ids to clash", () => {
    for (const part of [OtterLogo, OtterFace, OtterAppIcon]) {
      expect(draw(part)).toContain('aria-hidden="true"')
      const named = draw(part, { label: "Otterflo", size: 20, className: "mt-px" })
      expect(named).toContain('role="img" aria-label="Otterflo"')
      expect(named).toContain('class="shrink-0 mt-px" style="width:20px;height:20px"')
      expect(named).not.toMatch(/aria-hidden| id=|url\(/)
    }
  })
})

describe("the lockup", () => {
  const html = renderToStaticMarkup(createElement(OtterLockup, { height: 36, className: "self-start" }))

  it("is the smiling otter beside the word, which is drawn and never typed", () => {
    expect(html).toContain('data-slot="otter-lockup" class="shrink-0 self-start"')
    expect(html).toContain('role="img" aria-label="Otterflo"')
    // The otter's six shapes and the letters, whose two t's are one.
    expect(html.match(/<path /g)).toHaveLength(13)
    expect(html).not.toMatch(/<text| id=|url\(/)
  })

  it("has the word in navy on light and in white on dark", () => {
    expect(html).toContain('<g fill="#16306F" style="fill:light-dark(#16306F, #FFFFFF)">')
  })

  it("is as wide as its height makes it", () => {
    expect(html).toContain('viewBox="-1471.21 -150.5 4929.61 1065"')
    expect(html).toContain('style="width:167px;height:36px"')
  })
})
