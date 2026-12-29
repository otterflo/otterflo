import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { File01Icon } from "@otterflo/ui/lib/icons"
import { Tag } from "../tag"
import { ThingCard } from "../thing-card"

const draw = (props: Partial<Parameters<typeof ThingCard>[0]> = {}) =>
  renderToStaticMarkup(createElement(ThingCard, { icon: File01Icon, title: "Exports email", note: "Customer Success", ...props }))
const classes = (html: string) => /class="([^"]*)"/.exec(html)![1]!.split(" ")

describe("a thing named in a chat", () => {
  it("just says what it is, unless it leads somewhere or does something", () => {
    expect(draw()).toMatch(/^<div /)
    expect(draw()).not.toContain("hover:")
    expect(draw({ render: createElement("a", { href: "/files/exports-email" }) })).toMatch(/^<a href="\/files\/exports-email"/)
    expect(draw({ onClick: () => {} })).toMatch(/^<button type="button"/)
  })

  it("shows its name, where it is and its tags in one line", () => {
    const html = draw({ tags: createElement(Tag, { tone: "amber" }, "Waiting for you") })
    const order = ["<svg", "Exports email", "Customer Success", "Waiting for you"].map((words) => html.indexOf(words))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(order[0]).toBeGreaterThan(0)
  })

  it("puts the note under the name beside a picture, with the icon", () => {
    const html = draw({ picture: createElement("img", { src: "/previews/post.png", alt: "" }) })
    const order = ["thing-card-picture", "Exports email", "<svg", "Customer Success"].map((words) => html.indexOf(words))
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })

  it("gets a ring when it is pointed at, which takes no room", () => {
    const plain = classes(draw())
    const pointed = classes(draw({ pointed: true }))
    expect(pointed.filter((name) => !plain.includes(name)).sort()).toEqual(["-outline-offset-[1.5px]", "outline-[1.5px]", "outline-primary", "outline-solid"])
    expect(plain.filter((name) => !pointed.includes(name))).toEqual(["outline-none"])
  })

  it("has its menu beside its own link and not in it, after everything the link says", () => {
    const menu = createElement("button", { type: "button", "aria-label": "More for Exports email" })
    const html = draw({ render: createElement("a", { href: "/files/exports-email" }), tags: createElement(Tag, { tone: "blue" }, "1 change"), menu })
    expect(html).toMatch(/^<div data-slot="thing-card-frame"/)
    expect(html).toMatch(/<a href="\/files\/exports-email".*1 change.*<\/a><span data-slot="thing-card-menu"/)
    expect(html.indexOf("More for Exports email")).toBeGreaterThan(html.indexOf("</a>"))
  })

  it("gives its width to what holds it and its menu, so the two stay together", () => {
    const menu = createElement("button", { type: "button", "aria-label": "More" })
    expect(classes(draw({ className: "max-w-80" }))).toContain("max-w-80")
    const html = draw({ className: "max-w-80", menu })
    expect(classes(html)).toContain("max-w-80")
    expect(html.match(/max-w-80/g)).toHaveLength(1)
  })

  it("keeps the tags on a touch screen, where the menu stands beside them", () => {
    const html = draw({ tags: createElement(Tag, { tone: "blue" }, "1 change"), menu: createElement("button", { type: "button", "aria-label": "More" }) })
    expect(html).toMatch(/<span class="[^"]*pointer-coarse:opacity-100![^"]*"><span data-slot="tag"/)
  })

  it("still has something to press without a name", () => {
    expect(draw({ title: " ", note: undefined, onClick: () => {} })).toContain(">Untitled<")
  })
})
