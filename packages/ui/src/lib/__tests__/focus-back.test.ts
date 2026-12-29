import { afterEach, describe, expect, it, vi } from "vitest"
import { afterMenu, giveFocusBack } from "../focus-back"

/** A page with one thing that has the keyboard and a box that comes to it, as far as this looks at them. */
function page() {
  const body = { name: "body" }
  const document = { body, activeElement: body as object | null }
  const thing = { isConnected: true, focus: vi.fn() }
  const field = {}
  let heard: ((event: object) => void) | null = null
  const box = {
    isConnected: true,
    ownerDocument: document,
    contains: (element: unknown) => element === field,
    addEventListener: (_: string, listener: (event: object) => void) => (heard = listener),
    removeEventListener: () => (heard = null),
  }
  const start = () => giveFocusBack(box as unknown as HTMLElement)
  /** The keyboard comes into the box's field. */
  const focusField = (relatedTarget: object | null) => {
    document.activeElement = field
    heard?.({ relatedTarget })
  }
  /** React runs the cleanup, then takes the box out of the page. */
  const goAway = async (stop: () => void) => {
    stop()
    box.isConnected = false
    if (document.activeElement === field) document.activeElement = body
    await Promise.resolve()
  }
  return { document, thing, field, box, start, focusField, goAway }
}

describe("giving the keyboard back", () => {
  it("goes to what had it before the box came", async () => {
    const { thing, start, focusField, goAway } = page()
    const stop = start()
    focusField(thing)
    await goAway(stop)
    expect(thing.focus).toHaveBeenCalledOnce()
  })

  it("remembers it when the effect that watches starts twice, as in development", async () => {
    const { thing, start, focusField, goAway } = page()
    const first = start()
    focusField(thing)
    first()
    const stop = start()
    await Promise.resolve()
    expect(thing.focus).not.toHaveBeenCalled()
    await goAway(stop)
    expect(thing.focus).toHaveBeenCalledOnce()
  })

  it("leaves the keyboard where it went while the box was open, or as the box went", async () => {
    const moved = page()
    const stop = moved.start()
    moved.focusField(moved.thing)
    moved.document.activeElement = { name: "the chat's field" }
    await moved.goAway(stop)
    expect(moved.thing.focus).not.toHaveBeenCalled()

    const taken = page()
    const done = taken.start()
    taken.focusField(taken.thing)
    const going = taken.goAway(done)
    taken.document.activeElement = { name: "the chat's field" }
    await going
    expect(taken.thing.focus).not.toHaveBeenCalled()
  })

  it("does nothing after a click on plain text, or when the thing itself is gone", async () => {
    const clicked = page()
    const stop = clicked.start()
    clicked.focusField(null)
    await clicked.goAway(stop)
    expect(clicked.thing.focus).not.toHaveBeenCalled()

    const gone = page()
    const done = gone.start()
    gone.focusField(gone.thing)
    gone.thing.isConnected = false
    await gone.goAway(done)
    expect(gone.thing.focus).not.toHaveBeenCalled()
  })
})

describe("a menu with a rule for where the keyboard goes", () => {
  const body = {}
  /** What has the keyboard as the menu goes, and whether that is in a menu. */
  const keyboardAt = (at: object | null, inMenu = false) => vi.stubGlobal("document", { body, activeElement: at && at !== body ? { closest: () => (inMenu ? {} : null) } : at })
  const goingTo = (to: boolean | HTMLElement) => afterMenu((_how: string) => to)("mouse")
  afterEach(() => vi.unstubAllGlobals())

  it("gives it back to its button when nothing else took it", () => {
    keyboardAt(body)
    expect(goingTo(true)).toBe(true)
    keyboardAt({}, true)
    expect(goingTo(true)).toBe(true)
  })

  it("leaves it to the window that an item opened", () => {
    keyboardAt({})
    expect(goingTo(true)).toBe(false)
  })

  it("does what the rule says otherwise, and leaves what isn't a rule alone", () => {
    const field = {} as HTMLElement
    keyboardAt({})
    expect(goingTo(field)).toBe(field)
    expect(goingTo(false)).toBe(false)
    expect(afterMenu(undefined)).toBeUndefined()
    expect(afterMenu(false)).toBe(false)
    const ref = { current: field }
    expect(afterMenu(ref)).toBe(ref)
  })
})
