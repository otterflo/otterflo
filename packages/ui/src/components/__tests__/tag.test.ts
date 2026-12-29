import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { HourglassIcon } from "@otterflo/ui/lib/icons"
import { Tag, type TagTone } from "../tag"

const draw = (props: Partial<Parameters<typeof Tag>[0]> & { tone: TagTone }) => renderToStaticMarkup(createElement(Tag, props))

describe("a tag", () => {
  it("has a color of its own for each tone, words and ground", () => {
    for (const tone of ["green", "red", "blue", "amber"] as const) {
      const html = draw({ tone, children: "Sent" })
      expect(html).toContain(`bg-tag-${tone} text-tag-${tone}-foreground`)
      expect(html).toContain(">Sent</span>")
    }
    expect(draw({ tone: "gray", children: "In review" })).toContain("bg-chip text-chip-foreground")
  })

  it("is heard in words where a sign alone would be read out", () => {
    const html = draw({ tone: "green", label: "64 lines added", children: "+64" })
    expect(html).toMatch(/<span data-cut="" [^>]*aria-hidden="true"[^>]*>\+64<\/span><span class="sr-only">64 lines added<\/span>/)
    expect(draw({ tone: "green", children: "Merged" })).not.toContain("aria-hidden")
  })

  it("keeps only its icon in a very narrow side panel, with the words for screen readers", () => {
    const html = draw({ tone: "amber", size: "row", icon: HourglassIcon, children: "Waiting for you" })
    expect(html).toContain("@max-[260px]/panel:sr-only")
    expect(html).toContain("hidden @max-[260px]/panel:flex")
    // Nothing to stand for the words: they stay.
    expect(draw({ tone: "green", size: "row", children: "+64" })).not.toContain("@max-[260px]")
    // On a page there is room for both.
    const page = draw({ tone: "amber", icon: HourglassIcon, children: "Waiting for you" })
    expect(page).toContain("<svg")
    expect(page).not.toContain("@max-[260px]")
  })

  it("makes room for the name sooner on a touch screen, where the row's menu always shows", () => {
    const html = draw({ tone: "amber", size: "row", icon: HourglassIcon, children: "Waiting for you" })
    expect(html).toContain("pointer-coarse:@max-[340px]/panel:sr-only")
    expect(html).toContain("pointer-coarse:@max-[340px]/panel:flex")
    expect(draw({ tone: "green", size: "row", children: "+64" })).not.toContain("pointer-coarse:")
  })

  it("passes on what a tooltip gives the element it opens on", () => {
    expect(draw({ tone: "gray", id: "state", title: "Riley reads it next", children: "In review" })).toMatch(/<span[^>]*id="state"[^>]*title="Riley reads it next"/)
  })
})
