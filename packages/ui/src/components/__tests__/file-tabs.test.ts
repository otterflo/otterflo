import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { FileTab, FileTabDot, FileTabs } from "../file-tabs"

/** The classes of the first element with `data-slot="<slot>"` in the markup. */
function classesOf(markup: string, slot: string): string[] {
  const match = new RegExp(`<[^>]*data-slot="${slot}"[^>]*>`).exec(markup)
  return /class="([^"]*)"/.exec(match?.[0] ?? "")?.[1]?.split(/\s+/) ?? []
}

/** Classes that change a box's size or place: size, padding, margin, border width, gap, weight, position. */
const BOX = /^(h|w|min-w|max-w|min-h|max-h|size|p[xytrbl]?|m[xytrbl]?|-m[xytrbl]?|gap|font|border(-[trblxy])?(-\d+)?|border-[trblxy]-0|absolute|relative|fixed|inset.*|left-.*|right-.*|top-.*)(-.*)?$/

type Props = Parameters<typeof FileTab>[0]
const row = (props: Partial<Props> = {}) => renderToStaticMarkup(createElement(FileTab, { label: "plan.md", onSelect: () => undefined, onClose: () => undefined, ...props }))

describe("the list of open files", () => {
  it("is a list of tabs from top to bottom, with a name", () => {
    const list = renderToStaticMarkup(createElement(FileTabs, null, createElement(FileTab, { active: true, label: "plan.md" })))
    expect(list).toMatch(/<div role="tablist" aria-orientation="vertical" aria-label="Open files"/)
  })

  it("takes Tab at the open one, and says which one it is", () => {
    expect(row({ active: true })).toMatch(/role="tab" aria-selected="true" tabindex="0"/)
    expect(row()).toMatch(/role="tab" aria-selected="false" tabindex="-1"/)
  })
})

describe("a row in it", () => {
  it("has the same box open or not: only colors change, so nothing moves when another one opens", () => {
    const box = (markup: string) => classesOf(markup, "file-tab").filter((name) => BOX.test(name)).sort()
    expect(box(row({ active: true }))).toEqual(box(row()))
    expect(box(row())).toContain("h-[30px]")
  })

  it("keeps room for its ×, which has a name and isn't a stop of its own for Tab", () => {
    const markup = row({ closeLabel: "Close plan.md" })
    expect(markup).toMatch(/<button type="button" aria-label="Close plan\.md"[^>]*tabindex="-1"/)
    expect(classesOf(markup, "file-tab-close").some((name) => /^(absolute|fixed|hidden)$/.test(name))).toBe(false)
    expect(row({ onClose: undefined })).not.toContain("file-tab-close")
  })

  it("names the folder that tells it from another one of the same name", () => {
    expect(row({ note: "Development" })).toMatch(/data-slot="file-tab-note"[^>]*>Development</)
    expect(row()).not.toContain("file-tab-note")
  })

  it("has a dot with a name for what isn't saved", () => {
    expect(row({ signal: createElement(FileTabDot) })).toContain('role="img" aria-label="Not saved"')
  })
})

describe("a file that was only looked at", () => {
  it("has its name in italic, and only that is different", () => {
    const shown = (markup: string) => /<span data-slot="file-tab-label"[^>]*>(<span[^>]*>)/.exec(markup)?.[1] ?? ""
    expect(shown(row({ preview: true }))).toContain("italic")
    expect(shown(row())).not.toContain("italic")
    expect(classesOf(row({ preview: true }), "file-tab")).toEqual(classesOf(row(), "file-tab"))
  })

  it("keeps the room of both styles, so its row doesn't change when it stays open", () => {
    for (const preview of [true, false]) {
      const markup = row({ preview })
      // The name twice in one grid cell: the shown style, and the other one hidden.
      expect(markup.match(/col-start-1 row-start-1/g)).toHaveLength(2)
      expect(markup).toMatch(/<span aria-hidden="true" class="invisible col-start-1 row-start-1[^"]*">plan\.md<\/span>/)
    }
  })
})
