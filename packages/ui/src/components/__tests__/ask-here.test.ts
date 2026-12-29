import { createElement, isValidElement, type ReactElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { AskHere } from "../ask-here"

type Props = Parameters<typeof AskHere>[0]
const base: Props = { value: "", onChange: () => {}, onSend: () => {}, placeholder: "Ask about this rule" }
const draw = (props: Partial<Props> = {}) => renderToStaticMarkup(createElement(AskHere, { ...base, ...props }))
const send = (html: string) => /<button [^>]*type="submit"[^>]*>/.exec(html)![0]

type Handlers = { onKeyDown: (event: object) => void; onKeyDownCapture: (event: object) => void; onSubmit: (event: object) => void; children: ReactNode }

/** The box as React holds it, to press its keys. */
function box(props: Partial<Props>) {
  const form = AskHere({ ...base, ...props }) as ReactElement<Handlers>
  const field = [form.props.children].flat().find((child): child is ReactElement<Handlers> => isValidElement(child) && child.type === "textarea")!
  const pressed = (key: string, more: object = {}) => ({
    ...{ key, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, nativeEvent: { isComposing: false } },
    ...{ preventDefault: vi.fn(), stopPropagation: vi.fn() },
    ...more,
  })
  const press = (on: ReactElement<Handlers>, key: string, more: object = {}) => {
    const event = pressed(key, more)
    on.props.onKeyDown(event)
    return event
  }
  /** On its way down, before anything around the box has heard the key. */
  const taken = (key: string, more: object = {}) => {
    const event = pressed(key, more)
    form.props.onKeyDownCapture(event)
    return event.preventDefault.mock.calls.length > 0
  }
  return { form, field, press, taken }
}

describe("the small box to ask at the thing itself", () => {
  it("names its field, by its placeholder or in other words", () => {
    expect(draw()).toMatch(/<textarea [^>]*aria-label="Ask about this rule"/)
    expect(draw({ label: "Ask about the second rule" })).toMatch(/<textarea [^>]*aria-label="Ask about the second rule"/)
  })

  it("sends once there are words", () => {
    expect(send(draw())).toContain('disabled=""')
    expect(send(draw({ value: "  \n" }))).toContain('disabled=""')
    expect(send(draw({ value: "Make it two days" }))).not.toContain('disabled=""')
    expect(send(draw({ value: "Make it two days" }))).toContain('aria-label="Send"')
  })

  it("sends with Enter, and starts a new line with Shift", () => {
    const onSend = vi.fn()
    const { field, press } = box({ value: "Make it two days", onSend })
    expect(press(field, "Enter").preventDefault).toHaveBeenCalledOnce()
    expect(onSend).toHaveBeenCalledOnce()
    expect(press(field, "Enter", { shiftKey: true }).preventDefault).not.toHaveBeenCalled()
    expect(onSend).toHaveBeenCalledOnce()
  })

  it("doesn't send with the Enter that ends a word being composed", () => {
    const onSend = vi.fn()
    const { field, press } = box({ value: "二日", onSend })
    press(field, "Enter", { nativeEvent: { isComposing: true } })
    expect(onSend).not.toHaveBeenCalled()
  })

  it("sends nothing while it is empty or a message is on its way, by key or by button", () => {
    for (const props of [{ value: "" }, { value: "Make it two days", sending: true }]) {
      const onSend = vi.fn()
      const { form, field, press } = box({ ...props, onSend })
      press(field, "Enter")
      form.props.onSubmit({ preventDefault: () => {} })
      expect(onSend).not.toHaveBeenCalled()
    }
  })

  it("keeps the words while they are on their way", () => {
    const html = draw({ value: "Make it two days", sending: true })
    expect(html).toMatch(/^<form [^>]*aria-busy="true"/)
    expect(html).toMatch(/<textarea [^>]*readOnly=""[^>]*>Make it two days<\/textarea>/i)
    expect(send(html)).toContain('aria-label="Sending"')
  })

  it("goes away with Esc, and only the box", () => {
    const onCancel = vi.fn()
    const { form, press } = box({ onCancel })
    expect(press(form, "Escape").stopPropagation).toHaveBeenCalledOnce()
    expect(onCancel).toHaveBeenCalledOnce()
    // Nothing to put away: what is behind it gets the key.
    const plain = box({})
    expect(plain.press(plain.form, "Escape").stopPropagation).not.toHaveBeenCalled()
  })

  it("sends with ⌘↵ or Ctrl ↵ from anywhere in it, and only once", () => {
    const onSend = vi.fn()
    const { form, field, press } = box({ value: "Make it two days", onSend })
    for (const key of [{ metaKey: true }, { ctrlKey: true }]) {
      onSend.mockClear()
      // The field's own handler hears it first, then the box's.
      press(field, "Enter", key)
      press(form, "Enter", key)
      expect(onSend).toHaveBeenCalledOnce()
    }
    const empty = box({ onSend })
    onSend.mockClear()
    empty.press(empty.form, "Enter", { metaKey: true })
    expect(onSend).not.toHaveBeenCalled()
  })

  it("takes ⌘↵ and Esc before the buttons of the page around it can", () => {
    // A button's shortcut leaves a key alone that is taken (hooks/use-shortcut.ts).
    const { taken } = box({ onCancel: () => {} })
    expect(taken("Enter", { metaKey: true })).toBe(true)
    expect(taken("Enter", { ctrlKey: true })).toBe(true)
    expect(taken("Escape")).toBe(true)
    // A new line, a word being composed, and Esc where there is nothing to put away.
    expect(taken("Enter", { shiftKey: true })).toBe(false)
    expect(taken("Escape", { nativeEvent: { isComposing: true } })).toBe(false)
    expect(box({}).taken("Escape")).toBe(false)
  })

  it("has a button for an image and the app's mic only when it is given them", () => {
    expect(draw()).not.toContain("Add an image")
    expect(draw({ onAddImage: () => {} })).toContain('aria-label="Add an image"')
    expect(draw({ mic: createElement("button", { type: "button", "aria-label": "Dictate" }) })).toContain('aria-label="Dictate"')
  })

  it("lies on an empty page as a line of one width, which typing doesn't stretch", () => {
    const form = /<form [^>]*class="([^"]*)"/.exec(draw({ size: "page", value: "Which bugs hurt the most?" }))![1]!.split(" ")
    expect(form).toContain("w-[282px]")
    expect(form).toContain("max-w-full")
  })

  it("points up at what it is about, from the middle or from where it is told", () => {
    expect(draw()).not.toContain('viewBox="0 0 30 15"')
    expect(draw({ arrow: true })).toContain('style="left:calc(50% - 15px)"')
    // Its tip is in the middle of 30px, and what lies in the box starts after the 1px line round it.
    expect(draw({ arrow: 40 })).toContain('style="left:24px"')
  })
})
