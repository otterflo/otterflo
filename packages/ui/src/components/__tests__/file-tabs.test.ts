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

describe("a preview tab", () => {
  const label = (preview: boolean) =>
    renderToStaticMarkup(createElement(FileTab, { active: false, preview, label: "plan.md", onClose: () => undefined }))

  it("shows its name in italic, and only that changes", () => {
    const shown = (markup: string) => /<span data-slot="file-tab-label"[^>]*>(<span[^>]*>)/.exec(markup)?.[1] ?? ""
    expect(shown(label(true))).toContain("italic")
    expect(shown(label(false))).not.toContain("italic")
    expect(classesOf(label(true), "file-tab")).toEqual(classesOf(label(false), "file-tab"))
  })

  it("keeps the room of both styles, so the tab's box doesn't change when it sticks", () => {
    for (const preview of [true, false]) {
      const markup = label(preview)
      // The name twice in one grid cell: the shown style, and the other one hidden.
      expect(markup.match(/col-start-1 row-start-1/g)).toHaveLength(2)
      expect(markup).toMatch(/<span aria-hidden="true" class="invisible col-start-1 row-start-1[^"]*">plan\.md<\/span>/)
    }
  })
})
