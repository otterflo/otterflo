import { createElement, type ReactElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { AskButton, askable } from "../ask-button"
import { FactList } from "../fact-list"
import { ListRow } from "../list-row"
import { OpenRow } from "../open-row"
import { PageRow } from "../page-row"
import { RowButton } from "../panel-row"
import { SetupRow } from "../setup-row"
import { StateLine } from "../state-line"
import { Steps } from "../steps"
import { Tag } from "../tag"

const link = createElement("a", { href: "/history/1" })
const more = createElement(RowButton, { label: "More" })
const tag = createElement(Tag, { tone: "green", children: "+64" })

const row = (props: Partial<Parameters<typeof ListRow>[0]> = {}) => renderToStaticMarkup(createElement(ListRow, { title: "The customer list opens faster", render: link, ...props }))
const full = { note: ["acme-app", "Riley Moore"], tags: tag, place: { name: "Development" }, time: "8:12 AM" }

/** The words of the elements with these ids, as a screen reader puts them together. */
function described(html: string): string {
  const ids = /aria-describedby="([^"]*)"/.exec(html)?.[1]?.split(" ") ?? []
  return ids
    .map((id) => {
      const start = html.indexOf(`id="${id}"`)
      expect(start).toBeGreaterThan(-1)
      return html.slice(html.indexOf(">", start) + 1).split(/<div data-slot="row-(?:side|buttons|actions)"|<div id="/)[0]!
    })
    .join(" ")
    .replace(/<[^>]*>/g, "")
}

describe("a row on a page", () => {
  it("is one link, named by its title and followed by the rest of the row", () => {
    const html = row(full)
    expect(html.match(/<a /g)).toHaveLength(1)
    expect(/<a [^>]*>(.*?)<\/a>/s.exec(html)![1]).toBe("The customer list opens faster")
    for (const words of ["acme-app, Riley Moore", "+64", "Development", "8:12 AM"]) expect(described(html)).toContain(words)
  })

  it("lays the link over the whole row and keeps its other controls beside it and above it", () => {
    const html = row({ ...full, note: ["acme-app", createElement("a", { key: "chat", href: "/chats/1" }, "Otterflo, for you")], menu: more, onAsk: () => {} })
    expect(/<a [^>]*href="\/history\/1"[^>]*>/.exec(html)![0]).toContain("after:absolute")
    // No link or button in a link or button.
    expect(html).not.toMatch(/<(a|button)[ >](?:(?!<\/\1>).)*<(a|button)[ >]/s)
    for (const slot of ["row-note", "row-buttons"]) expect(new RegExp(`data-slot="${slot}"[^>]*`).exec(html)![0]).toContain("z-10")
  })

  it("puts its buttons over the time, which keeps its room", () => {
    expect(/<div [^>]*data-slot="row-time"[^>]*>/.exec(row({ ...full, menu: more }))![0]).toContain("group-hover/row:opacity-0")
    expect(/<div [^>]*data-slot="row-time"[^>]*>/.exec(row(full))![0]).not.toContain("opacity-0")
    const over = (html: string) => /<div data-slot="row-buttons"[^>]*>/.exec(html)![0].includes("absolute")
    expect(over(row({ ...full, menu: more }))).toBe(true)
    // With nothing else at the end they have a place of their own.
    expect(over(row({ menu: more }))).toBe(false)
  })

  it("has its buttons on the time's own line in a narrow page, where the tags are under it", () => {
    const html = row({ ...full, menu: more, onAsk: () => {} })
    const high = (slot: string, style: string) => new RegExp(`data-slot="${slot}" class="[^"]*@max-\\[560px\\]/page:${style}-(\\d+)`).exec(html)?.[1]
    expect(high("row-buttons", "h")).toBeDefined()
    expect(high("row-buttons", "h")).toBe(high("row-time", "leading"))
    // Beside what is read with the title, and not in it: every box opened there is closed again.
    const side = html.slice(html.indexOf('data-slot="row-side"'), html.lastIndexOf("<div", html.indexOf('data-slot="row-buttons"')))
    expect(side.split("</div>")).toHaveLength(side.split("<div").length + 1)
  })

  it("leaves the words the room of its own buttons beside a chat, until they show", () => {
    const actions = (html: string) => /data-slot="row-actions" class="([^"]*)"/.exec(html)![1]!
    expect(actions(renderToStaticMarkup(createElement(PageRow, { title: "Pricing", actions: "Ask" })))).toMatch(/@max-\[860px\]\/page:\S*not\(:hover,:has\(:focus-visible\)\)\S*:w-0/)
  })

  it("never cuts a fact that says it stays whole, such as a task's number", () => {
    const html = row({ ...full, note: ["Blake Parker", createElement("span", { "data-whole": "" }, "DEV-52"), "January release"] })
    expect(/<span[^>]*class="([^"]*)"[^>]*><span data-whole="">DEV-52/.exec(html)?.[1]).toContain("has-[&gt;[data-whole]]:shrink-0")
  })

  it("gives every time the same room, so that tags and folders line up from row to row", () => {
    const room = (time: string) => Number(/data-slot="row-time" class="min-w-\[(\d+)px\]/.exec(row({ ...full, time }))?.[1])
    // The longest there is, "Wed 10:44 AM", is 82.8 wide in Inter at 12.
    expect(room("Wed 10:44 AM")).toBeGreaterThanOrEqual(83)
    expect(room("4m")).toBe(room("Wed 10:44 AM"))
  })

  it("keeps that room for its buttons when it has no time, so that its folder stands under the others", () => {
    const end = (props: Partial<Parameters<typeof ListRow>[0]>) => /<div data-slot="row-time"[^>]*>/.exec(row({ ...full, ...props }))?.[0]
    const without = end({ time: undefined, menu: more })
    expect(without).toBe(end({ menu: more }))
    // Under 560 it is the line over the tags, also with nothing in it.
    expect(without).toContain("@max-[560px]/page:h-5")
    expect(/<div data-slot="row-buttons"[^>]*>/.exec(row({ ...full, time: undefined, menu: more }))![0]).toContain("absolute")
    // With no buttons either there is nothing to keep it for.
    expect(end({ time: undefined })).toBeUndefined()
  })

  it("keeps room for its buttons where a short time is, and takes none without them", () => {
    const least = (props: Partial<Parameters<typeof ListRow>[0]>) => {
      const time = /data-slot="row-time" class="([^"]*)"/.exec(row({ ...full, time: "4m", ...props }))![1]!
      return Number(/@max-\[560px\]\/page:min-w-\[(\d+)px\]/.exec(time)?.[1] ?? 0)
    }
    // "Ask about this" and ···, 24 each and 2 apart.
    expect(least({ menu: more, onAsk: () => {} })).toBeGreaterThanOrEqual(24 + 2 + 24)
    expect(least({})).toBe(0)
  })

  it("leaves a link, a button and a tag with a tooltip at its right to work by themselves", () => {
    const side = /<div [^>]*data-slot="row-side"[^>]*>/.exec(row({ ...full, tags: createElement("a", { href: "/pull/42" }, "#42") }))![0]
    const over = /\[&amp;_:is\(([^)]*)\)\]:z-10/.exec(side)![1]!.split(",")
    expect(over).toEqual(expect.arrayContaining(["a", "button", "[title]", "[data-slot=tooltip-trigger]"]))
    expect(side).toContain(`:is(${over.join(",")})]:relative`)
  })

  it("is marked in the same way under the pointer, with the keyboard on it and while a menu of it is open, by a right click too", () => {
    const box = /<div [^>]*data-slot="list-row"[^>]*>/.exec(row({ ...full, menu: more }))![0]
    for (const when of ["hover:", "has-[:focus-visible]:", "has-[[data-popup-open]]:", "data-popup-open:"]) {
      expect(box).toContain(`${when}[--row:var(--accent)]`)
      // A gray tag would be as gray as that.
      expect(box).toContain(`${when}[--chip:var(--secondary-hover)]`)
    }
  })

  it("says that an agent is working where the picture was", () => {
    const html = row({ ...full, picture: createElement("i", null, "RM"), working: "Otterflo is writing this" })
    expect(html).not.toContain("RM")
    expect(html).toContain('aria-label="Otterflo is writing this"')
    expect(/aria-describedby="([^"]*)"/.exec(html)![1]!.split(" ")).toHaveLength(3)
    // A picture says nothing the words beside it don't.
    expect(/aria-describedby="([^"]*)"/.exec(row({ ...full, picture: "RM" }))![1]!.split(" ")).toHaveLength(2)
  })

  it("has no dot and no second line for facts that aren't there", () => {
    expect(row({ note: ["acme-app", null, undefined, false, " "] })).not.toContain("rounded-full")
    expect(row({ note: [null, ""] })).not.toContain('data-slot="row-note"')
    expect(row({ note: "Running the tests, 88 of 212" })).toContain(">Running the tests, 88 of 212</span>")
  })

  it("cuts the first fact before the others, and calls a thing without a name Untitled", () => {
    const facts = [...row(full).matchAll(/class="([^"]*)">(acme-app|Riley Moore)</g)].map(([, style]) => style!.includes("shrink-[9999]"))
    expect(facts).toEqual([true, false])
    expect(/<a [^>]*>(.*?)<\/a>/s.exec(row({ title: " " }))![1]).toBe("Untitled")
  })

  it("has the dot as close after a short fact as after a long one", () => {
    const least = /class="[^"]*\bmin-w-(\d+)\b[^"]*">File</.exec(row({ note: ["File", "Riley Moore"] }))![1]
    // "File" is 20 wide, and a letter with its dots 17.
    expect(Number(least) * 4).toBe(20)
  })

  it("gives way in a narrow page: the folder's name, never a tag or the time", () => {
    const html = row(full)
    expect(/<span [^>]*class="([^"]*)">Development</.exec(html)![1]).toContain("@max-[700px]/page:sr-only")
    expect(/<div data-slot="row-time" class="([^"]*)"/.exec(html)![1]).not.toMatch(/sr-only|hidden|truncate/)
  })

  it("only says what it is when it leads nowhere", () => {
    const html = row({ render: undefined })
    expect(html).not.toMatch(/<(a|button)[ >]|aria-describedby|hover:/)
    expect(row({ render: undefined, onClick: () => {} })).toMatch(/<button type="button"[^>]*>The customer list opens faster<\/button>/)
  })

  it("gives `aria-*` to the link and everything else to its box", () => {
    const html = row({ "aria-current": "page", id: "change-1", className: "border-b-0" })
    expect(/<a [^>]*>/.exec(html)![0]).toContain('aria-current="page"')
    expect(html.slice(0, html.indexOf(">"))).toMatch(/id="change-1"/)
    expect(html.slice(0, html.indexOf(">"))).not.toMatch(/aria-current|border-b /)
  })

  it("has a ring when it is pointed at, and nothing else changes", () => {
    const ring = /<span aria-hidden="true" data-slot="row-ring"[^>]*><\/span>/
    expect(row({ pointed: true })).toMatch(ring)
    expect(row({ pointed: true }).replace(ring, "").replace(' data-pointed=""', "")).toBe(row())
  })
})

describe("a row that opens in place", () => {
  const open = (props: Partial<Parameters<typeof OpenRow>[0]> = {}) =>
    renderToStaticMarkup(createElement(OpenRow, { title: "Loads 50 customers at a time", note: "customer-list.tsx", tags: tag, open: false, onToggle: () => {}, children: "its lines", ...props }))

  it("is one button that says whether it is open, and holds nothing until it is", () => {
    expect(open()).toMatch(/<button type="button"[^>]*aria-expanded="false"/)
    expect(open()).not.toContain("its lines")
    const html = open({ open: true })
    expect(html).toMatch(/<button type="button"[^>]*aria-expanded="true"/)
    const holds = /aria-controls="([^"]*)"/.exec(html)![1]!
    expect(html).toContain(`<div id="${holds}" data-slot="open-row-content"`)
    expect(html).toContain("its lines")
  })

  it("puts the ring round what it holds too", () => {
    const html = open({ open: true, pointed: true })
    expect(html.match(/data-slot="row-ring"/g)).toHaveLength(1)
    expect(html.indexOf('data-slot="row-ring"')).toBeGreaterThan(html.indexOf("its lines"))
  })

  it("has a button of its own to ask about it, which doesn't open it", () => {
    const html = open({ onAsk: () => {} })
    expect(html).toMatch(/<button[^>]*aria-label="Ask about this"/)
    expect(html).not.toMatch(/<button[ >](?:(?!<\/button>).)*<button[ >]/s)
  })
})

describe("a line that says how something went", () => {
  const line = (props: Partial<Parameters<typeof StateLine>[0]> = {}) => renderToStaticMarkup(createElement(StateLine, { mark: "ok", text: "All 6 checks passed", ...props }))

  it("has another sign and another word for each mark, not only another color", () => {
    const signs = (["ok", "fail", "running", "quiet"] as const).map((mark) => /<svg.*?<\/svg>/s.exec(line({ mark }))![0].replace(/class="[^"]*"/g, ""))
    expect(new Set(signs).size).toBe(4)
    expect(line({ mark: "ok" })).toContain(">Done<")
    expect(line({ mark: "fail" })).toContain(">Failed<")
    expect(line({ mark: "running" })).toContain(">Running<")
  })

  it("shows the icon of the thing a quiet line is about, and never in place of how something went", () => {
    const icon = createElement("i", { "data-thing": "" })
    expect(line({ mark: "quiet", icon })).toContain("data-thing")
    expect(line({ mark: "quiet", icon })).not.toContain("<svg")
    expect(line({ mark: "fail", icon })).not.toContain("data-thing")
  })

  it("isn't the halftone while a check runs", () => {
    expect(line({ mark: "running" })).not.toContain("<canvas")
  })

  it("gives `aria-*` to its button and everything else to its box, as every row does", () => {
    const html = line({ onToggle: () => {}, id: "checks", className: "mt-2", style: { opacity: 0.5 }, "aria-label": "Checks, all passed" })
    for (const given of ['id="checks"', 'class="mt-2"', 'style="opacity:0.5"']) {
      expect(html.slice(0, html.indexOf(">"))).toContain(given)
      expect(html.split(given)).toHaveLength(2)
    }
    expect(/<button [^>]*>/.exec(html)![0]).toContain('aria-label="Checks, all passed"')
  })

  it("is a button only when there is something behind it", () => {
    expect(line({ time: "8:19 AM" })).not.toContain("<button")
    const html = line({ onToggle: () => {}, open: true, time: "8:19 AM", children: "each check" })
    expect(html).toMatch(/<button type="button"[^>]*aria-expanded="true"[^>]*>All 6 checks passed<\/button>/)
    expect(html).toContain("each check")
    expect(described(html)).toContain("Done")
    expect(line({ onToggle: () => {}, children: "each check" })).not.toContain("each check")
  })

  it("leads to the thing it is about, with tags before its time", () => {
    const html = line({ mark: "quiet", text: "From ACME-142", tags: "In review", time: "8:19 AM", render: createElement("a", { href: "/task" }) })
    expect(html).toMatch(/<a [^>]*href="\/task"[^>]*>From ACME-142<\/a>/)
    expect(html).not.toContain("aria-expanded")
    expect(html.indexOf("In review")).toBeLessThan(html.indexOf("8:19 AM"))
    expect(line({ text: "From a chat", onClick: () => {} })).toMatch(/<button type="button"[^>]*>From a chat<\/button>/)
  })
})

describe("every row of a page under a finger", () => {
  const line = { open: false, onToggle: () => {} }
  const rows: Record<string, ReactElement> = {
    "a thing": createElement(ListRow, { ...full, title: "Weekly report", render: link }),
    "a thing in a loose list": createElement(ListRow, { ...full, title: "Weekly report", render: link, divided: false }),
    "a thing that opens in place": createElement(OpenRow, { ...line, title: "Weekly report" }),
    "one line": createElement(StateLine, { ...line, mark: "ok", text: "Weekly report" }),
    "a thing left to do": createElement(SetupRow, { done: false, title: "Weekly report", render: link }),
  }

  it.each(Object.keys(rows))("%s is 44 high at least, and never lower than under a mouse", (name) => {
    const styles = /class="(group\/row [^"]*)"/.exec(renderToStaticMarkup(rows[name]!))![1]!.split(" ")
    const high = (start: string) => {
      const found = styles.filter((style) => style.startsWith(start)).map((style) => style.slice(start.length))
      expect(found).toHaveLength(1)
      return found[0]!.startsWith("[") ? parseInt(found[0]!.slice(1)) : Number(found[0]) * 4
    }
    expect(high("pointer-coarse:min-h-")).toBe(Math.max(44, high("min-h-")))
  })
})

describe("what an agent did", () => {
  const steps = (items: Parameters<typeof Steps>[0]["items"], more?: string) => renderToStaticMarkup(createElement(Steps, { items, more }))

  it("lists each step, what it does now and what didn't work", () => {
    const html = steps([{ text: "Read bugs" }, { text: "Ran the tests", note: "Exit code 1", state: "failed" }, { text: "Running them again", state: "running" }], "See every step")
    expect(html.match(/<li/g)).toHaveLength(4)
    expect(html).toMatch(/data-state="failed".*?Failed/s)
    expect(/<li[^>]*aria-current="step"[^>]*>.*?<\/li>/s.exec(html)![0]).toMatch(/<canvas.*Running them again/s)
    expect(html).toContain("See every step")
  })

  it("has no last line of its own", () => {
    expect(steps([{ text: "Read bugs" }]).match(/<li/g)).toHaveLength(1)
  })
})

describe("names and values", () => {
  it("leaves out what has no value, but not a zero", () => {
    const html = renderToStaticMarkup(
      createElement(FactList, {
        rows: [
          { label: "To", value: "alex@tidewell.example" },
          { label: "Attached", value: "" },
          { label: "Copy to", value: null },
          { label: "Sent before", value: 0 },
        ],
      })
    )
    expect(html.match(/<dt/g)).toHaveLength(2)
    expect(html).toContain("Sent before")
    expect(html).not.toMatch(/Attached|Copy to/)
  })
})

describe("the button to ask about a thing", () => {
  it("is named, and hangs on the thing it lies on", () => {
    const html = renderToStaticMarkup(createElement(AskButton, { onAsk: () => {} }))
    expect(html).toMatch(/aria-label="Ask about this" title="Ask about this"/)
    expect(html).toContain("opacity-(--ask,1)")
    expect(askable).toContain("hover:[--ask:1]")
    expect(renderToStaticMarkup(createElement(AskButton, { onAsk: () => {}, label: "Ask about the second rule" }))).toContain('aria-label="Ask about the second rule"')
  })

  it("takes a tap wherever it shows: in a row always, and on a thing that hides it from fingers never", () => {
    const html = renderToStaticMarkup(createElement(OpenRow, { title: "The customer list opens faster", open: false, onToggle: () => {}, onAsk: () => {} }))
    expect(/<button [^>]*data-slot="ask-button"[^>]*>/.exec(html)![0]).not.toMatch(/pointer-coarse:\S*pointer-events-none/)
    expect(askable).toMatch(/pointer-coarse:\S*\[data-slot=ask-button\]\]:pointer-events-none/)
  })
})
