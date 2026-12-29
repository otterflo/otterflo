import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { ColorIcon } from "../color-icon"
import { AskLine, EmptyState } from "../empty-state"

const draw = (props: Partial<Parameters<typeof EmptyState>[0]> = {}) => renderToStaticMarkup(createElement(EmptyState, { title: "No chats yet", ...props }))

describe("a page with nothing on it yet", () => {
  it("shows a picture nobody hears, one line and the one thing to do", () => {
    const html = draw({
      icon: createElement(ColorIcon, { name: "chats", size: 72 }),
      note: "Ask for anything, or start from a file.",
      action: createElement("button", { type: "button" }, "New chat"),
    })
    const order = ['<div aria-hidden="true"', "No chats yet", "Ask for anything", "New chat"].map((words) => html.indexOf(words))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(order[0]).toBeGreaterThan(0)
  })

  it("keeps no room for what it isn't given", () => {
    expect(draw()).toMatch(/^<div [^>]*><h2 [^>]*>No chats yet<\/h2><\/div>$/)
  })

  it("breaks a word that is wider than the page, such as an address", () => {
    const html = draw({ note: "https://acme.example/a/very/long/way/to/something" })
    for (const tag of ["h2", "p"]) expect(new RegExp(`<${tag} class="([^"]*)"`).exec(html)![1]).toContain("wrap-anywhere")
  })

  it("is a heading, the page's own where it has no other", () => {
    expect(draw({ as: "h1" })).toMatch(/<h1 [^>]*>No chats yet<\/h1>/)
  })

  it("has a line to type in with its words already there, so Send works at once", () => {
    const html = draw({ ask: { value: "Which bugs hurt the most?", onSend: () => {} } })
    expect(html).toMatch(/<textarea [^>]*aria-label="What to ask for"[^>]*>Which bugs hurt the most\?<\/textarea>/)
    // Emptied, it still says what it was for.
    expect(html).toContain('placeholder="Which bugs hurt the most?"')
    expect(html).not.toContain(' disabled=""')
    expect(draw({ ask: { value: "Which bugs hurt the most?", onSend: () => {}, sending: true } })).toMatch(/<button type="submit" [^>]*disabled=""/)
  })

  it("takes the app's own line in its place", () => {
    const html = draw({ ask: createElement(AskLine, { value: "Draw a one-page pitch", onSend: () => {}, label: "What to draw" }) })
    expect(html).toMatch(/<textarea [^>]*aria-label="What to draw"[^>]*>Draw a one-page pitch<\/textarea>/)
  })

  it("puts another way to start under the line", () => {
    const html = draw({ ask: { value: "Draw our invite screen", onSend: () => {} }, action: createElement("button", { type: "button" }, "New design") })
    expect(html.indexOf("New design")).toBeGreaterThan(html.indexOf("</form>"))
  })
})
