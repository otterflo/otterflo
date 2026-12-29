import { describe, expect, it, vi } from "vitest"
import { moveRowFocus } from "../row-focus"

/** A panel's rows by their tags: a row that is off is a `div`. */
function panelOf(...tags: string[]) {
  const rows = tags.map((tag) => ({ tag, focus: vi.fn(), scrollIntoView: vi.fn(), contains: () => false, closest: () => null as object | null }))
  const panel = {
    // Reads the tags the selector asks for, as the browser would.
    querySelectorAll: (selector: string) => rows.filter(({ tag }) => /^:is\(([^)]*)\)/.exec(selector)![1]!.split(", ").includes(tag)),
    contains: (target: object) => rows.includes(target as (typeof rows)[number]),
    ownerDocument: { activeElement: null as object | null },
  }
  const press = (key: string, target: object, prevented = false) => {
    const preventDefault = vi.fn()
    panel.ownerDocument.activeElement = target
    const event = { key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, defaultPrevented: prevented, preventDefault, currentTarget: panel, target }
    moveRowFocus(event as unknown as Parameters<typeof moveRowFocus>[0])
    const focused = rows.findIndex((row) => row.focus.mock.calls.length > 0)
    for (const row of rows) row.focus.mockClear()
    return { focused, handled: preventDefault.mock.calls.length > 0 }
  }
  return { rows, press }
}

describe("the arrow keys in a side panel", () => {
  it("move from row to row, over one that is off, and the panel doesn't scroll", () => {
    const { rows, press } = panelOf("a", "div", "button", "a")
    expect(press("ArrowDown", rows[0]!)).toEqual({ focused: 2, handled: true })
    expect(press("ArrowUp", rows[2]!)).toEqual({ focused: 0, handled: true })
    expect(press("End", rows[0]!)).toEqual({ focused: 3, handled: true })
    expect(press("Enter", rows[0]!)).toEqual({ focused: -1, handled: false })
  })

  it("stay in the field a row is renamed in", () => {
    const { rows, press } = panelOf("a", "a")
    const field = Object.assign(rows[0]!, { closest: () => ({}) })
    expect(press("ArrowDown", field)).toEqual({ focused: -1, handled: false })
  })

  it("stay in a menu that a row opened, and with whoever took them first", () => {
    const { rows, press } = panelOf("a", "a")
    const itemOfMenu = { closest: () => null }
    expect(press("ArrowDown", itemOfMenu)).toEqual({ focused: -1, handled: false })
    expect(press("ArrowDown", rows[0]!, true)).toEqual({ focused: -1, handled: false })
  })
})
