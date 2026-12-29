import { describe, expect, it } from "vitest"
import { fitHeader } from "../header-fit"

/** What each part of the header takes, in pixels. Its buttons always show. */
const NEEDS = { place: 120, last: 140, more: 30, time: 60, views: 70, buttons: 90 }

/** A header as the browser would measure it, whose parts leave when it says so. */
function headerOf(width: number, count = 2) {
  const places = Array.from({ length: count }, () => ({ dataset: {} as DOMStringMap }))
  const says = (word: string) => (element.dataset.tight ?? "").split(" ").includes(word)
  const actions = () => NEEDS.buttons + (says("time") ? 0 : NEEDS.time) + (says("views") ? 0 : NEEDS.views)
  const before = () => places.filter(({ dataset }) => dataset.folded === undefined).length * NEEDS.place + (says("more") ? NEEDS.more : 0)
  const last = {
    dataset: {} as DOMStringMap,
    scrollWidth: NEEDS.last,
    get clientWidth() {
      return Math.max(0, Math.min(NEEDS.last, element.clientWidth - actions() - before()))
    },
  }
  const element = {
    dataset: {} as DOMStringMap,
    clientWidth: width,
    // Names give way, so the header itself is only too full once its buttons alone are.
    get scrollWidth() {
      return Math.max(this.clientWidth, actions())
    },
    querySelectorAll(selector: string) {
      if (selector === "[data-place]") return places
      if (selector === "[data-folded]") return [...places, last].filter(({ dataset }) => dataset.folded !== undefined)
      return [last]
    },
  }
  return Object.assign(element, { places, last }) as unknown as HTMLElement & { clientWidth: number; places: typeof places; last: typeof last }
}

const at = (width: number, count?: number) => {
  const element = headerOf(width, count)
  fitHeader(element)
  return { tight: element.dataset.tight, folded: element.places.filter(({ dataset }) => dataset.folded !== undefined).length }
}

describe("a page's header, as its room gets less", () => {
  it("folds the places before the last one, one by one from the outside in", () => {
    // Two places, the last one and everything at the right take 600.
    expect(at(600)).toEqual({ tight: "", folded: 0 })
    expect(at(599)).toEqual({ tight: "more", folded: 1 })
    expect(at(510)).toEqual({ tight: "more", folded: 1 })
    expect(at(509)).toEqual({ tight: "more", folded: 2 })
    const element = headerOf(560)
    fitHeader(element)
    expect(element.places.map(({ dataset }) => dataset.folded !== undefined)).toEqual([true, false])
  })

  it("then gives up the words of the time, then those of the views", () => {
    expect(at(390).tight).toBe("more")
    expect(at(389).tight).toBe("more time")
    expect(at(330).tight).toBe("more time")
    expect(at(329).tight).toBe("more time views")
    // A page with nothing above it has nothing to fold.
    expect(at(280, 0)).toEqual({ tight: "time views", folded: 0 })
  })

  it("cuts the last place only then, and lets it have the room of “…” before next to nothing is left", () => {
    expect(at(192).tight).toBe("more time views")
    expect(at(191)).toEqual({ tight: "time views alone", folded: 2 })
    expect(at(150, 0).tight).toBe("time views")
  })

  it("shows everything again when there is room", () => {
    const element = headerOf(180)
    fitHeader(element)
    Object.assign(element, { clientWidth: 700 })
    fitHeader(element)
    expect(element.dataset.tight).toBe("")
    expect(element.places.some(({ dataset }) => dataset.folded !== undefined)).toBe(false)
  })

  it("never keeps the page itself folded, where another page had one of its places", () => {
    const element = headerOf(700, 0)
    element.last.dataset.folded = ""
    fitHeader(element)
    expect(element.last.dataset.folded).toBeUndefined()
  })
})
