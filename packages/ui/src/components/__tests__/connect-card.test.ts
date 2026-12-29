import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { PlugSocketIcon } from "@otterflo/ui/lib/icons"
import { Button } from "../button"
import { ConnectCard, ConnectCards } from "../connect-card"
import { Tag } from "../tag"

const draw = (props: Partial<Parameters<typeof ConnectCard>[0]> = {}) => renderToStaticMarkup(createElement(ConnectCard, { picture: PlugSocketIcon, name: "Zendesk", line: "Support tickets", ...props }))
const link = createElement("a", { href: "/plugins/zendesk" })

describe("a card for something to add", () => {
  it("just says what it is, unless it leads somewhere or does something", () => {
    expect(draw()).not.toMatch(/<(a|button)[ >]|hover:/)
    expect(draw({ render: link })).toMatch(/<a href="\/plugins\/zendesk"/)
    expect(draw({ onClick: () => {} })).toMatch(/<button type="button"/)
  })

  it("is one link over the whole card, named by its name and followed by its line and its state", () => {
    const html = draw({ render: link, state: createElement(Tag, { tone: "green" }, "Connected") })
    expect(html.match(/<a /g)).toHaveLength(1)
    expect(/<a [^>]*>(.*?)<\/a>/s.exec(html)![1]).toBe("Zendesk")
    expect(/<a [^>]*>/.exec(html)![0]).toContain("after:absolute after:-inset-x-2")
    const heard = /<a [^>]*aria-describedby="([^"]+)"/.exec(html)![1]!.split(" ")
    expect(heard).toHaveLength(2)
    expect(html).toMatch(new RegExp(`<div id="${heard[0]}"[^>]*>Support tickets</div>`))
    expect(html).toMatch(new RegExp(`<div id="${heard[1]}"[^>]*><span data-slot="tag"`))
  })

  it("has its button beside its link and over it, so a click there never opens it", () => {
    for (const lines of [1, 2] as const) {
      const html = draw({ render: link, lines, action: createElement(Button, { size: "sm", variant: "outline", "aria-label": "Connect Zendesk" }, "Connect") })
      expect(html).not.toMatch(/<(a|button)[ >](?:(?!<\/\1>).)*<(a|button)[ >]/s)
      expect(/data-slot="connect-card-action" class="([^"]*)"/.exec(html)![1]).toContain("relative z-10")
      expect(html).toContain('aria-label="Connect Zendesk"')
    }
  })

  it("gives a sentence two lines", () => {
    const line = "Turn a call into follow-ups, tasks and a note"
    expect(draw({ line, lines: 2 })).toContain("line-clamp-2")
    expect(draw({ line })).not.toContain("line-clamp-2")
  })

  it("keeps its picture from screen readers, at 34", () => {
    expect(draw()).toMatch(/<span data-slot="connect-card-picture"[^>]*style="width:34px;height:34px"[^>]*aria-hidden="true"|<span data-slot="connect-card-picture"[^>]*aria-hidden="true"[^>]*style="width:34px;height:34px"/)
  })

  it("gets a ring when it is pointed at, which takes no room", () => {
    expect(draw()).not.toContain("outline-primary")
    expect(draw({ pointed: true })).toContain("outline-primary")
    const box = (html: string) => /data-slot="connect-card"[^>]*class="([^"]*)"/.exec(html)![1]
    expect(box(draw({ pointed: true }))).toBe(box(draw()))
  })

  it("passes what it gets to the right place: a label to the link, everything else to the card", () => {
    const html = draw({ render: link, "aria-label": "Zendesk, support tickets", id: "zendesk" })
    expect(/<a [^>]*>/.exec(html)![0]).toContain('aria-label="Zendesk, support tickets"')
    expect(html).toMatch(/^<div data-slot="connect-card" id="zendesk"/)
  })

  it("still has something to press without a name", () => {
    expect(draw({ name: " ", onClick: () => {} })).toContain(">Untitled<")
  })
})

describe("such cards side by side", () => {
  const list = (...names: (string | null)[]) =>
    renderToStaticMarkup(createElement(ConnectCards, { "aria-label": "More to connect", wide: true }, ...names.map((name) => (name ? createElement(ConnectCard, { key: name, picture: PlugSocketIcon, name }) : null))))

  it("are a list with one item each, and nothing for what isn't there", () => {
    const html = list("Google Drive", null, "Zendesk")
    expect(html).toMatch(/^<ul role="list"[^>]*aria-label="More to connect"/)
    expect(html.match(/<li /g)).toHaveLength(2)
  })

  it("ask for the room they have, never for the window's", () => {
    const classes = /<ul[^>]*class="([^"]*)"/.exec(list("Google Drive"))![1]
    expect(classes).toContain("[--least:260px]")
    expect(classes).not.toMatch(/(^| )(sm|md|lg|xl):/)
  })

  it("take the width their words need, where a sentence may not be cut", () => {
    const html = renderToStaticMarkup(createElement(ConnectCards, { wide: true, least: 440 }, createElement(ConnectCard, { picture: PlugSocketIcon, name: "Zendesk" })))
    expect(/<ul[^>]*style="([^"]*)"/.exec(html)![1]).toBe("--least:440px")
    expect(list("Google Drive")).not.toContain("style=\"--least")
  })
})
