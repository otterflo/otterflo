import { createElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { CodeIcon } from "@otterflo/ui/lib/icons"
import { Tag } from "../tag"
import { TeamBox, TeamBoxHead, TeamBoxRow } from "../team-box"

const vars = { "--team-box": "light-dark(ivory, black)", "--team-selected": "light-dark(beige, dimgray)" } as Record<string, string>
const box = (children: ReactNode, props: { selected?: boolean } = {}) => renderToStaticMarkup(createElement(TeamBox, { vars, ...props }, children))
const head = (props: Partial<Parameters<typeof TeamBoxHead>[0]> = {}) =>
  renderToStaticMarkup(createElement(TeamBoxHead, { icon: CodeIcon, name: "Development", ...props }))
const row = (props: Partial<Parameters<typeof TeamBoxRow>[0]> = {}) =>
  renderToStaticMarkup(createElement(TeamBoxRow, { icon: CodeIcon, label: "January release", ...props }))
const tagOf = (html: string, slot: string) => new RegExp(`<[^>]*data-slot="${slot}"[^>]*>`).exec(html)?.[0] ?? ""
const link = createElement("a", { href: "/teams/development" })

describe("a team folder's box", () => {
  it("has the team's own colors, given as variables", () => {
    const html = box(createElement(TeamBoxHead, { icon: CodeIcon, name: "Development" }))
    expect(html).toContain('style="--team-box:light-dark(ivory, black);--team-selected:light-dark(beige, dimgray)"')
    expect(tagOf(html, "team-box")).toContain(" bg-(--team-box) ")
  })

  it("is one color from edge to edge when it is a filter that is picked, and says so", () => {
    const html = box(createElement(TeamBoxHead, { icon: CodeIcon, name: "Development", onClick: () => {} }), { selected: true })
    expect(tagOf(html, "team-box")).toContain("bg-(--team-selected)")
    expect(tagOf(html, "team-box-head")).toContain("data-selected")
    expect(tagOf(html, "row-control")).toContain('aria-current="true"')
  })

  it("answers as a whole where its head is alone in it: the pointer, the keyboard and an open menu", () => {
    const rules = (selected: boolean) => tagOf(box(createElement(TeamBoxHead, { icon: CodeIcon, name: "Development", render: link }), { selected }), "team-box").replaceAll("&gt;", ">")
    const alone = ">[data-box-head]:only-child"
    for (const on of [":hover", ":is(:focus-visible,[data-popup-open])", "_:is(:focus-visible,[data-popup-open])"]) expect(rules(false)).toContain(`has-[${alone}${on}]:bg-(--row-hover)`)
    // Picked, its color is a step stronger with the keyboard on it, as a picked row's is.
    for (const on of [":focus-visible", "_:focus-visible"]) expect(rules(true)).toContain(`has-[${alone}${on}]:bg-(--row-strong)`)
    // Browsers drop a rule that has a `:has` in a `:has`, without a word.
    for (const selected of [false, true]) expect(rules(selected)).not.toMatch(/has-\[\S*:has\(/)
  })
})

describe("the head of a team folder", () => {
  it("opens and closes with a click anywhere on it when it leads nowhere", () => {
    const html = head({ open: false, onToggle: () => {} })
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(tagOf(html, "row-control")).toContain('aria-expanded="false"')
    expect(tagOf(html, "row-chevron")).toBe("")
  })

  it("leads to the folder and opens with its chevron when it has both", () => {
    const html = head({ render: link, open: true, onToggle: () => {} })
    expect(tagOf(html, "row-control")).toMatch(/^<a href="\/teams\/development"/)
    expect(tagOf(html, "row-control")).not.toContain("aria-expanded")
    expect(tagOf(html, "row-chevron")).toMatch(/^<button type="button"/)
    expect(tagOf(html, "row-chevron")).toContain('aria-expanded="true" aria-label="Collapse Development"')
    expect(html.indexOf("</button>")).toBeLessThan(html.indexOf("<a "))
  })

  it("is still known as the head to its box when a context menu's trigger takes its slot", () => {
    const html = box(createElement(TeamBoxHead, { icon: CodeIcon, name: "Development", render: link, ...{ "data-slot": "context-menu-trigger" } }))
    const selector = /has-\[&gt;\[(data-[\w-]+)\]:only-child:hover\]/.exec(tagOf(html, "team-box"))?.[1]
    expect(selector).toBeDefined()
    expect(tagOf(html, "context-menu-trigger")).toContain(`${selector}=""`)
  })

  it("has no chevron when it is a filter, and keeps its room", () => {
    const html = head({ onClick: () => {}, count: 9 })
    expect(html).not.toContain("aria-expanded")
    expect(html).toContain('<span class="mr-[7px] flex w-3.5 shrink-0 justify-center text-muted-foreground"></span>')
  })

  it("shows the folder's tools before its count", () => {
    const html = head({ count: "6 open", logos: createElement("img", { src: "/logos/github.svg", alt: "GitHub" }) })
    expect(html.indexOf('alt="GitHub"')).toBeLessThan(html.indexOf("6 open"))
  })
})

describe("a row in a team folder", () => {
  it("lies 16px further in at each level", () => {
    expect([1, 2, 3].map((level) => /padding-left:(\d+)px/.exec(row({ level }))?.[1])).toEqual(["20", "36", "52"])
    expect(row()).toContain("padding-left:20px")
  })

  it("puts its name under the name of what holds it when it has no icon", () => {
    const at = (props: Partial<Parameters<typeof TeamBoxRow>[0]>) => Number(/padding-left:(\d+)px/.exec(row({ level: 2, ...props }))?.[1])
    // The room of the chevron is there in both, 14px and 7px.
    const parentName = Number(/padding-left:(\d+)px/.exec(row({ level: 1 }))?.[1]) + 14 + 7 + 16 + 7
    expect(at({ icon: undefined }) + 14 + 7).toBe(parentName)
    // One that opens keeps its chevron under its parent's icon.
    expect(at({ icon: undefined, open: false, onToggle: () => {} })).toBe(at({}))
  })

  it("says that an agent works on it, in its own words when there are some", () => {
    expect(row({ working: true })).toContain('aria-label="An agent is working"')
    expect(row({ working: "Otterflo is writing this" })).toContain('aria-label="Otterflo is writing this"')
    expect(row()).not.toContain('data-slot="halftone-sea"')
  })

  it("keeps its tag and its count in the link, where they are read with its name", () => {
    const html = row({ render: link, tag: createElement(Tag, { tone: "green", size: "row", label: "64 lines added" }, "+64"), count: 7 })
    const inside = html.slice(html.indexOf("<a "), html.indexOf("</a>"))
    expect(inside).toContain("64 lines added")
    expect(inside).toMatch(/data-slot="row-count"[^>]*>7</)
  })
})
