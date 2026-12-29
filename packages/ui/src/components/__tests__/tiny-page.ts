import { act, type ReactElement } from "react"
import { createRoot } from "react-dom/client"
import { vi } from "vitest"

/*
 * As much of a page as React needs to draw on it and to keep a part's state. Nothing is laid out and no
 * event travels: `does` hands one straight to what the part listens with.
 */

const none = () => undefined

export class TinyBox {
  readonly nodeType = 1
  readonly namespaceURI = "http://www.w3.org/1999/xhtml"
  readonly style = { setProperty: none, removeProperty: none }
  readonly attributes = new Map<string, string>()
  readonly childNodes: (TinyBox | TinyWords)[] = []
  parentNode: TinyBox | null = null
  value = ""
  readonly focus = vi.fn(() => {
    ;(this.ownerDocument as { activeElement: unknown }).activeElement = this
  })
  readonly select = vi.fn()
  readonly click = vi.fn()
  readonly addEventListener = none
  readonly removeEventListener = none

  constructor(
    readonly ownerDocument: object,
    readonly localName: string
  ) {}

  get tagName() {
    return this.localName.toUpperCase()
  }
  get nodeName() {
    return this.tagName
  }
  get parentElement() {
    return this.parentNode
  }
  get firstChild() {
    return this.childNodes[0] ?? null
  }
  get previousElementSibling(): TinyBox | null {
    const boxes = this.parentNode?.childNodes.filter((each) => each instanceof TinyBox) ?? []
    return boxes[boxes.indexOf(this) - 1] ?? null
  }
  get textContent(): string {
    return this.childNodes.map((each) => each.textContent).join("")
  }
  set textContent(words: string) {
    this.childNodes.splice(0, this.childNodes.length, ...(words ? [new TinyWords(words)] : []))
  }
  setAttribute(name: string, value: unknown) {
    this.attributes.set(name, String(value))
  }
  removeAttribute(name: string) {
    this.attributes.delete(name)
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null
  }
  hasAttribute(name: string) {
    return this.attributes.has(name)
  }
  appendChild(child: TinyBox | TinyWords) {
    return this.insertBefore(child, null)
  }
  insertBefore(child: TinyBox | TinyWords, next: TinyBox | TinyWords | null) {
    child.parentNode?.removeChild(child)
    this.childNodes.splice(next ? this.childNodes.indexOf(next) : this.childNodes.length, 0, child)
    child.parentNode = this
    return child
  }
  removeChild(child: TinyBox | TinyWords) {
    this.childNodes.splice(this.childNodes.indexOf(child), 1)
    child.parentNode = null
    return child
  }
  contains(other: unknown): boolean {
    return other === this || this.childNodes.some((each) => each instanceof TinyBox && each.contains(other))
  }
  closest(name: string): TinyBox | null {
    return this.localName === name ? this : (this.parentNode?.closest(name) ?? null)
  }
  /** The first box with this tag in it. */
  first(name: string): TinyBox | null {
    for (const each of this.childNodes) {
      if (!(each instanceof TinyBox)) continue
      const found = each.localName === name ? each : each.first(name)
      if (found) return found
    }
    return null
  }
}

class TinyWords {
  readonly nodeType = 3
  parentNode: TinyBox | null = null
  constructor(public textContent: string) {}
  get nodeValue() {
    return this.textContent
  }
  set nodeValue(words: string) {
    this.textContent = words
  }
}

/** Call it before a test, and `leave` after it. */
export function tinyPage() {
  const document: Record<string, unknown> = { nodeType: 9, activeElement: null, addEventListener: none, removeEventListener: none }
  const make = (name: string) => new TinyBox(document, name)
  const holder = make("div")
  Object.assign(document, { createElement: make, createElementNS: (_: string, name: string) => make(name), createTextNode: (words: string) => new TinyWords(words), documentElement: make("html"), body: holder })
  const window = { document, HTMLIFrameElement: class {}, addEventListener: none, removeEventListener: none, getSelection: () => null, getComputedStyle: () => ({}) }
  document.defaultView = window
  vi.stubGlobal("window", window)
  vi.stubGlobal("document", document)
  vi.stubGlobal("Element", TinyBox)
  vi.stubGlobal("HTMLElement", TinyBox)
  vi.stubGlobal("HTMLTextAreaElement", TinyBox)
  vi.stubGlobal("CSS", { supports: () => true })
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const root = createRoot(holder as unknown as HTMLElement)

  return {
    holder,
    document,
    draw: (element: ReactElement) => act(async () => root.render(element)),
    /** What React gave this box to listen with, called as if it happened there. */
    does: (box: TinyBox, name: `on${string}`, event: object = {}) =>
      act(async () => {
        const [, props] = Object.entries(box).find(([key]) => key.startsWith("__reactProps$"))! as unknown as [string, Record<string, (event: object) => void>]
        props[name]!({ target: box, currentTarget: box, preventDefault: none, stopPropagation: none, ...event })
      }),
    leave: () => {
      act(() => root.unmount())
      vi.unstubAllGlobals()
    },
  }
}
