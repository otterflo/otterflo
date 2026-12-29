import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { SEA_SIZES } from "@otterflo/ui/lib/halftone-sea"
import { WorkingDots } from "../working-dots"

const draw = (props: Parameters<typeof WorkingDots>[0] = {}) => renderToStaticMarkup(createElement(WorkingDots, props))

describe("the dots of an agent at work", () => {
  it("are the halftone sea, at a row's size or a title's", () => {
    expect(draw()).toContain('data-slot="halftone-sea" data-state="working" data-size="dots"')
    expect(draw()).toContain(`width:${SEA_SIZES.dots.width}px;height:${SEA_SIZES.dots.height}px`)
    expect(draw({ size: 20 })).toContain('data-size="dots-lg"')
    expect(draw({ size: 20 })).toContain("width:20px;height:17px")
  })

  it("say so to a screen reader, unless the words beside them do", () => {
    expect(draw()).toContain('role="img" aria-label="An agent is working"')
    expect(draw({ label: "Otterflo is writing this" })).toContain('aria-label="Otterflo is writing this"')
    expect(draw({ label: "" })).toContain('aria-hidden="true"')
    expect(draw({ label: "" })).not.toContain("aria-label")
  })
})
