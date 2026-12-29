import { describe, expect, it } from "vitest"
import { answersKeys } from "../shortcuts"

/** A button on a page, as much of one as the question needs. */
const button = ({ there = true, off = false, covered = false } = {}) =>
  ({
    isConnected: there,
    matches: (selector: string) => off && selector.includes(":disabled"),
    closest: (selector: string) => (covered && selector === "[inert]" ? {} : null),
  }) as unknown as Element

describe("a button's key", () => {
  it("presses it where a click could", () => {
    expect(answersKeys(button())).toBe(true)
    expect(answersKeys(button({ off: true }))).toBe(false)
    expect(answersKeys(button({ there: false }))).toBe(false)
  })

  it("does nothing on a page that lies under the chat in a narrow window", () => {
    expect(answersKeys(button({ covered: true }))).toBe(false)
  })
})
