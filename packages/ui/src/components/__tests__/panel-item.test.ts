import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { Clock01Icon } from "@otterflo/ui/lib/icons"
import { DropRow } from "../drop-row"
import { FoldRow } from "../fold-row"
import { PanelItem } from "../panel-item"
import { RowButton } from "../panel-row"
import { Tag } from "../tag"

const item = (props: Partial<Parameters<typeof PanelItem>[0]> = {}) => renderToStaticMarkup(createElement(PanelItem, { title: "Slow customer list", ...props }))
const link = createElement("a", { href: "/chats/1" })
const more = createElement(RowButton, { label: "More" })
const line = { text: "acme-app", tags: createElement(Tag, { tone: "green", size: "row", children: "+64" }) }

/** What is in the row's own link, and the row's box. */
const inLink = (html: string) => /<a [^>]*>(.*?)<\/a>/s.exec(html)![1]!
const box = (html: string) => html.slice(0, html.indexOf(">") + 1)

describe("a row of the side panel with two lines", () => {
  it("is one link with both lines in it, and its menu beside that link", () => {
    const html = item({ render: link, time: "8:12 AM", line, face: createElement("i", null, "RM"), endIcon: createElement("i", null, "team"), menu: more })
    for (const words of ["RM", "Slow customer list", "8:12 AM", "acme-app", "+64", "team"]) expect(inLink(html)).toContain(words)
    expect(inLink(html)).not.toMatch(/<(a|button)[ >]/)
    expect(html.match(/<a /g)).toHaveLength(1)
    expect(html).toMatch(/<\/a>.*<button[^>]*aria-label="More"/s)
  })

  it("says aloud what is only a mark on the screen", () => {
    const html = item({ render: link, unread: true, pinned: true, working: true, time: "8:12 AM", face: createElement("i", null, "Riley Moore") })
    expect(html).toContain("An agent is working")
    expect(html).toContain("Pinned")
    // First whether it is new, then who and what.
    expect(html.indexOf("New, ")).toBeLessThan(html.indexOf("Riley Moore"))
    expect(html.indexOf("Riley Moore")).toBeLessThan(html.indexOf("Slow customer list"))
    // The dots stand where the time was.
    expect(html).not.toContain("8:12 AM")
    expect(item({ working: "Otterflo is writing this" })).toContain('aria-label="Otterflo is writing this"')
    expect(item({ render: link })).not.toMatch(/New, |Pinned|An agent/)
  })

  it("says that it is new with an empty dot in a full color, the mark that high contrast mode knows", () => {
    expect(item({ render: link, unread: true })).toMatch(/<span aria-hidden="true" data-slot="unread" class="[^"]* bg-primary"><\/span>/)
  })

  it("keeps the second line's room while it loads, and has one line when there is nothing to say", () => {
    expect(item({ line: {} })).toContain('data-slot="panel-item-line"')
    expect(item()).not.toContain('data-slot="panel-item-line"')
    expect(item({ endIcon: createElement("i") })).toContain('data-slot="panel-item-line"')
    for (const html of [item(), item({ line: {} }), item({ line })]) expect(box(html)).toContain("min-h-12")
  })

  it("is as high on a touch screen, where a row with one line is lower", () => {
    expect(box(item({ line }))).toContain("pointer-coarse:min-h-12")
    expect(box(item({ line }))).not.toContain("pointer-coarse:min-h-11")
  })

  it("has the dot for something new before the time, so that every title starts at the same place", () => {
    const html = item({ render: link, unread: true, time: "8:12 AM", line })
    expect(html.indexOf("Slow customer list")).toBeLessThan(html.indexOf('data-slot="unread"'))
    expect(html.indexOf('data-slot="unread"')).toBeLessThan(html.indexOf("8:12 AM"))
    expect(item({ unread: true })).toContain('data-slot="unread"')
  })

  it("starts under its section's name, and behind its face in a list of faces", () => {
    expect(box(item({ line }))).toMatch(/\bpl-1\.5\b/)
    expect(box(item({ line, unread: true }))).toMatch(/\bpl-1\.5\b/)
    expect(box(item({ line, face: createElement("i") }))).toMatch(/\bpl-7\b/)
  })

  it("has the face of who said the second line at its start", () => {
    const html = item({ render: link, line: { text: "Avery: Good to go", face: createElement("i", null, "AC") } })
    expect(html.indexOf("Slow customer list")).toBeLessThan(html.indexOf("AC</i>"))
    expect(html.indexOf("AC</i>")).toBeLessThan(html.indexOf("Avery: Good to go"))
    expect(box(html)).toMatch(/\bpl-1\.5\b/)
  })

  it("gives way in a narrow panel: the time, then the second line's words, never the title or a tag", () => {
    const html = item({ time: "8:12 AM", line: { ...line, icon: Clock01Icon } })
    expect(/<span class="([^"]*)">8:12 AM</.exec(html)![1]).toContain("@max-[230px]/panel:sr-only")
    expect(/<span [^>]*class="([^"]*)">acme-app</.exec(html)![1]).toContain("@max-[210px]/panel:sr-only")
    expect(/<span [^>]*class="([^"]*)">Slow customer list</.exec(html)![1]).not.toContain("@max")
    expect(html).toMatch(/data-slot="icon-slot"[^>]*width:11px/)
  })

  it("keeps its weight when it is selected, new or at rest", () => {
    for (const props of [{ selected: true }, { unread: true }, { muted: true }]) expect(item({ render: link, ...props })).not.toMatch(/font-(medium|semibold|bold)/)
    expect(item({ render: link, selected: true })).toContain('aria-current="true"')
  })
})

describe("a line that opens what is out of the way", () => {
  const fold = (props: Partial<Parameters<typeof FoldRow>[0]> = {}) => renderToStaticMarkup(createElement(FoldRow, { label: "Done", open: false, onToggle: () => {}, ...props }))

  it("is one button over the whole line that says whether it is open", () => {
    const html = fold({ count: 14 })
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).toContain('aria-expanded="false"')
    expect(html).toMatch(/after:inset-0/)
    expect(html).toContain(">14<")
    expect(fold({ open: true })).toContain('aria-expanded="true"')
  })

  it("passes what it gets to the line itself, for a list that takes drops on it", () => {
    const html = fold({ className: "mt-2", id: "done", dropTarget: true })
    expect(box(html)).toContain('id="done"')
    expect(box(html)).toMatch(/class="[^"]*\bmt-2\b/)
    expect(box(html)).toContain("data-drop-target")
  })
})

describe("the place for the first files of a folder", () => {
  const drop = (props: Partial<Parameters<typeof DropRow>[0]> = {}) => renderToStaticMarkup(createElement(DropRow, { label: "Drop files here", onFiles: () => {}, ...props }))

  it("is a button too, so files can be chosen without dragging", () => {
    expect(drop()).toMatch(/<button type="button"[^>]*>.*Drop files here.*<\/button><input type="file" multiple=""/s)
  })

  it("stands under the icons of its level", () => {
    expect(drop()).toContain("padding-left:41px")
    expect(drop({ level: 2 })).toContain("padding-left:57px")
  })
})
