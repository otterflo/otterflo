import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { FileTab, FileTabs } from "../file-tabs"

/** The classes of the first element with `data-slot="<slot>"` in the markup. */
function classesOf(markup: string, slot: string): string[] {
  const match = new RegExp(`<[^>]*data-slot="${slot}"[^>]*>`).exec(markup)
  return /class="([^"]*)"/.exec(match?.[0] ?? "")?.[1]?.split(/\s+/) ?? []
}

/** Classes that change a box's size or place: size, padding, margin, border width, gap, weight, position. */
const BOX = /^(h|w|min-w|max-w|min-h|max-h|size|p[xytrbl]?|m[xytrbl]?|-m[xytrbl]?|gap|font|border(-[trblxy])?(-\d+)?|border-[trblxy]-0|absolute|relative|fixed|inset.*|left-.*|right-.*|top-.*)$/

const tab = (active: boolean) =>
  renderToStaticMarkup(createElement(FileTab, { active, label: "plan.md", onSelect: () => undefined, onClose: () => undefined }))

describe("a file tab, open or not", () => {
  it("has the same box: only colors change, so opening a tab moves nothing", () => {
    const open = classesOf(tab(true), "file-tab").filter((name) => BOX.test(name)).sort()
    const closed = classesOf(tab(false), "file-tab").filter((name) => BOX.test(name)).sort()
    expect(open).toEqual(closed)
    expect(open).toContain("border")
  })

  it("keeps the close button's room on every tab, in the flow rather than over the name", () => {
    for (const active of [true, false]) {
      const close = classesOf(tab(active), "file-tab-close")
      expect(close).toContain("size-[18px]")
      expect(close.some((name) => /^(absolute|fixed)$/.test(name))).toBe(false)
    }
  })

  it("sits in a bar of one fixed height", () => {
    const bar = classesOf(renderToStaticMarkup(createElement(FileTabs, null, createElement(FileTab, { active: true, label: "plan.md" }))), "file-tabs")
    expect(bar).toContain("h-10")
    expect(bar).toContain("shrink-0")
  })
})
