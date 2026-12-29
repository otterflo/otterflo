import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { LockIcon, Search01Icon } from "@otterflo/ui/lib/icons"
import { PanelHeading, PanelNew, PanelRow, RowButton } from "../panel-row"

const row = (props: Partial<Parameters<typeof PanelRow>[0]> = {}) => renderToStaticMarkup(createElement(PanelRow, { label: "Due this week", ...props }))
const link = createElement("a", { href: "/tasks/due" })
const more = createElement(RowButton, { label: "More" })

/** The link or button of a row: its own tag, and everything in it. */
function control(html: string): { tag: string; inside: string } {
  const start = html.indexOf('data-slot="row-control"')
  const open = html.lastIndexOf("<", start)
  const name = /^<(\w+)/.exec(html.slice(open))![1]!
  const end = html.indexOf(">", start) + 1
  // A link or a button holds no other, so the first end tag of that name is its own. A plain row is not cut out this way.
  return { tag: html.slice(open, end), inside: name === "div" ? html.slice(end) : html.slice(end, html.indexOf(`</${name}>`, end)) }
}

const classes = (tag: string) => /class="([^"]*)"/.exec(tag)?.[1]?.split(/\s+/) ?? []
const box = (html: string) => html.slice(0, html.indexOf(">") + 1)

describe("a row of the side panel", () => {
  it("is one link, with its name, note and count in it and its other controls beside it", () => {
    const html = row({ render: link, note: "Next: Riley Moore", count: 11, end: createElement("button", { type: "button" }, "On"), menu: more })
    expect(html.match(/<a /g)).toHaveLength(1)
    const { tag, inside } = control(html)
    expect(tag).toMatch(/^<a /)
    expect(tag).toContain('href="/tasks/due"')
    for (const words of ["Due this week", "Next: Riley Moore", ">11<"]) expect(inside).toContain(words)
    expect(inside).not.toMatch(/<(a|button)[ >]/)
    expect(html.match(/<button/g)).toHaveLength(2)
  })

  it("is a button when a click does something here, and plain words when there is nothing to do", () => {
    expect(control(row({ onClick: () => {} })).tag).toMatch(/^<button type="button"/)
    expect(row()).not.toMatch(/<(a|button)[ >]/)
  })

  it("leads nowhere while it is off or its name is being changed", () => {
    const off = row({ render: link, disabled: true })
    expect(off).not.toContain("<a ")
    expect(control(off).tag).toContain('aria-disabled="true"')
    const renaming = row({ render: link, field: createElement("input", { defaultValue: "Due this week" }) })
    expect(renaming).not.toContain("<a ")
    expect(renaming).toContain("<input")
    expect(renaming).not.toContain(">Due this week<")
    // It is still heard as what it would be, and as off. Words that never led anywhere are only words.
    expect(control(off).tag).toContain('role="link"')
    expect(control(row({ onClick: () => {}, disabled: true })).tag).toContain('role="button"')
    expect(control(row({ disabled: true })).tag).not.toContain("role=")
    // Nothing lies over the row to take its clicks, so the field gets them.
    expect(control(row({ render: link })).tag).toContain("after:inset-0")
    for (const html of [off, renaming, row({ onClick: () => {}, disabled: true })]) {
      expect(control(html).tag).not.toContain("after:inset-0")
      expect(box(html)).not.toContain("hover:[--row:")
    }
  })

  it("changes only its color when it is selected or something is dragged over it", () => {
    const plain = classes(box(row({ render: link })))
    for (const state of [{ selected: true }, { dropTarget: true }]) {
      const html = row({ render: link, ...state })
      const changed = classes(box(html)).filter((name) => !plain.includes(name))
      expect(changed.length).toBeGreaterThan(0)
      // An outline takes no room, and the rest is the color of the row or of its quiet words.
      for (const name of changed) expect(name).toMatch(/^(-?outline|(has-\S+:)?\[--row:|has-\S+:text-foreground$)/)
      expect(classes(control(html).tag)).toEqual(classes(control(row({ render: link })).tag))
    }
    // The main color's ring is for a thing someone pointed at.
    expect(box(row({ render: link, dropTarget: true }))).not.toContain("outline-primary")
    expect(control(row({ render: link, selected: true })).tag).toContain('aria-current="true"')
    expect(control(row({ render: link })).tag).not.toContain("aria-current")
  })

  it("has plain words in place of quiet ones while it is picked and the keyboard is on it, where its ground is strongest", () => {
    const plain = "has-[:focus-visible]:[&_.text-muted-foreground]:text-foreground"
    const rules = (props: Parameters<typeof row>[0]) => box(row({ render: link, count: 11, ...props })).replaceAll("&amp;", "&")
    expect(rules({ selected: true })).toContain(plain)
    expect(rules({})).not.toContain(plain)
    // What is quiet in a row is quiet by that class.
    expect(row({ count: 11, note: "Next: Riley Moore" }).match(/text-muted-foreground/g)!.length).toBeGreaterThanOrEqual(2)
  })

  it("gives aria-* to the link, and everything else to the row, for a context menu or dragging", () => {
    const html = row({ render: link, "aria-label": "Due this week, 11 tasks", draggable: true, id: "due", className: "mt-1" })
    expect(control(html).tag).toContain('aria-label="Due this week, 11 tasks"')
    expect(box(html)).toContain('draggable="true"')
    expect(box(html)).toContain('id="due"')
    expect(classes(box(html))).toContain("mt-1")
    expect(control(html).tag).not.toContain('id="due"')
  })

  it("shows no count where there is nothing to count, unless the 0 is meant", () => {
    for (const count of [undefined, null, false, "", 0]) expect(row({ count })).not.toContain('data-slot="row-count"')
    expect(row({ count: 1 })).toMatch(/data-slot="row-count"[^>]*>1</)
    expect(row({ count: "0" })).toMatch(/data-slot="row-count"[^>]*>0</)
  })

  it("keeps the count's room while the menu lies over it", () => {
    const trailing = /data-slot="row-trailing" class="([^"]*)"/.exec(row({ count: 11, menu: more }))![1]!
    expect(trailing).toContain("group-hover/row:opacity-0")
    expect(trailing).not.toContain("hidden")
    expect(row({ count: 11 })).not.toContain("group-hover/row:opacity-0")
  })

  it("can be used where nothing hovers: 44 high, with its menu always there and the count beside it", () => {
    const html = row({ render: link, count: 11, menu: more })
    expect(classes(box(html))).toContain("pointer-coarse:min-h-11")
    expect(classes(/<span data-slot="row-menu"[^>]*>/.exec(html)![0])).toEqual(expect.arrayContaining(["pointer-coarse:static", "pointer-coarse:opacity-100", "pointer-coarse:pointer-events-auto"]))
    expect(classes(/<span data-slot="row-trailing"[^>]*>/.exec(html)![0])).toContain("pointer-coarse:opacity-100!")
  })

  it("opens what is in it: with its chevron beside a link, with a click anywhere without one", () => {
    const chevron = (html: string) => /<button[^>]*data-slot="row-chevron"[^>]*>/.exec(html)?.[0]
    const folder = row({ label: "From chats", render: link, open: false, onToggle: () => {} })
    expect(control(folder).tag).toMatch(/^<a /)
    expect(chevron(folder)).toContain('aria-expanded="false" aria-label="Expand From chats"')
    const alone = row({ label: "From chats", open: true, onToggle: () => {} })
    expect(control(alone).tag).toMatch(/^<button type="button"/)
    expect(control(alone).tag).toContain('aria-expanded="true"')
    expect(chevron(alone)).toBeUndefined()
    // A row with nothing to open has no room for a chevron and starts further in.
    expect(classes(box(folder))).toContain("pl-[7px]")
    expect(classes(box(row()))).toContain("pl-[25px]")
  })

  it("reads a name in its own direction, and leaves a line of icons and tags in order", () => {
    const html = row({ label: "قائمة العملاء", note: "تفتح ببطء" })
    expect(html).toMatch(/<span data-cut="" dir="auto"[^>]*>قائمة العملاء</)
    expect(html).toMatch(/<span data-cut="" dir="auto"[^>]*>تفتح ببطء</)
    const mixed = row({ note: createElement("span", null, "تفتح ببطء") })
    expect(mixed).toMatch(/<span data-cut="" class="block[^>]*><span>تفتح ببطء</)
  })

  it("lets a click on a mark at its end through to the row", () => {
    const html = row({ render: link, end: createElement("svg") })
    expect(classes(/<span data-slot="row-end"[^>]*>/.exec(html)![0])).toContain("pointer-events-none")
  })
})

describe("the small button of a row", () => {
  it("has a name and a tooltip, and passes on what a menu gives it", () => {
    const html = renderToStaticMarkup(createElement(RowButton, { label: "Search tasks", icon: Search01Icon, "aria-expanded": true }))
    expect(html).toMatch(/^<button type="button"/)
    expect(html).toContain('aria-label="Search tasks" title="Search tasks"')
    expect(html).toContain('aria-expanded="true"')
  })
})

describe("the name of a section in the panel", () => {
  it("is a heading, of the level asked for, with its action beside it", () => {
    const html = renderToStaticMarkup(createElement(PanelHeading, { as: "h2", note: "4 of 9", action: more }, "Team Folders"))
    expect(html).toMatch(/<h2 [^>]*>Team Folders<\/h2>/)
    expect(html).toContain("4 of 9")
    expect(html.indexOf('aria-label="More"')).toBeGreaterThan(html.indexOf("</h2>"))
    expect(renderToStaticMarkup(createElement(PanelHeading, null, "Pinned"))).toContain("<h3 ")
  })

  it("folds its section with its name, and names the section by its id", () => {
    const draw = (open: boolean) =>
      renderToStaticMarkup(createElement(PanelHeading, { id: "team-folders", open, onToggle: () => {}, menu: more, draggable: true }, "Team Folders"))
    expect(draw(false)).toMatch(/<h3 id="team-folders"[^>]*><button type="button" aria-expanded="false"[^>]*><span[^>]*>Team Folders<\/span><svg/)
    expect(draw(true)).toContain('aria-expanded="true"')
    // The id is the heading's, so a section named by it isn't also named by its menu. The rest is the row's.
    expect(box(draw(true))).not.toContain("id=")
    expect(box(draw(true))).toContain('draggable="true"')
    expect(renderToStaticMarkup(createElement(PanelHeading, null, "Pinned"))).not.toContain("<button")
  })
})

describe("+ New in the panel", () => {
  const draw = (props: Parameters<typeof PanelNew>[0]) => renderToStaticMarkup(createElement(PanelNew, props))

  it("is a button, or the link it is given", () => {
    expect(draw({ children: "New task" })).toMatch(/^<button type="button"[^>]* data-slot="panel-new"/)
    const html = draw({ render: createElement("a", { href: "/chats/new" }), icon: LockIcon, children: "New chat" })
    expect(html).toMatch(/^<a href="\/chats\/new"/)
    expect(html).not.toContain('type="button"')
    expect(html).toContain("New chat")
  })
})
