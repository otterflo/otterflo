import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { KanbanIcon, LeftToRightListBulletIcon } from "@otterflo/ui/lib/icons"
import { Segmented } from "../segmented"

type Item = Parameters<typeof Segmented<"board" | "list">>[0]["items"][number]
const BOARD: Item = { value: "board", label: "Board", icon: KanbanIcon }
const LIST: Item = { value: "list", label: "List", icon: LeftToRightListBulletIcon }

const draw = (items: readonly Item[], value: "board" | "list" = "board") =>
  renderToStaticMarkup(createElement(Segmented<"board" | "list">, { label: "View", value, onChange: () => {}, items }))
const items = (html: string) => [...html.matchAll(/<span [^>]*data-slot="segmented-item"[^>]*>/g)].map(([tag]) => tag)

describe("two to four ways to see one thing", () => {
  it("is a group with a name, where one is picked", () => {
    const html = draw([BOARD, LIST], "list")
    expect(html).toMatch(/^<div [^>]*role="radiogroup"/)
    expect(html).toContain('aria-label="View"')
    expect(items(html).map((tag) => /role="radio" aria-checked="(\w+)"/.exec(tag)?.[1] ?? /aria-checked="(\w+)"/.exec(tag)?.[1])).toEqual(["false", "true"])
  })

  it("looks the same picked or not but for colors, so nothing moves", () => {
    const [board, list] = items(draw([BOARD, LIST]))
    const classes = (tag: string) => /class="([^"]*)"/.exec(tag)![1]!.split(" ")
    expect(classes(board!)).toEqual(classes(list!))
    const picked = classes(board!).filter((name) => /(^|:)data-checked:/.test(name))
    expect(picked.length).toBeGreaterThan(0)
    for (const name of picked) expect(name).toMatch(/:(bg-|text-foreground$|shadow-)/)
  })

  it("can do without its words in a full header only when every item has an icon", () => {
    const words = "in-data-[tight~=views]:sr-only"
    expect(draw([BOARD, LIST]).split(words)).toHaveLength(3)
    expect(draw([BOARD, { value: "list", label: "List" }])).not.toContain(words)
  })

  it("turns off one item by itself", () => {
    const [board, list] = items(draw([BOARD, { ...LIST, disabled: true }]))
    expect(board).not.toContain("data-disabled=")
    expect(list).toContain("data-disabled=")
  })
})
