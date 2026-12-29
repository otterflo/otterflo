import { createElement, Fragment, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { DetailLine, PageTitle, SectionTitle } from "../page-title"

const line = (...children: ReactNode[]) => renderToStaticMarkup(createElement(DetailLine, null, ...children))
/** What each fact in the line says, without its dot. */
const facts = (html: string) =>
  html
    .split('<span class="relative ')
    .slice(1)
    .map((fact) => fact.replace(/<span aria-hidden="true"[^>]*>·<\/span>/, "").slice(fact.indexOf(">") + 1).replace(/<[^>]*>/g, ""))

describe("the line of facts under a title", () => {
  const span = (text: string) => createElement("span", null, text)

  it("puts a dot between facts, which nobody hears", () => {
    const html = line(span("Riley Moore"), span("Mondays at 9:00 AM"), span("3 files"))
    expect(facts(html)).toEqual(["Riley Moore", "Mondays at 9:00 AM", "3 files"])
    expect(html.match(/<span aria-hidden="true"[^>]*>·<\/span>/g)).toHaveLength(2)
    expect(line(span("Riley Moore"))).not.toContain("·")
  })

  it("leaves out what isn't there, with its dot", () => {
    const html = line(span("Riley Moore"), null, false, undefined, span("3 files"))
    expect(facts(html)).toEqual(["Riley Moore", "3 files"])
    expect(html.match(/·/g)).toHaveLength(1)
  })

  it("reads words and numbers beside each other as one fact", () => {
    expect(facts(line(3, " files", span("Riley Moore")))).toEqual(["3 files", "Riley Moore"])
    expect(facts(line(" ", span("Riley Moore"), " "))).toEqual(["Riley Moore"])
  })

  it("counts the facts in a fragment as one, since it is one element", () => {
    expect(facts(line(createElement(Fragment, null, "by ", span("Riley Moore")), "3 files"))).toEqual(["by Riley Moore", "3 files"])
  })
})

describe("a page's name", () => {
  const title = (props: Parameters<typeof PageTitle>[0]) => renderToStaticMarkup(createElement(PageTitle, props))

  it("is the page's heading, with its count beside it and not in it", () => {
    const html = title({ children: "Due this week", count: "11 of 23 tasks" })
    expect(html).toMatch(/<h1 [^>]*>Due this week<\/h1><span [^>]*>11 of 23 tasks<\/span>/)
    expect(title({ as: "h2", children: "Due this week" })).toMatch(/<h2 [^>]*>Due this week<\/h2>/)
  })

  it("shows a count of 0, and never cuts the name", () => {
    expect(title({ children: "Due this week", count: 0 })).toMatch(/<span [^>]*>0<\/span>/)
    expect(title({ children: "Due this week" })).not.toContain("truncate")
  })

  it("has an icon in front of it, which stays on its side of a name read the other way", () => {
    const html = title({ icon: createElement("svg", { "aria-hidden": true }), children: "نجاح العملاء", count: 4 })
    expect(html).toMatch(/<h1 (?![^>]*dir=)[^>]*><span data-slot="icon-slot"[^>]*><svg aria-hidden="true"><\/svg><\/span><span dir="auto"[^>]*>نجاح العملاء<\/span><\/h1>/)
    expect(title({ children: "نجاح العملاء" })).toMatch(/<h1 dir="auto"/)
  })

  it("is as tall as its buttons only when it has some", () => {
    const box = (props: Parameters<typeof PageTitle>[0]) => /^<div [^>]*>/.exec(title(props))![0]
    expect(box({ children: "Your notes are back" })).not.toContain("min-h-9")
    expect(box({ children: "Weekly bug digest", actions: createElement("button", null, "Run now") })).toContain("min-h-9")
  })
})

describe("the name of a part of a page", () => {
  it("is one level under the page's, with a small thing to do beside it", () => {
    const html = renderToStaticMarkup(createElement(SectionTitle, { action: createElement("a", { href: "/history" }, "See all") }, "What changed"))
    expect(html).toMatch(/<h2 [^>]*>What changed<\/h2>/)
    expect(html).toContain("See all</a>")
  })

  it("has quiet words beside it that aren't in it, and gives a section its name", () => {
    const html = renderToStaticMarkup(createElement(SectionTitle, { id: "today", note: "Monday, December 28", action: "4 changes" }, "Today"))
    expect(html).toMatch(/<h2 id="today" [^>]*>Today<\/h2><span [^>]*>Monday, December 28<\/span>/)
    expect(html.match(/id="today"/g)).toHaveLength(1)
  })
})
