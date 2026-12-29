import { afterEach, describe, expect, it, vi } from "vitest"
import { cutText, showCutText } from "../cut-text"

type Part = { textContent: string; scrollWidth: number; clientWidth: number; offsetTop: number; closest: () => object | null; querySelector: () => object | null }
/** `line` is where it stands in a line that shows only its first one: 0 on it, 20 under it. */
const text = (textContent: string, needs: number, has: number, line?: number): Part => ({
  textContent,
  scrollWidth: needs,
  clientWidth: has,
  offsetTop: 12 + (line ?? 0),
  closest: () => (line === undefined ? null : { offsetTop: 12, clientHeight: 20 }),
  querySelector: () => null,
})

/** A row with the parts marked `data-cut` in it, as the browser would hand it over. */
function row(...parts: Part[]) {
  const attributes: Record<string, string> = {}
  return {
    matches: () => false,
    querySelectorAll: () => parts,
    removeAttribute: (name: string) => {
      delete attributes[name]
    },
    set title(value: string) {
      attributes.title = value
    },
    get title() {
      return attributes.title ?? ""
    },
  } as unknown as HTMLElement
}

afterEach(() => vi.unstubAllGlobals())

describe("a row's tooltip", () => {
  it("says whole what is cut, and nothing while everything shows", () => {
    expect(cutText(row(text("Renewal quote for Kestrel", 170, 120)))).toBe("Renewal quote for Kestrel")
    expect(cutText(row(text("Roadmap", 60, 120)))).toBeNull()
    expect(cutText(row())).toBeNull()
  })

  it("joins the parts that are cut and leaves out the ones that show", () => {
    expect(cutText(row(text(" Renewal quote for Kestrel ", 170, 120), text("Sales", 30, 30), text("Waiting for you", 74, 1)))).toBe(
      "Renewal quote for Kestrel · Waiting for you"
    )
  })

  it("says what had no room at all and went to a line that doesn't show", () => {
    expect(cutText(row(text("Exports email", 90, 90, 0), text("Customer Success", 200, 200, 20)))).toBe("Customer Success")
    expect(cutText(row(text("Exports email", 90, 90, 0), text("Customer Success", 110, 110, 0)))).toBeNull()
  })

  it("says the whole name of a file that is cut in its middle", () => {
    const name = text("customer-list-row-10.tsx", 120, 120)
    name.querySelector = () => ({ scrollWidth: 90, clientWidth: 40 })
    expect(cutText(row(name))).toBe("customer-list-row-10.tsx")
    name.querySelector = () => ({ scrollWidth: 90, clientWidth: 90 })
    expect(cutText(row(name))).toBeNull()
  })

  it("says whole what is cut after two lines, and doesn't take a tall letter for a cut", () => {
    const tall = (clamp: string) => {
      vi.stubGlobal("getComputedStyle", () => ({ webkitLineClamp: clamp }))
      return cutText(row({ ...text("Turn a call into follow-ups, tasks and a note", 180, 180), scrollHeight: 54, clientHeight: 36 } as Part))
    }
    expect(tall("2")).toBe("Turn a call into follow-ups, tasks and a note")
    expect(tall("none")).toBeNull()
  })

  it("goes away when there is room again", () => {
    const part = text("Renewal quote for Kestrel", 170, 120)
    const currentTarget = row(part)
    showCutText({ currentTarget })
    expect(currentTarget.title).toBe("Renewal quote for Kestrel")
    part.clientWidth = 240
    showCutText({ currentTarget })
    expect(currentTarget.title).toBe("")
  })
})
