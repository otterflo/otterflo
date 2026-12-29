import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { AgentAvatar } from "../agent-avatar"

const draw = (props: ComponentProps<typeof AgentAvatar> = {}) => renderToStaticMarkup(createElement(AgentAvatar, props))

describe("an agent's picture", () => {
  it("is the otter's face for Otterflo's own agent, and one plain face for every other", () => {
    expect(draw({ agent: { id: "otterflo" } })).toContain('data-slot="otter-face"')
    for (const agent of [{ id: "codex" }, { id: "from-a-newer-server" }, { id: null }, null, undefined]) {
      const html = draw({ agent })
      expect(html).toContain('data-slot="color-icon" data-name="agent"')
      expect(html).not.toContain("otter-face")
    }
  })

  it("has the same size, classes and name either way", () => {
    for (const id of ["otterflo", "codex"]) {
      const html = draw({ agent: { id }, size: 24, muted: true, label: "Working", className: "mt-px" })
      expect(html).toContain('style="width:24px;height:24px"')
      expect(html).toContain("opacity-60 grayscale mt-px")
      expect(html).toContain('role="img" aria-label="Working"')
      // What a pill or a row looks for, to give the picture its room.
      expect(html).toContain('data-agent-avatar=""')
      expect(draw({ agent: { id } })).toContain('aria-hidden="true"')
      expect(draw({ agent: { id } })).toContain('style="width:20px;height:20px"')
    }
  })
})
