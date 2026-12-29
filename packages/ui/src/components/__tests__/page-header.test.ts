import { cloneElement, createElement, type ReactElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { File01Icon, Folder01Icon } from "@otterflo/ui/lib/icons"
import { Crumbs, HeaderButton, HeaderTime, PageHeader } from "../page-header"

const crumbs = (items: Parameters<typeof Crumbs>[0]["items"]) => renderToStaticMarkup(createElement(Crumbs, { items }))
const link = (href: string) => createElement("a", { href })
/** The opening tag that has these words in it. */
const tagWith = (html: string, words: string) => [...html.matchAll(/<[^/][^>]*>/g)].map(([tag]) => tag).find((tag) => tag.includes(words)) ?? ""

describe("where you are", () => {
  const html = crumbs([
    { icon: Folder01Icon, label: "Development", render: link("/teams/development") },
    { label: "Plans", onClick: () => {} },
    { icon: File01Icon, label: "roadmap.md" },
  ])

  it("leads back to the places around the page, and names the page itself", () => {
    expect(html).toContain('<nav aria-label="Breadcrumb"')
    expect(html).toMatch(/<a href="\/teams\/development"[^>]*>.*Development.*<\/a>/)
    expect(html).toMatch(/<button type="button"[^>]*>.*Plans.*<\/button>/)
    expect(html.match(/aria-current="page"/g)).toHaveLength(1)
    expect(html.slice(html.indexOf('aria-current="page"'))).toContain("roadmap.md")
  })

  it("marks the places before the last one as what a header may fold, and never the page itself", () => {
    const places = html.split("<li ").slice(1).map((place) => place.slice(0, place.indexOf(">")))
    // The first is "…", which stands for the ones that are folded.
    expect(places.map((place) => place.includes("data-place"))).toEqual([false, true, true, false])
    for (const place of places.slice(1)) expect(place).toContain("data-folded:hidden")
  })

  it("has “…” only where something can be folded, and names it", () => {
    expect(tagWith(html, 'aria-label="Where this is"')).toMatch(/^<button /)
    expect(html).toMatch(/<li class="hidden [^"]*group-data-\[tight~=more\]\/page-header:flex/)
    expect(crumbs([{ label: "Tasks" }])).not.toContain("<button")
  })
})

describe("a place that opens a list", () => {
  const html = crumbs([
    { icon: Folder01Icon, label: "Plugins", render: link("/plugins") },
    { label: "Acme Slack", menu: "Acme Support" },
  ])

  it("is a button that says it has a menu, and still names the page", () => {
    const button = tagWith(html, 'aria-current="page"')
    expect(button).toMatch(/^<button /)
    expect(button).toContain('type="button"')
    expect(button).toContain('aria-haspopup="menu"')
    expect(button).toContain('aria-expanded="false"')
    expect(html).not.toContain("Acme Support")
  })

  it("opens its list and leads nowhere, also when it is given a link", () => {
    const both = crumbs([{ label: "Settings", render: link("/settings"), menu: "People" }, { label: "Look" }])
    expect(both).not.toContain('href="/settings"')
    expect(both.match(/<button/g)).toHaveLength(2)
  })
})

describe("a place that opens a popup of its own", () => {
  const popup = (place: ReactElement) => createElement("i", null, cloneElement(place as ReactElement<{ id?: string }>, { id: "files" }))
  const html = crumbs([{ label: "Development" }, { label: "roadmap.md", onClick: () => {}, popup }])

  it("hands over its place, a button with a chevron, to put the popup around", () => {
    expect(html).toMatch(/<i><button type="button"[^>]*aria-current="page"[^>]*id="files"[^>]*>/)
    expect(html.slice(html.indexOf("<i>"))).toContain("roadmap.md")
    expect(html.slice(html.indexOf("<i>")).match(/<svg/g)).toHaveLength(1)
  })
})

describe("when a page last changed", () => {
  const draw = (props: Partial<Parameters<typeof HeaderTime>[0]> = {}) =>
    renderToStaticMarkup(createElement(HeaderTime, { time: "Sun 4:40 PM", label: "Changed by Riley Moore, Sunday at 4:40 PM", ...props }))

  it("shows the short time, which can go, and is heard whole", () => {
    expect(draw()).toMatch(/<span aria-hidden="true" class="group-data-\[tight~=time\]\/page-header:hidden">Sun 4:40 PM<\/span>/)
    expect(draw()).toContain('<span class="sr-only">Changed by Riley Moore, Sunday at 4:40 PM</span>')
  })

  it("leads to the history when it is given one", () => {
    expect(draw()).toMatch(/^<span /)
    expect(draw({ render: link("/history") })).toMatch(/^<a [^>]*href="\/history"/)
    expect(draw({ onClick: () => {} })).toMatch(/^<button [^>]*type="button"/)
  })

  it("is gray while the history is open, and shows the keyboard then too", () => {
    const open = tagWith(draw({ onClick: () => {}, "aria-pressed": true }), "aria-pressed")
    for (const look of ["aria-pressed:bg-selected", "aria-pressed:hover:bg-selected-hover", "aria-pressed:focus-visible:bg-selected-hover"]) expect(open).toContain(look)
    expect(draw()).not.toContain("aria-pressed:")
  })
})

describe("the buttons of a header", () => {
  it("are named, ··· too", () => {
    const html = renderToStaticMarkup(createElement(HeaderButton, { label: "More" }))
    expect(html).toMatch(/^<button /)
    expect(tagWith(html, "data-header-button")).toContain('aria-label="More"')
  })

  it("end with ×, named for what it closes, only where there is something to close", () => {
    const draw = (props: Parameters<typeof PageHeader>[0]) => renderToStaticMarkup(createElement(PageHeader, props, "Tasks"))
    expect(draw({ onClose: () => {}, closeLabel: "Close the page" })).toContain('aria-label="Close the page"')
    expect(draw({ onClose: () => {} })).toContain('aria-label="Close"')
    expect(draw({})).not.toContain("<button")
  })
})
