import { act, createElement, createRef } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Textarea } from "../textarea"

/* A field in an engine that doesn't know `field-sizing`, with React's real effects and as much of a page as they need. */

const none = () => undefined

/** Lines of 20px, and as high as the words in it once it is measured. */
function box(document: object) {
  const own = {
    ...{ nodeType: 1, tagName: "TEXTAREA", nodeName: "TEXTAREA", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document, parentElement: null },
    ...{ setAttribute: none, removeAttribute: none, appendChild: none, removeChild: none, addEventListener: none, removeEventListener: none },
    style: { height: "", overflowY: "", setProperty: none },
    value: "",
    /** Once someone typed in it, what it said at first is of no use to it. */
    isTyped: false,
    offsetWidth: 200,
    get textContent(): string {
      return own.value
    },
    set textContent(words: string) {
      own.value = words
    },
    get defaultValue(): string {
      return own.value
    },
    set defaultValue(words: string) {
      if (!own.isTyped) own.value = words
    },
    get offsetHeight(): number {
      return parseFloat(own.style.height) || 0
    },
    get clientHeight(): number {
      return own.offsetHeight
    },
    get scrollHeight(): number {
      return Math.max(own.value.split("\n").length * 20, own.clientHeight)
    },
  }
  return own
}

let field: ReturnType<typeof box>
let root: Root

beforeEach(() => {
  const document: Record<string, unknown> = { nodeType: 9, activeElement: null, addEventListener: none, removeEventListener: none }
  document.createElement = (name: string) => {
    const made = box(document)
    if (name === "textarea") field = made
    return made
  }
  const window = { document, HTMLIFrameElement: class {}, addEventListener: none, removeEventListener: none }
  document.defaultView = window
  vi.stubGlobal("window", window)
  vi.stubGlobal("document", document)
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("CSS", { supports: () => false })
  vi.stubGlobal("ResizeObserver", class { observe = none; disconnect = none })
  root = createRoot((document.createElement as (name: string) => object)("div") as HTMLElement)
})

afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
})

const draw = (props: Parameters<typeof Textarea>[0]) => act(async () => root.render(createElement(Textarea, props)))

describe("a multi-line field", () => {
  it("grows and shrinks with its words in every engine", async () => {
    await draw({ value: "One line", onChange: none })
    expect(field.style.height).toBe("20px")
    await draw({ value: "One\ntwo\nthree", onChange: none })
    expect(field.style.height).toBe("60px")
    await draw({ value: "", onChange: none })
    expect(field.style.height).toBe("20px")
  })

  it("does so with words of its own too, as they are typed", async () => {
    const onInput = vi.fn()
    await draw({ defaultValue: "One line", onInput })
    expect(field.style.height).toBe("20px")
    const [, props] = Object.entries(field).find(([key]) => key.startsWith("__reactProps$"))! as unknown as [string, { onInput: (event: object) => void }]
    await act(async () => {
      Object.assign(field, { value: "One\ntwo", isTyped: true })
      props.onInput({})
    })
    expect(field.style.height).toBe("40px")
    expect(onInput).toHaveBeenCalledOnce()
  })

  it("still gives the field to whoever asks for it", async () => {
    const ref = createRef<HTMLTextAreaElement>()
    await draw({ value: "One line", onChange: none, ref })
    expect(ref.current).toBe(field)
  })
})
