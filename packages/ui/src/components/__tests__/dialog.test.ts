import { createElement, type ReactElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { WINDOW, WINDOW_FOOT } from "@otterflo/ui/lib/window-look"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogFooter } from "../alert-dialog"
import { Button } from "../button"
import { DialogFooter } from "../dialog"

const sizes = (element: ReactElement) => [...renderToStaticMarkup(element).matchAll(/data-size="([\w-]+)"/g)].map(([, size]) => size)

describe("the buttons at the end of a window", () => {
  it("are a page's size without saying so, in a dialog and in a question", () => {
    expect(sizes(createElement(DialogFooter, null, createElement(Button, { variant: "outline" }, "Cancel"), createElement(Button, null, "Share")))).toEqual(["page", "page"])
    const question = createElement(AlertDialog, null, createElement(AlertDialogFooter, null, createElement(AlertDialogCancel, null, "Cancel"), createElement(AlertDialogAction, null, "Delete")))
    expect(sizes(question)).toEqual(["page", "page"])
  })

  it("keep a size they do say, and don't change the ones elsewhere", () => {
    expect(sizes(createElement(DialogFooter, null, createElement(Button, { size: "sm" }, "Copy")))).toEqual(["sm"])
    expect(sizes(createElement(Button, null, "Add"))).toEqual(["default"])
  })

  it("lie over the window's own padding, so that nothing shows under them while the rest scrolls", () => {
    const side = (/ px-(\d+)/.exec(WINDOW) ?? [])[1]
    const below = (/ pb-(\d+)/.exec(WINDOW) ?? [])[1]
    expect(side && below).toBeTruthy()
    for (const each of [`-mx-${side}`, `px-${side}`, `-mb-${below}`, `pb-${below}`, `-bottom-${below}`]) expect(WINDOW_FOOT.split(" ")).toContain(each)
  })
})

describe("a button with a shortcut", () => {
  it("is drawn the same way while it is busy, so that it keeps the keyboard when a save is refused", () => {
    const wrapped = (props: object) => /data-slot="tooltip-trigger"|data-base-ui-tooltip-trigger/.test(renderToStaticMarkup(createElement(Button, { shortcut: "mod+enter", ...props }, "Save")))
    expect(wrapped({})).toBe(true)
    expect(wrapped({ loading: true })).toBe(true)
    expect(wrapped({ disabled: true })).toBe(true)
  })
})
