import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { ColorIcon } from "../color-icon"
import { PageBody, ThingHead } from "../page-body"
import { Tag } from "../tag"

describe("what stands under a page's top row", () => {
  const draw = (props: Parameters<typeof PageBody>[0] = {}) => renderToStaticMarkup(h(PageBody, props, "Words"))
  const classes = (html: string, at: 0 | 1) => [...html.matchAll(/class="([^"]*)"/g)][at]![1]!

  it("scrolls by itself, and is what everything on the page measures", () => {
    expect(draw()).toMatch(/^<div data-slot="page-body"/)
    expect(classes(draw(), 0).split(" ")).toEqual(expect.arrayContaining(["@container/page", "overflow-y-auto", "overflow-x-hidden", "min-h-0", "flex-1"]))
    expect(draw().match(/overflow-y-auto/g)).toHaveLength(1)
  })

  it("holds one thing in a column of 760, and lets a list have the width", () => {
    expect(classes(draw(), 1)).toContain("max-w-[856px]")
    expect(classes(draw({ width: "list" }), 1)).not.toContain("max-w-")
  })

  it("is 48 from the sides, and 24 where the page is narrow, whatever the window", () => {
    expect(classes(draw(), 1)).toContain("px-12")
    expect(classes(draw(), 1)).toContain("@max-[620px]/page:px-6")
    expect(draw()).not.toMatch(/(^|[ "])(sm|md|lg|xl):/)
  })
})

describe("the top of a page about one thing", () => {
  const draw = (props: Partial<Parameters<typeof ThingHead>[0]> = {}, ...facts: string[]) =>
    renderToStaticMarkup(h(ThingHead, { picture: h(ColorIcon, { name: "database" }), name: "Larkspur demo", ...props }, ...facts.map((fact) => h("span", { key: fact }, fact))))

  it("is the page's title, with its picture at 56", () => {
    expect(draw({ id: "name" })).toMatch(/<h1 id="name"[^>]*>Larkspur demo<\/h1>/)
    expect(draw()).toMatch(/data-slot="icon-slot"[^>]*style="width:56px;height:56px"/)
  })

  it("says its facts under the name, with a dot between them, and has no empty line without", () => {
    expect(draw({}, "Postgres", "Read-only")).toMatch(/data-slot="detail-line".*Postgres.*·.*Read-only/s)
    expect(draw()).not.toContain("detail-line")
  })

  it("has how it stands beside the name, and the one thing to pick at the right", () => {
    const html = draw({ tags: h(Tag, { tone: "red" }, "Can't connect"), action: h("button", { type: "button" }, "Used by Finance") })
    expect(html.indexOf("Can&#x27;t connect")).toBeGreaterThan(html.indexOf("Larkspur demo"))
    expect(html.indexOf("Used by Finance")).toBeGreaterThan(html.indexOf("Can&#x27;t connect"))
    expect(html).toContain("flex-wrap")
  })
})
