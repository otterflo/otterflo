import { createElement, type MouseEvent, type ReactElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Pointable } from "../pointed"

/** An element as far as a click needs it: what it is inside, and whether it is a control. */
class Element {
  constructor(
    readonly parent: Element | null,
    readonly control = false
  ) {}
  closest(): Element | null {
    return this.control ? this : (this.parent?.closest() ?? null)
  }
  contains(other: Element | null): boolean {
    return other !== null && (other === this || this.contains(other.parent))
  }
}

const card = new Element(null)
const words = new Element(card)
const link = new Element(card, true)
const wordsInLink = new Element(link)

let selection: { isCollapsed: boolean; anchorNode: Element | null }

beforeEach(() => {
  selection = { isCollapsed: true, anchorNode: null }
  vi.stubGlobal("Element", Element)
  vi.stubGlobal("window", { getSelection: () => selection })
})
afterEach(() => vi.unstubAllGlobals())

/** How often a click on `target` points at the card. */
function clickOn(target: Element, onClick?: (event: MouseEvent<HTMLDivElement>) => void): number {
  const onPoint = vi.fn()
  const { props } = Pointable({ label: "The second rule", onPoint, onClick, children: "Reply within a day" }) as ReactElement<{ onClick: (event: object) => void }>
  const event = { target, currentTarget: card, defaultPrevented: false, preventDefault: () => (event.defaultPrevented = true) }
  props.onClick(event)
  return onPoint.mock.calls.length
}

describe("a thing you can point at", () => {
  const draw = (pointed: boolean) =>
    renderToStaticMarkup(createElement(Pointable, { pointed, label: "The second rule", onPoint: () => {}, className: "rounded-lg" }, "Reply within a day"))

  it("has a button of its own for the keyboard and screen readers, which says whether it is pointed at", () => {
    expect(draw(false)).toMatch(/<button type="button" [^>]*aria-pressed="false" aria-label="The second rule"/)
    expect(draw(true)).toContain('aria-pressed="true"')
  })

  it("gets a ring that takes no room", () => {
    const classes = (html: string) => /class="([^"]*)"/.exec(html)![1]!.split(" ")
    const changed = [...classes(draw(true)), ...classes(draw(false))].filter((name) => classes(draw(true)).includes(name) !== classes(draw(false)).includes(name))
    expect(changed.length).toBeGreaterThan(0)
    for (const name of changed) expect(name).toMatch(/(^|:)-?(outline|bg-)/)
  })

  it("is pointed at by a click anywhere on it", () => {
    expect(clickOn(card)).toBe(1)
    expect(clickOn(words)).toBe(1)
  })

  it("leaves its own links and buttons their click", () => {
    expect(clickOn(link)).toBe(0)
    expect(clickOn(wordsInLink)).toBe(0)
  })

  it("isn't pointed at by a pick in a menu that one of its buttons opened, which lies elsewhere on the page", () => {
    const menu = new Element(null)
    expect(clickOn(menu)).toBe(0)
    expect(clickOn(new Element(menu, true))).toBe(0)
  })

  it("isn't pointed at by selecting some of its text", () => {
    selection = { isCollapsed: false, anchorNode: words }
    expect(clickOn(words)).toBe(0)
    // What is selected elsewhere on the page doesn't matter here.
    selection = { isCollapsed: false, anchorNode: new Element(null) }
    expect(clickOn(words)).toBe(1)
  })

  it("isn't pointed at when the page took the click for something else", () => {
    expect(clickOn(words, (event) => event.preventDefault())).toBe(0)
  })
})
