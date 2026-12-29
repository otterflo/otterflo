import { describe, expect, it } from "vitest"
import { composing } from "../composing"

describe("a key of a word that is still being made", () => {
  it("is told by the event, and in Safari by the code of the key that ends the word", () => {
    expect(composing({ isComposing: true, keyCode: 13 })).toBe(true)
    expect(composing({ isComposing: false, keyCode: 229 })).toBe(true)
  })

  it("isn't the ↵ of someone who is done writing", () => {
    expect(composing({ isComposing: false, keyCode: 13 })).toBe(false)
    expect(composing({})).toBe(false)
  })
})
