import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { FileName, splitName } from "../file-name"
import { OpenRow } from "../open-row"
import { PanelRow } from "../panel-row"

const words = (html: string) => html.replace(/<[^>]+>/g, "")

describe("a file's name with too little room", () => {
  it("gives way in its middle: its end says which file it is", () => {
    expect(splitName("customer-list-row-10.tsx")).toEqual(["customer-list", "-row-10.tsx"])
    expect(words(renderToStaticMarkup(createElement(FileName, { name: "customer-list-row-10.tsx" })))).toBe("customer-list-row-10.tsx")
  })

  it("stays whole when it is short, and never loses half a letter", () => {
    expect(splitName("rate-limit.ts")).toEqual(["rate-limit.ts", ""])
    const [start, end] = splitName("🦦🦦🦦🦦🦦🦦🦦🦦🦦🦦🦦🦦🦦🦦🦦🦦🦦🦦")
    expect([...start, ...end].every((letter) => letter === "🦦")).toBe(true)
  })

  it("is heard as one name in a row", () => {
    const panel = renderToStaticMarkup(createElement(PanelRow, { label: "customer-list-row-10.tsx", file: true, onClick: () => undefined }))
    expect(panel).toMatch(/<button[^>]*aria-label="customer-list-row-10.tsx"/)
    const page = renderToStaticMarkup(createElement(OpenRow, { title: "customer-list-row-10.tsx", file: true, open: false, onToggle: () => undefined }))
    expect(page).toMatch(/<button[^>]*aria-label="customer-list-row-10.tsx"/)
    expect(renderToStaticMarkup(createElement(OpenRow, { title: "The list loads 50 customers at a time", open: false, onToggle: () => undefined }))).not.toContain("aria-label")
  })
})
