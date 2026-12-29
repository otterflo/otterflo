import { createElement, type PointerEvent, type ReactElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { UserMultipleIcon } from "@otterflo/ui/lib/icons"
import { ChoiceButton } from "../choice-button"

describe("the button that says what is chosen", () => {
  it("shows the choice between its icon and a chevron", () => {
    const html = renderToStaticMarkup(createElement(ChoiceButton, { icon: UserMultipleIcon }, "Everyone"))
    expect(html).toMatch(/^<button type="button" data-slot="choice-button"/)
    expect(html.match(/<svg/g)).toHaveLength(2)
    expect(html.indexOf("<svg")).toBeLessThan(html.indexOf("Everyone"))
    expect(html.lastIndexOf("<svg")).toBeGreaterThan(html.indexOf("Everyone"))
  })

  it("takes what the menu it opens gives it", () => {
    const html = renderToStaticMarkup(createElement(ChoiceButton, { "aria-expanded": true, "aria-haspopup": "menu", id: "who" }, "Everyone"))
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('id="who"')
  })

  it("says which look it has, also when a menu's trigger takes its slot, so a header can tell", () => {
    const html = renderToStaticMarkup(createElement(ChoiceButton, { variant: "ghost", ...{ "data-slot": "dropdown-menu-trigger" } }, "Newest first"))
    expect(html).toContain('data-slot="dropdown-menu-trigger"')
    expect(html).toContain('data-variant="ghost"')
    expect(html).not.toMatch(/class="[^"]*(^| )bg-chip/)
    expect(renderToStaticMarkup(createElement(ChoiceButton, null, "Everyone"))).toContain('data-variant="default"')
  })

  it("keeps the tooltip of a cut choice beside a menu's own handler", () => {
    const opens = vi.fn()
    const button = ChoiceButton({ onPointerEnter: opens, children: "Everyone" }) as ReactElement<{ onPointerEnter: (event: PointerEvent<HTMLButtonElement>) => void }>
    const currentTarget = {
      title: "",
      matches: () => false,
      querySelectorAll: () => [{ textContent: "Customer Success and Development", scrollWidth: 220, clientWidth: 120, closest: () => null, querySelector: () => null }],
    }
    button.props.onPointerEnter({ currentTarget } as unknown as PointerEvent<HTMLButtonElement>)
    expect(opens).toHaveBeenCalledOnce()
    expect(currentTarget.title).toBe("Customer Success and Development")
  })
})
