import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { MoreHorizontalIcon, Search01Icon } from "@otterflo/ui/lib/icons"
import { ChangedBar } from "../changed-bar"
import { ColorIcon } from "../color-icon"
import { DayLine } from "../day-line"
import { IconSlot } from "../icon-slot"
import { HeaderButton } from "../page-header"
import { RowButton } from "../panel-row"
import { SoftPanel } from "../soft-panel"

describe("the bar beside what changed last", () => {
  it("says who and when, aloud and in a tooltip", () => {
    const label = "Changed by Riley Moore, 9:04 AM"
    expect(renderToStaticMarkup(createElement(ChangedBar, { label }))).toContain(`role="img" aria-label="${label}" title="${label}"`)
  })
})

describe("the line between two days", () => {
  it("is heard as the day alone", () => {
    const html = renderToStaticMarkup(createElement(DayLine, null, "Friday"))
    expect(html.match(/<span aria-hidden="true"/g)).toHaveLength(2)
    expect(html.replace(/<[^>]*>/g, "")).toBe("Friday")
  })
})

describe("a soft panel", () => {
  it("has a heading only when it has a title", () => {
    expect(renderToStaticMarkup(createElement(SoftPanel, { title: "Schedule" }, "Mondays"))).toMatch(/<h3 [^>]*>Schedule<\/h3>Mondays/)
    expect(renderToStaticMarkup(createElement(SoftPanel, { title: "Schedule", as: "h2" }, "Mondays"))).toMatch(/<h2 [^>]*>Schedule<\/h2>Mondays/)
    expect(renderToStaticMarkup(createElement(SoftPanel, null, "Mondays"))).not.toMatch(/<h\d/)
  })
})

describe("the square an icon stands in", () => {
  const draw = (props: Parameters<typeof IconSlot>[0]) => renderToStaticMarkup(createElement(IconSlot, props))

  it("draws a line icon about a pixel thick at every size", () => {
    expect([16, 14, 12, 10].map((size) => /stroke-width="([\d.]+)"/.exec(draw({ icon: Search01Icon, size }))?.[1])).toEqual(["1.5", "1.75", "2", "2.5"])
  })

  it("draws the dots of ··· no heavier than other icons, whoever passes the icon", () => {
    const strokes = [draw({ icon: MoreHorizontalIcon }), renderToStaticMarkup(createElement(RowButton, { label: "More" })), renderToStaticMarkup(createElement(HeaderButton, { label: "More" }))]
    // A dot is a ring 2 units wide with a line around it: 3 of 24 in all.
    expect(strokes.map((html) => /stroke-width="([\d.]+)"/.exec(html)?.[1])).toEqual(["1", "1", "1"])
  })

  it("leaves a colorful icon as it draws itself, and never cuts it off", () => {
    const html = draw({ icon: createElement(ColorIcon, { name: "tasks" }) })
    expect(html).toContain('data-slot="color-icon" data-name="tasks"')
    expect(html).not.toContain("overflow-hidden")
    expect(html).toMatch(/style="width:16px;height:16px"/)
  })

  it("gives a colorful icon its size, unless the icon has one", () => {
    const icon = (size?: number) => renderToStaticMarkup(createElement(ColorIcon, { name: "designs", size }))
    expect(draw({ icon: createElement(ColorIcon, { name: "designs" }), size: 14 })).toContain(icon(14))
    expect(draw({ icon: createElement(ColorIcon, { name: "designs", size: 20 }), size: 28 })).toContain(icon(20))
    // Whatever else draws itself stays as it is.
    expect(draw({ icon: createElement("img", { src: "/logos/github.svg", alt: "" }), size: 14 })).toContain('<img src="/logos/github.svg" alt=""/>')
  })
})
