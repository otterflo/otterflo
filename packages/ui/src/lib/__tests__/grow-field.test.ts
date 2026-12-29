import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { growWithWords } from "../grow-field"

/** What an engine without `field-sizing` tells of a field: as high as its `rows` until its height is set, never less than its border, and how high its words are. */
function field(words: { lines: number; width?: number; border?: number; rows?: number }) {
  const style = { height: "", overflowY: "" }
  const seen: string[] = []
  const own = {
    style,
    parentElement: null as object | null,
    words: { width: 200, border: 0, rows: 1, ...words },
    get offsetWidth() {
      return own.words.width
    },
    get offsetHeight() {
      return style.height === "" ? own.words.rows * 22 + 2 * own.words.border : Math.max(parseFloat(style.height), 2 * own.words.border)
    },
    get clientHeight() {
      return own.offsetHeight - 2 * own.words.border
    },
    get scrollHeight() {
      seen.push(style.overflowY)
      return Math.max(own.words.lines * 22, own.clientHeight)
    },
  }
  return { own, seen, grow: () => growWithWords(own as unknown as HTMLTextAreaElement) }
}

const engine = { sizes: false }
let resized: () => void
const observe = vi.fn()
const disconnect = vi.fn()

beforeEach(() => {
  engine.sizes = false
  vi.stubGlobal("CSS", { supports: (property: string, value: string) => property === "field-sizing" && value === "content" && engine.sizes })
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(changed: () => void) {
        resized = changed
      }
      observe = observe
      disconnect = disconnect
    }
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("a field that grows with its words", () => {
  it("is left alone where the engine does it", () => {
    engine.sizes = true
    const { own, grow } = field({ lines: 3 })
    expect(grow()).toBeUndefined()
    expect(own.style.height).toBe("")
    expect(observe).not.toHaveBeenCalled()
  })

  it("is as high as its words elsewhere, its border included, and goes back when they are gone", () => {
    const { own, grow } = field({ lines: 3, border: 1 })
    grow()
    expect(own.style.height).toBe("68px")
    own.words.lines = 1
    grow()
    expect(own.style.height).toBe("24px")
  })

  it("is as high as its words and not as its `rows`, as in the engines that do it themselves", () => {
    const { own, grow } = field({ lines: 2, rows: 5 })
    grow()
    expect(own.style.height).toBe("44px")
  })

  it("keeps the height that someone pulled it to", () => {
    const { own, grow } = field({ lines: 2 })
    grow()
    own.style.height = "300px"
    own.words.lines = 3
    grow()
    expect(own.style.height).toBe("300px")
  })

  it("leaves the page where it was scrolled to", () => {
    const { own, grow } = field({ lines: 9 })
    grow()
    const page = { parentElement: null, scrollTop: 150 }
    own.parentElement = page
    // A page is laid out with what is on it, and can be scrolled no further than that is high.
    const words = Object.getOwnPropertyDescriptor(own, "scrollHeight")!.get!
    Object.defineProperty(own, "scrollHeight", {
      get: () => {
        page.scrollTop = Math.min(page.scrollTop, own.offsetHeight)
        return words.call(own) as number
      },
    })
    own.words.lines = 10
    grow()
    expect(own.style.height).toBe("220px")
    expect(page.scrollTop).toBe(150)
  })

  it("is measured without a scroll bar, and may have one after", () => {
    const { own, seen, grow } = field({ lines: 9 })
    grow()
    expect(seen).toEqual(["hidden"])
    expect(own.style.overflowY).toBe("")
  })

  it("is measured again when its width changes, not when its height does or while it is hidden", () => {
    const { own, seen, grow } = field({ lines: 1 })
    const stop = grow()
    resized()
    expect(seen).toHaveLength(1)
    Object.assign(own.words, { width: 100, lines: 2 })
    resized()
    expect(own.style.height).toBe("44px")
    Object.assign(own.words, { width: 0, lines: 0 })
    resized()
    expect(own.style.height).toBe("44px")
    Object.assign(own.words, { width: 100, lines: 3 })
    resized()
    expect(own.style.height).toBe("66px")
    stop?.()
    expect(disconnect).toHaveBeenCalledOnce()
  })
})
