import { act, createElement } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SidebarProvider } from "../sidebar"

/* ⌘B, with React's real effects and as much of a page as they need. */
let listeners: Array<(event: KeyboardEvent) => void>
let leave: () => void

beforeEach(() => {
  listeners = []
  const none = () => undefined
  const document: Record<string, unknown> = { activeElement: null, addEventListener: none, removeEventListener: none }
  document.createElement = () => ({
    ...{ nodeType: 1, tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document, style: { setProperty: none } },
    ...{ setAttribute: none, appendChild: none, removeChild: none, addEventListener: none, removeEventListener: none },
  })
  const window = {
    document,
    HTMLIFrameElement: class {},
    matchMedia: () => ({ matches: false, addEventListener: none, removeEventListener: none }),
    addEventListener: (kind: string, listener: (event: KeyboardEvent) => void) => void (kind === "keydown" && listeners.push(listener)),
    removeEventListener: (_kind: string, listener: (event: KeyboardEvent) => void) => void (listeners = listeners.filter((each) => each !== listener)),
  }
  document.defaultView = window
  vi.stubGlobal("window", window)
  vi.stubGlobal("document", document)
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
})
afterEach(() => {
  leave()
  expect(listeners).toHaveLength(0)
  vi.unstubAllGlobals()
})

/** Presses ⌘B; answers whether the browser still does its own thing with it. `taken`: where you type had it first. */
function press(taken = false): boolean {
  let prevented = taken
  const event = {
    ...{ key: "b", code: "KeyB", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false },
    get defaultPrevented() {
      return prevented
    },
    preventDefault: () => void (prevented = true),
  }
  act(() => {
    for (const listener of [...listeners]) listener(event as unknown as KeyboardEvent)
  })
  return !prevented
}

describe("the key that hides the side panel", () => {
  it("leaves the panel alone where it made words bold", async () => {
    const asked = vi.fn()
    const root = createRoot((document as unknown as { createElement: () => HTMLElement }).createElement())
    leave = () => act(() => root.unmount())
    await act(async () => root.render(createElement(SidebarProvider, { open: true, onOpenChange: asked })))
    press(true)
    expect(asked).not.toHaveBeenCalled()
    expect(press()).toBe(false)
    expect(asked.mock.calls).toEqual([[false]])
  })
})
