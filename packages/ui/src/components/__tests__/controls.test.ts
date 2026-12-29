import { createElement, type ReactElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { Avatar, AvatarFallback } from "../avatar"
import { Badge, badgeVariants } from "../badge"
import { Button, buttonVariants } from "../button"
import { Checkbox } from "../checkbox"
import { Kbd } from "../kbd"
import { RadioCard, RadioGroup, RadioGroupItem } from "../radio-group"
import { Select, SelectTrigger, SelectValue } from "../select"
import { Switch } from "../switch"

const classesOf = (element: ReactElement, slot: string) => {
  const tag = new RegExp(`<[^>]*data-slot="${slot}"[^>]*>`).exec(renderToStaticMarkup(element))?.[0] ?? ""
  return /class="([^"]*)"/.exec(tag)?.[1]?.split(/\s+/) ?? []
}

describe("a control that is off", () => {
  const off = { value: "a", disabled: true }
  const controls: [string, ReactElement][] = [
    ["switch", createElement(Switch, { disabled: true })],
    ["checkbox", createElement(Checkbox, { disabled: true })],
    ["radio-group-item", createElement(RadioGroup, null, createElement(RadioGroupItem, off))],
    ["radio-card", createElement(RadioGroup, null, createElement(RadioCard, off, "Light"))],
  ]

  // These are drawn as a `span`, which is never `:disabled`: they say it with an attribute.
  it.each(controls)("looks off: %s", (slot, element) => {
    expect(renderToStaticMarkup(element)).toContain('aria-disabled="true"')
    const classes = classesOf(element, slot)
    expect(classes).toContain("aria-disabled:opacity-50")
    expect(classes.filter((name) => name.startsWith("disabled:"))).toEqual([])
  })
})

describe("a button", () => {
  const VARIANTS = ["default", "secondary", "outline", "ghost", "destructive", "link"] as const

  it("is as high as its place asks for", () => {
    const heights = { page: "h-9", lg: "h-8", default: "h-7", sm: "h-6" } as const
    for (const [size, height] of Object.entries(heights)) expect(buttonVariants({ size: size as keyof typeof heights }).split(" "), size).toContain(height)
  })

  it("has the same edge whatever it looks like, and its color reaches that edge", () => {
    for (const variant of VARIANTS) {
      const classes = buttonVariants({ variant }).split(" ")
      expect(classes, variant).toContain("border")
      expect(classes, variant).not.toContain("bg-clip-padding")
    }
  })

  it("is semibold only when it is the filled one", () => {
    const weight = (variant: (typeof VARIANTS)[number]) => classesOf(createElement(Button, { variant }, "Save"), "button").filter((name) => /^font-/.test(name))
    expect(weight("default")).toEqual(["font-semibold"])
    for (const variant of VARIANTS.slice(1)) expect(weight(variant), variant).toEqual(["font-medium"])
  })

  it("is grayer while it is pressed than with the pointer on it, and shows the keyboard then too", () => {
    const fill = (state: string) => buttonVariants({ variant: "ghost" }).split(" ").find((name) => name.startsWith(`${state}:bg-`))?.slice(state.length + 1)
    expect(fill("hover")).toBe("bg-accent")
    expect(fill("aria-pressed")).toBe("bg-selected")
    expect(fill("aria-pressed:hover")).toBe("bg-selected-hover")
    expect(fill("aria-pressed:focus-visible")).toBe("bg-selected-hover")
  })
})

describe("a switch", () => {
  it("has a smaller size for menus and dense rows, with the same parts", () => {
    const draw = (size?: "sm") => renderToStaticMarkup(createElement(Switch, { size, "aria-label": "Plan first" }))
    expect(draw()).toContain('data-size="default"')
    expect(draw("sm")).toContain('data-size="sm"')
    expect(draw("sm").replace('data-size="sm"', 'data-size="default"').replace(/id="[^"]*"/g, "")).toBe(draw().replace(/id="[^"]*"/g, ""))
  })
})

describe("a badge", () => {
  it("grows with larger text instead of cutting it", () => {
    for (const size of ["default", "count"] as const) {
      const classes = badgeVariants({ size }).split(" ")
      expect(classes.some((name) => /^min-h-/.test(name)), size).toBe(true)
      expect(classes.filter((name) => /^h-/.test(name)), size).toEqual([])
    }
    expect(classesOf(createElement(Badge, null, "Beta"), "badge")).toContain("min-h-[18px]")
  })
})

describe("the key on a filled button", () => {
  it("takes the button's own text color, whatever the button's color is", () => {
    const classes = classesOf(createElement(Kbd, { keys: "enter", variant: "inverse" }), "kbd")
    expect(classes).toContain("bg-current/18")
    expect(classes.filter((name) => /^text-(?!2xs)/.test(name))).toEqual([])
  })
})

describe("an avatar", () => {
  it("has a line round a photo, and none round initials", () => {
    const classes = classesOf(createElement(Avatar, null, createElement(AvatarFallback, null, "RM")), "avatar")
    expect(classes).toContain("has-[[data-slot=avatar-image]]:after:border")
    expect(classes).not.toContain("after:border")
  })
})

describe("a field to choose in", () => {
  const field = (size?: "sm" | "page" | "lg") =>
    createElement(Select<string>, { value: "view" }, createElement(SelectTrigger, { size }, createElement(SelectValue, null, "Can view")))

  it("is as high as the buttons beside it", () => {
    const heights = { page: "h-9", lg: "h-8", sm: "h-6" } as const
    for (const [size, height] of Object.entries(heights)) {
      expect(renderToStaticMarkup(field(size as keyof typeof heights)), size).toContain(`data-size="${size}"`)
      expect(classesOf(field(size as keyof typeof heights), "select-trigger"), size).toContain(`data-[size=${size}]:${height}`)
    }
    expect(renderToStaticMarkup(field())).toContain('data-size="default"')
  })
})
