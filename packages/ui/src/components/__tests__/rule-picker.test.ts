import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { RulePicker, RuleRow } from "../rule-picker"

const nothing = () => undefined
const picker = (props: Partial<ComponentProps<typeof RulePicker>> = {}) =>
  renderToStaticMarkup(createElement(RulePicker, { label: "Post and reply", value: "ask", onPick: nothing, ...props }))
const row = (props: Partial<ComponentProps<typeof RuleRow>> = {}) =>
  renderToStaticMarkup(createElement(RuleRow, { label: "Post and reply", children: createElement(RulePicker, { label: "Post and reply", value: "allowed", onPick: nothing }), ...props }))

const wordsOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()

describe("a rule", () => {
  it("is a button that says what it is for and which rule it has", () => {
    const html = picker()
    expect(html).toContain('aria-label="Post and reply: Ask first"')
    expect(html).toContain('aria-haspopup="menu"')
    expect(wordsOf(html)).toBe("Ask first")
  })

  it("is only the words for someone who may not change it", () => {
    for (const props of [{ readOnly: true }, { onPick: undefined }]) {
      const html = picker(props)
      expect(html).not.toContain("<button")
      expect(wordsOf(html)).toBe("Ask first")
    }
  })

  it("shows the lock's rule, and why, with no menu", () => {
    const html = picker({ value: "allowed", held: { kind: "lock", rule: "off" } })
    expect(html).not.toContain("<button")
    expect(wordsOf(html)).toBe("Locked by your workspace Blocked")
  })

  it("shows the floor's rule where its own is looser, and still opens for the stricter ones", () => {
    const html = picker({ value: "allowed", held: { kind: "floor", rule: "ask" } })
    expect(html).toContain('aria-label="Post and reply: Ask first"')
    expect(wordsOf(html)).toBe("At least Ask first Ask first")
    const why = /aria-describedby="([^"]+)"/.exec(html)?.[1]
    expect(html).toContain(`<span id="${why}"`)
  })

  it("has no menu where only the rule it has can be picked", () => {
    expect(picker({ value: "off", held: { kind: "floor", rule: "off" } })).not.toContain("<button")
    expect(picker({ value: "ask", takes: ["ask"] })).not.toContain("<button")
    expect(picker({ value: "allowed", takes: ["ask", "off"] })).toContain("<button")
  })

  it("stays where the keyboard is while it saves", () => {
    const html = picker({ disabled: true })
    expect(html).toContain('aria-disabled="true"')
    expect(html).not.toMatch(/<button[^>]* disabled/)
  })

  it("sets all where the rules differ, and says so to someone who can't", () => {
    expect(picker({ value: null })).toContain('aria-label="Post and reply: Set all"')
    expect(wordsOf(picker({ value: null, readOnly: true }))).toBe("Different rules")
  })
})

describe("a row with a rule", () => {
  it("says what it is, what differs, the rule it had, and the rule", () => {
    expect(wordsOf(row({ note: "1 tool differs", was: "ask" }))).toBe("Post and reply 1 tool differs was Ask first Always allow")
  })

  it("says who changed it in the bar beside it", () => {
    expect(row({ changed: "Changed by Riley Moore, 9:24 AM" })).toContain('role="img" aria-label="Changed by Riley Moore, 9:24 AM"')
    expect(row()).not.toContain('data-slot="changed-bar"')
  })

  it("can be pointed at, beside the rule's own button", () => {
    const html = row({ onPoint: nothing, pointed: true })
    expect(html).toContain('data-slot="pointable-button" aria-pressed="true" aria-label="Post and reply"')
    expect(html.match(/<button/g)).toHaveLength(2)
    expect(row()).not.toContain('data-slot="pointable"')
  })
})
