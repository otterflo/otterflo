import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { SetupRow } from "../setup-row"
import { StartCard } from "../start-card"

const card = (props: Partial<Parameters<typeof StartCard>[0]> = {}) =>
  renderToStaticMarkup(createElement(StartCard, { picture: createElement("div", null, "A drawing"), title: "Write a help article", onChoose: () => {}, ...props }))

describe("a first thing to ask for", () => {
  it("is one button over the whole card, named by what to ask for and followed by why", () => {
    const html = card({ why: "For your help center" })
    expect(html.match(/<button /g)).toHaveLength(1)
    expect(/<button [^>]*>(.*?)<\/button>/s.exec(html)![1]).toBe("Write a help article")
    expect(/<button [^>]*>/.exec(html)![0]).toContain("after:absolute after:-inset-2")
    const why = /aria-describedby="([^"]+)"/.exec(html)![1]
    expect(html).toContain(`<div id="${why}"`)
    expect(html).toContain(">For your help center</div>")
  })

  it("says that it is chosen, which its wider edge shows without moving the picture", () => {
    expect(card()).toContain('aria-pressed="false"')
    const chosen = card({ chosen: true })
    expect(chosen).toContain('aria-pressed="true"')
    expect(/data-slot="start-card-picture" class="([^"]*)"/.exec(chosen)![1]).toContain("after:border-2 after:border-primary")
  })

  it("keeps the drawing from screen readers, and leaves out what isn't known", () => {
    expect(card()).toContain('<div aria-hidden="true" data-slot="start-card-picture"')
    expect(card()).not.toMatch(/aria-describedby|data-slot="icon-slot"/)
  })
})

const row = (props: Partial<Parameters<typeof SetupRow>[0]> = {}) => renderToStaticMarkup(createElement(SetupRow, { done: false, title: "Connect the tools you use", onClick: () => {}, ...props }))

describe("a line of a list to finish", () => {
  it("says whether it is done in words, not only with its circle", () => {
    expect(row()).toContain(">To do</span>")
    expect(row({ done: true })).toContain(">Done</span>")
    for (const done of [true, false]) {
      const html = row({ done })
      const lead = /<span id="([^"]+-lead)"/.exec(html)![1]
      expect(/aria-describedby="([^"]+)"/.exec(html)![1]!.split(" ")[0]).toBe(lead)
    }
  })

  it("leads there once it is done too, in quiet words", () => {
    const html = row({ done: true, onClick: undefined, render: createElement("a", { href: "/settings/members" }) })
    expect(/<a [^>]*>/.exec(html)![0]).toMatch(/href="\/settings\/members"/)
    expect(/<a [^>]*>/.exec(html)![0]).toContain("text-muted-foreground")
    expect(html).toContain('data-done=""')
  })

  it("keeps the links in it beside its own link and over it", () => {
    const html = row({ end: createElement("a", { href: "/plugins/github", "aria-label": "GitHub" }) })
    expect(html).not.toMatch(/<(a|button)[ >](?:(?!<\/\1>).)*<(a|button)[ >]/s)
    expect(/<div class="([^"]*)"><a href="\/plugins\/github"/.exec(html)![1]).toContain("[&amp;_:is(a,button)]:z-10")
  })

  it("has no arrow where it leads nowhere", () => {
    const arrow = (html: string) => (html.match(/data-slot="icon-slot"/g) ?? []).length
    expect(arrow(row())).toBe(1)
    expect(arrow(row({ onClick: undefined }))).toBe(0)
    expect(row({ onClick: undefined })).not.toContain("<button")
  })
})
