import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { QuestionChip } from "../question-chip"

const draw = (props: Partial<Parameters<typeof QuestionChip>[0]> = {}) =>
  renderToStaticMarkup(createElement(QuestionChip, { label: "Move to January 18?", onOpen: () => {}, ...props }))
const heard = (html: string) => html.replace(/<[^>]+>/g, "")

describe("a question at its place on a page", () => {
  it("is a button that says who asks what", () => {
    const html = draw()
    expect(html).toMatch(/^<button type="button" /)
    expect(html).toContain('data-slot="otter-face"')
    expect(heard(html)).toBe("Otterflo asks: Move to January 18?")
  })

  it("has the face and the name of the agent that asks", () => {
    const html = draw({ agent: { harness: "codex", name: "Codex" } })
    expect(html).not.toContain("otter-face")
    expect(heard(html)).toBe("Codex asks: Move to January 18?")
  })

  it("still has something to press and to read when the question came without words", () => {
    expect(heard(draw({ label: " " }))).toBe("Otterflo asks: A question")
  })
})
