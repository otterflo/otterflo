import { act, createElement } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EmptyState } from "../empty-state"
import { tinyPage } from "./tiny-page"

let page: ReturnType<typeof tinyPage>
beforeEach(() => (page = tinyPage()))
afterEach(() => page.leave())

async function draw(onSend = vi.fn()) {
  await page.draw(createElement(EmptyState, { title: "No chats yet", ask: { value: "Which bugs hurt the most?", onSend } }))
  return { onSend, form: page.holder.first("form")!, field: page.holder.first("textarea")! }
}

/** Puts these words into the line, as typing does. */
const type = (field: NonNullable<ReturnType<typeof page.holder.first>>, words: string) => page.does(field, "onChange", { target: { value: words } })

describe("the line to ask in on an empty page", () => {
  it("sends the words that stand in it, or what someone made of them", async () => {
    const { onSend, form, field } = await draw()
    await page.does(form, "onSubmit")
    await type(field, " Only the ones from this week ")
    await page.does(form, "onSubmit")
    expect(onSend.mock.calls).toEqual([["Which bugs hurt the most?"], ["Only the ones from this week"]])
  })

  it("sends nothing once it is emptied", async () => {
    const { onSend, form, field } = await draw()
    await type(field, "")
    await page.does(form, "onSubmit")
    expect(onSend).not.toHaveBeenCalled()
  })

  it("waits for the words to go, and is empty once they went, so they don't go twice", async () => {
    let arrive = () => {}
    const { onSend, form, field } = await draw(vi.fn(() => new Promise<void>((resolve) => (arrive = resolve))))
    await page.does(form, "onSubmit")
    await page.does(form, "onSubmit")
    expect(onSend).toHaveBeenCalledOnce()
    expect(field.value).toBe("Which bugs hurt the most?")
    await act(async () => arrive())
    expect(field.value).toBe("")
    await page.does(form, "onSubmit")
    expect(onSend).toHaveBeenCalledOnce()
    // The next one goes as the first did.
    await type(field, "And which are new?")
    await page.does(form, "onSubmit")
    expect(onSend.mock.calls.at(-1)).toEqual(["And which are new?"])
  })

  it("keeps the words that couldn't go, to send them again", async () => {
    const { onSend, form, field } = await draw(vi.fn(() => Promise.reject(new Error("No connection"))))
    await type(field, "Only mine")
    await page.does(form, "onSubmit")
    expect(field.value).toBe("Only mine")
    await page.does(form, "onSubmit")
    expect(onSend.mock.calls).toEqual([["Only mine"], ["Only mine"]])
  })

  it("picks all of its words for whoever goes into it, and leaves their own as they are", async () => {
    const { form, field } = await draw()
    await page.does(form, "onFocus", { target: field })
    expect(field.select).toHaveBeenCalledOnce()
    await type(field, "Only mine")
    await page.does(form, "onFocus", { target: field })
    expect(field.select).toHaveBeenCalledOnce()
  })

  it("keeps them picked under the click that brings the cursor, and takes the next click as any field does", async () => {
    const { form, field } = await draw()
    const click = () => ({ target: field, preventDefault: vi.fn() })
    const [first, second] = [click(), click()]
    await page.does(form, "onMouseDown", first)
    expect(first.preventDefault).toHaveBeenCalled()
    expect(page.document.activeElement).toBe(field)
    await page.does(form, "onMouseDown", second)
    expect(second.preventDefault).not.toHaveBeenCalled()
  })
})
