import { createElement } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DropRow } from "../drop-row"
import { tinyPage } from "./tiny-page"

let page: ReturnType<typeof tinyPage>
beforeEach(() => (page = tinyPage()))
afterEach(() => page.leave())

const roadmap = { name: "roadmap.md" }

/** Something dragged over the row. The app's own rows bring a type of their own, files from the computer are "Files". */
const dragged = (types: string[], files: object[] = []) => ({ dataTransfer: { types, files, dropEffect: "none" }, relatedTarget: null, preventDefault: vi.fn(), stopPropagation: vi.fn() })

async function draw() {
  const onFiles = vi.fn()
  await page.draw(createElement(DropRow, { label: "Drop files here", onFiles }))
  return { onFiles, row: page.holder.first("button")!, input: page.holder.first("input")! }
}

describe("files dropped on the place for them", () => {
  it("are given on, and to nobody around it", async () => {
    const { onFiles, row } = await draw()
    const drop = dragged(["Files"], [roadmap])
    await page.does(row, "onDragEnter", drop)
    expect(row.hasAttribute("data-over")).toBe(true)
    await page.does(row, "onDrop", drop)
    expect(onFiles.mock.calls).toEqual([[[roadmap]]])
    expect(drop.preventDefault).toHaveBeenCalled()
    expect(drop.stopPropagation).toHaveBeenCalled()
    expect(row.hasAttribute("data-over")).toBe(false)
  })

  it("aren't mixed up with a row of the app that is being moved", async () => {
    const { onFiles, row } = await draw()
    const move = dragged(["application/x-row"])
    await page.does(row, "onDragEnter", move)
    await page.does(row, "onDrop", move)
    expect(row.hasAttribute("data-over")).toBe(false)
    expect(onFiles).not.toHaveBeenCalled()
    // What is around it still gets that drop.
    expect(move.stopPropagation).not.toHaveBeenCalled()
  })

  it("can be chosen with a click instead, the same one twice", async () => {
    const { onFiles, row, input } = await draw()
    await page.does(row, "onClick")
    expect(input.click).toHaveBeenCalledOnce()
    const chosen = Object.assign(input, { files: [roadmap], value: "roadmap.md" })
    await page.does(chosen, "onChange")
    expect(onFiles.mock.calls).toEqual([[[roadmap]]])
    // Else a browser says nothing when the same file is chosen again.
    expect(input.value).toBe("")
  })
})
