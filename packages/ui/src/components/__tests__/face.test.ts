import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { Face, type FaceAgent } from "../face"

const draw = (props: Partial<Parameters<typeof Face>[0]> = {}) => renderToStaticMarkup(createElement(Face, { name: "Riley Moore", ...props }))

describe("a person's face", () => {
  it("is their initials, and says their name aloud and in a tooltip", () => {
    const html = draw()
    expect(html).toContain('role="img" aria-label="Riley Moore" title="Riley Moore"')
    expect(html).toMatch(/<span [^>]*aria-hidden="true"[^>]*>RM<\/span>/)
  })

  it("says nothing beside the written name", () => {
    const html = draw({ "aria-hidden": true })
    expect(html).toMatch(/^<span [^>]*aria-hidden="true"/)
    expect(html).not.toMatch(/role=|aria-label=|title=/)
  })

  it("shows the initials until the picture is there", () => {
    expect(draw({ picture: "/people/riley.jpg" })).toContain(">RM<")
    expect(draw({ picture: null })).toContain(">RM<")
  })

  it("is 28 across, as small as 20 in a line of text, and 30 in a window's list of people", () => {
    expect(draw()).toMatch(/class="[^"]* size-7"/)
    expect(draw({ size: 20 })).toMatch(/class="[^"]* size-5"/)
    expect(draw({ size: 30 })).toMatch(/class="[^"]* size-\[30px\]"/)
  })
})

describe("an agent's face", () => {
  const Agent = (props: { agent: FaceAgent; "aria-hidden"?: boolean }) => Face({ size: 22, ...props })
  const draw = (agent: FaceAgent, props: { "aria-hidden"?: boolean } = {}) => renderToStaticMarkup(createElement(Agent, { agent, ...props }))

  it("is Otterflo's own, or the one plain face of every other agent, in the place of a person's", () => {
    expect(draw({ harness: "otterflo", name: "Otterflo" })).toMatch(/^<span [^>]*role="img" aria-label="Otterflo" title="Otterflo" [^>]*size-\[22px\].*data-slot="otter-face"/)
    const other = draw({ harness: "codex", name: "Codex" })
    expect(other).toContain('aria-label="Codex" title="Codex"')
    expect(other).toContain('data-slot="color-icon" data-name="agent"')
  })

  it("says nothing beside the written name", () => {
    expect(draw({ harness: "codex", name: "Codex" }, { "aria-hidden": true })).not.toMatch(/role=|aria-label=|title=/)
  })
})

describe("a face without a name", () => {
  it("says so, and isn't a picture nobody can place", () => {
    expect(draw({ name: "  " })).toContain('aria-label="No name"')
  })
})
