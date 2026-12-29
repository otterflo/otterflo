import { createElement } from "react"
import { describe, expect, it } from "vitest"
import { splitAria } from "../split-aria"

describe("what a caller passes to a row", () => {
  it("is for its link where it says what that leads to or how it is read, and for its box otherwise", () => {
    const link = createElement("a", { href: "/task" })
    expect(splitAria({ id: "checks", style: { opacity: 0.5 }, "data-kind": "check", "aria-label": "Checks", render: link })).toEqual({
      box: { id: "checks", style: { opacity: 0.5 }, "data-kind": "check" },
      control: { "aria-label": "Checks", render: link },
    })
  })
})
