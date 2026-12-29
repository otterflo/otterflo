import { createElement, type ComponentProps, type PointerEvent, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { TreeRow } from "../tree"

const label = (children: ReactNode) => /<span data-slot="tree-label"[^>]*>(.*?)<\/span><\/div>$/s.exec(renderToStaticMarkup(createElement(TreeRow, null, children)))![1]!

describe("a name in a tree", () => {
  it("is cut where it ends, whatever it is written in", () => {
    for (const name of ["roadmap.md", "תקציב שנתי של כל המחלקות.md", "売上レポート.csv"]) {
      expect(label(name)).toMatch(new RegExp(`^<span data-cut="" dir="auto" class="truncate">${name.replace(".", "\\.")}</span>$`))
    }
  })

  it("leaves a row with more than a name as it is", () => {
    const own = createElement("b", null, "acme-app")
    expect(label(own)).toBe("<b>acme-app</b>")
  })

  it("shows whole in the tooltip while it is cut, unless the row has a tooltip of its own", () => {
    const pointedAt = (title?: string) => {
      let given: ComponentProps<"div"> = {}
      const render = (all: ComponentProps<"div">) => ((given = all), createElement("div"))
      renderToStaticMarkup(createElement(TreeRow, { title, render }, "customers-who-left.md"))
      const name = { textContent: "customers-who-left.md", scrollWidth: 190, clientWidth: 120, closest: () => null, querySelector: () => null }
      const row = { title: given.title, matches: () => false, querySelectorAll: () => [name] }
      given.onPointerEnter?.({ currentTarget: row } as unknown as PointerEvent<HTMLDivElement>)
      return row.title
    }
    expect(pointedAt()).toBe("customers-who-left.md")
    expect(pointedAt("customers-who-left.md · read-only")).toBe("customers-who-left.md · read-only")
  })
})

describe("a button at the end of a row", () => {
  /** What a row draws while `when` is true. */
  const drawn = (when: string, selected: boolean) => {
    const html = renderToStaticMarkup(createElement(TreeRow, { selected, actions: createElement("button") }, "roadmap.md"))
    const rules = /class="([^"]*)"/.exec(html)![1]!.split(" ")
    return rules.filter((rule) => rule.startsWith(`${when}:[`)).map((rule) => rule.slice(when.length))
  }

  // The box around a closed team folder answers that button too: a row that didn't would be a smaller box in it.
  it("gives the row the color it has with the keyboard on itself, also while the button's menu is open", () => {
    const onButton = "has-[[data-slot=tree-actions]_:is(:focus-visible,[data-popup-open])]"
    expect(drawn("focus-visible", false)).toEqual([":[--row:var(--row-on)]"])
    expect(drawn(onButton, false)).toEqual(drawn("focus-visible", false))
  })

  it("gives a selected row its stronger color, and plain words on it", () => {
    expect(drawn("focus-visible", true)).toHaveLength(2)
    expect(drawn("has-[[data-slot=tree-actions]_:focus-visible]", true)).toEqual(drawn("focus-visible", true))
  })
})
