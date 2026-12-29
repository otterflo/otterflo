import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import {
  Command,
  CommandFilters,
  CommandHint,
  CommandInput,
  CommandItem,
  CommandList,
  commandKey,
  firstHighlight,
  moveHighlight,
} from "../command"

describe("the palette's keys", () => {
  it("move the highlight with ↑ and ↓ and pick with ↵, from the search field", () => {
    expect(commandKey("ArrowDown", "field")).toBe("next")
    expect(commandKey("ArrowUp", "field")).toBe("previous")
    expect(commandKey("Enter", "field")).toBe("pick")
    // Home and End move the cursor in the field.
    expect(commandKey("Home", "field")).toBeNull()
    expect(commandKey("Home", "palette")).toBe("first")
    expect(commandKey("End", "palette")).toBe("last")
    expect(commandKey("a", "field")).toBeNull()
  })

  it("leave a chip, a menu or a follow-up field its own keys", () => {
    for (const key of ["ArrowDown", "ArrowUp", "Enter", "Home", "End"]) expect(commandKey(key, "elsewhere")).toBeNull()
  })

  it("go round the ends, and start at the first row going down or the last going up", () => {
    expect(moveHighlight(0, "next", 3)).toBe(1)
    expect(moveHighlight(2, "next", 3)).toBe(0)
    expect(moveHighlight(0, "previous", 3)).toBe(2)
    expect(moveHighlight(-1, "next", 3)).toBe(0)
    expect(moveHighlight(-1, "previous", 3)).toBe(2)
    expect(moveHighlight(1, "first", 3)).toBe(0)
    expect(moveHighlight(1, "last", 3)).toBe(2)
    expect(moveHighlight(0, "next", 0)).toBe(-1)
  })

  it("highlight the first row that isn't passive, so ↵ opens the first result under the Ask row", () => {
    expect(firstHighlight([{ value: "search:ask", passive: true }, { value: "file:a" }])).toBe("file:a")
    expect(firstHighlight([{ value: "search:ask" }, { value: "file:a" }])).toBe("search:ask")
    // Nothing else to highlight: the passive row it is.
    expect(firstHighlight([{ value: "search:ask", passive: true }])).toBe("search:ask")
    expect(firstHighlight([])).toBeNull()
  })

  it("highlight nothing by themselves while what was asked for hasn't come, so a fast ↵ picks nothing", () => {
    expect(firstHighlight([{ value: "ask-agent" }], true)).toBeNull()
  })
})

describe("a palette row", () => {
  const render = (props: Record<string, unknown>) =>
    renderToStaticMarkup(
      createElement(Command, null, createElement(CommandList, null, createElement(CommandItem, { value: "file:a", onSelect: () => undefined, ...props }, "Churn model"))),
    )

  it("is one line, or grows for a second line saying where it matched", () => {
    expect(render({})).not.toContain('data-slot="command-item-description"')
    const two = render({ description: "…the churn model for Q4…" })
    expect(two).toContain('data-description=""')
    expect(two).toContain('data-slot="command-item-description"')
    expect(two).toContain("…the churn model for Q4…")
  })

  it("says the folder a thing is in and when it changed, and keeps the time's room where there is none", () => {
    const row = render({ place: { icon: createElement("i"), name: "Marketing" }, time: "8:51 AM" })
    expect(row).toMatch(/data-slot="command-item-place".*Marketing.*data-slot="command-item-time"[^>]*>8:51 AM</)
    expect(render({ place: { name: "Marketing" } })).toMatch(/data-slot="command-item-time"[^>]*><\/span>/)
    // Without a folder's name there is no icon by itself either.
    expect(render({ place: { name: "" } })).not.toContain('data-slot="command-item-place"')
    expect(render({ meta: "Personal" })).not.toContain('data-slot="command-item-time"')
  })

  it("has its own tooltip where it was given one", () => {
    expect(render({ title: "Marketing / Churn / model.md" })).toContain('title="Marketing / Churn / model.md"')
    expect(render({})).not.toContain("title=")
  })

  it("marks a passive row for the highlight to skip", () => {
    expect(render({ passive: true })).toContain('data-passive=""')
    expect(render({})).not.toContain("data-passive")
  })

  it("closes on Esc, as the field's chip says", () => {
    expect(renderToStaticMarkup(createElement(Command, null, createElement(CommandInput, { "aria-label": "Search" })))).toContain(">Esc<")
  })
})

describe("what is around the rows", () => {
  it("draws the signs of two keys apart, and leaves a word of keys whole", () => {
    const keys = (value: string) => renderToStaticMarkup(createElement(CommandHint, { keys: value }, "Ask"))
    expect(keys("⇧↵")).toContain(">⇧ ↵<")
    expect(keys("⌘K")).toContain(">⌘K<")
    expect(keys("Shift ↵")).toContain(">Shift ↵<")
  })

  it("leaves the line under the field to the choices that follow it", () => {
    const html = renderToStaticMarkup(createElement(Command, null, createElement(CommandInput, { "aria-label": "Search" }), createElement(CommandFilters, { "aria-label": "Filters" })))
    expect(html).toContain("has-[+[data-slot=command-filters]]:border-b-0")
    expect(html).toContain('role="toolbar" data-slot="command-filters"')
  })
})
