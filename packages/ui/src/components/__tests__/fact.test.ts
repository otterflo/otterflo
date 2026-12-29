import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { DropdownMenu, DropdownMenuTrigger } from "../dropdown-menu"
import { Fact, factLook } from "../fact"

const fact = (props: Partial<Parameters<typeof Fact>[0]> = {}) => renderToStaticMarkup(createElement(Fact, { children: "Tue, Dec 29", ...props }))
const classes = (html: string) => /class="([^"]*)"/.exec(html)![1]!.split(" ")

describe("a fact under a title", () => {
  it("is a button, and shows what it opens is open", () => {
    const html = fact({ onClick: () => {} })
    expect(html).toMatch(/^<button type="button" data-slot="fact"/)
    expect(classes(html)).toContain("aria-expanded:bg-accent")
  })

  it("takes what a menu gives its trigger", () => {
    const html = renderToStaticMarkup(createElement(DropdownMenu, null, createElement(DropdownMenuTrigger, { render: createElement(Fact, null, "Alex Morgan") })))
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('aria-expanded="false"')
  })

  it("is only its words for someone who may look and not change", () => {
    const html = fact({ still: true, chip: "blue", "aria-label": "Status: In progress", children: "In progress", onClick: () => {} })
    expect(html).toMatch(/^<span data-slot="fact" role="group" aria-label="Status: In progress"/)
    expect(html).not.toContain("<button")
    // No chevron either: nothing opens.
    expect(html).not.toContain("<svg")
    expect(classes(html).filter((name) => name.startsWith("hover:"))).toEqual([])
  })

  it("has a ground and the mark of a menu as a chip, in the state's own color", () => {
    const html = fact({ chip: "green", children: "Done" })
    expect(classes(html)).toEqual(expect.arrayContaining(["bg-tag-green", "text-tag-green-foreground", "font-medium"]))
    expect(html).toContain("<svg")
  })

  it("lines up with what is over and under it, whatever its ground reaches to when something points at it", () => {
    const names = classes(fact())
    expect(names).toEqual(expect.arrayContaining(["-mx-1.5", "px-1.5"]))
    expect(classes(fact({ still: true }))).not.toContain("-mx-1.5")
  })

  it("gives a link the same look", () => {
    expect(factLook().split(" ").sort()).toEqual(classes(fact()).sort())
  })
})
