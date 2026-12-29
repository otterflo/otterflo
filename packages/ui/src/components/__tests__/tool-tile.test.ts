import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { ToolTile } from "../tool-tile"

const draw = (props: Parameters<typeof ToolTile>[0]) => renderToStaticMarkup(createElement(ToolTile, props))

describe("a tool's logo on its tile", () => {
  it("keeps the tile's color in high contrast mode, under a logo that is always white", () => {
    for (const tool of ["github", "postgres", "google-drive"]) {
      const html = draw({ tool })
      expect(html).toContain('fill="#FFFFFF"')
      expect(html).toMatch(/style="[^"]*background-color:#/)
      expect(/class="([^"]*)"/.exec(html)![1]!.split(" "), tool).toContain("forced-color-adjust-none")
    }
  })

  it("is a gray tile in the system's own colors for a tool without a logo here", () => {
    const html = draw({ tool: "quickbooks" })
    expect(html).not.toMatch(/<svg|forced-color-adjust-none/)
    expect(html).toContain('aria-label="quickbooks"')
  })

  it("is named, unless the words beside it say which tool it is", () => {
    expect(draw({ tool: "github" })).toMatch(/role="img" aria-label="GitHub"/)
    expect(draw({ tool: "github", label: "" })).toMatch(/aria-hidden="true"/)
  })
})
