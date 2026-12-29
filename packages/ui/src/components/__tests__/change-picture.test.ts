import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { ChangePicture, type ChangePictureContent } from "../change-picture"

const picture = (content: ChangePictureContent & { more?: number; pointed?: boolean }) => renderToStaticMarkup(createElement(ChangePicture, content))

/** What someone reads, with [taken out] and {put in}. */
function read(html: string): string {
  return html
    .replace(/<span class="sr-only[^"]*">[^<]*<\/span>/g, "")
    .replace(/<del[^>]*>/g, "[")
    .replace(/<\/del>/g, "]")
    .replace(/<ins[^>]*>/g, "{")
    .replace(/<\/ins>/g, "}")
    .replace(/<[^>]*>/g, "")
    .replace(/&#x27;/g, "'")
}

const words = (before: string, after: string) => read(picture({ kind: "words", before, after }))

describe("the changed words of a line", () => {
  it("keeps what both lines have at their ends, and marks what is between", () => {
    expect(words("Start with the bug", "Start with the customer")).toBe("Start with the [bug] {customer}")
    expect(words("Send it to four customers today", "Send it to nine customers today")).toBe("Send it to [four] {nine} customers today")
    expect(words("Moved to February", "February")).toBe("[Moved to] February")
    expect(words("plan.md", "january-plan.md")).toBe("[plan.md] {january-plan.md}")
  })

  it("marks only what was added at the end of a line, or taken from it", () => {
    expect(words("Your notes are back", "Your notes are back again")).toBe("Your notes are back {again}")
    expect(words("Your notes are back again", "Your notes are back")).toBe("Your notes are back [again]")
    expect(words("notes are back", "Your notes are back")).toBe("{Your} notes are back")
  })

  it("takes other spaces between the words for no difference", () => {
    expect(words("one  two three ", " one two\nthree")).toBe("one two three")
    expect(words("one two\nthree", "one two four")).toBe("one two [three] {four}")
  })

  it("is all new, all gone or as it was, and doesn't use a word twice", () => {
    expect(words("", "Your notes are back")).toBe("{Your notes are back}")
    expect(words("Your notes are back", "")).toBe("[Your notes are back]")
    expect(words("The same", "The same")).toBe("The same")
    // Both ends are "a": it is in the line once before and twice after.
    expect(words("a", "a a")).toBe("a {a}")
  })

  it("takes the parts a caller found, and says aloud which are new", () => {
    const html = picture({ kind: "words", parts: [{ text: "Exports people can schedule " }, { text: "Move to January 18?", mark: "added" }], more: 2 })
    expect(read(html)).toBe("Exports people can schedule {Move to January 18?} 2 more")
    expect(html).toContain("Added: </span>Move to January 18?")
    expect(picture({ kind: "words", before: "bug", after: "" })).toContain("Removed: </span>bug")
  })

  it("says it with a line where high contrast mode paints over the chips", () => {
    const html = picture({ kind: "words", before: "bug", after: "customer" })
    expect(/<del class="([^"]*)"/.exec(html)![1]).toContain("line-through")
    expect(/<ins class="([^"]*)"/.exec(html)![1]).toContain("forced-colors:underline")
  })

  it("has room at its end for a chip that fills its line, which is cut off there otherwise", () => {
    const html = picture({ kind: "words", before: "", after: "Your notes are back" })
    const room = /<p [^>]*class="[^"]*\bpe-\[(\d+)px\]/.exec(html)
    const chip = /<ins class="[^"]*\bpx-\[(\d+)px\]/.exec(html)
    expect(room?.[1]).toBe(chip![1])
  })

  it("keeps the count of what is left out of the six lines that long words are cut to", () => {
    const count = (text: string) => picture({ kind: "words", parts: [{ text, mark: "added" }], more: 3 }).split("3 more")[0]!.split("</p>").length - 1
    expect(count("Short")).toBe(0)
    expect(count("The customer list, the invites and every export people asked for since November 3rd, with who asked and when")).toBe(1)
  })

  it("has no empty chip where only a space came or went, or a caller found nothing", () => {
    const parts = (...parts: { text: string; mark?: "added" | "removed" }[]) => read(picture({ kind: "words", parts }))
    expect(parts({ text: "Note" }, { text: " ", mark: "added" }, { text: "book" })).toBe("Note book")
    expect(parts({ text: "Note" }, { text: " ", mark: "removed" }, { text: "book" })).toBe("Notebook")
    expect(parts({ text: "", mark: "removed" }, { text: "Your notes", mark: "added" }, { text: "" })).toBe("{Your notes}")
  })
})

describe("lines, rows and files", () => {
  const lines = (count: number) => Array.from({ length: count }, (_, index) => ({ text: `Line ${index + 1}`, mark: "added" as const }))

  it("draws five at most, and counts the rest with what the caller left out", () => {
    const html = picture({ kind: "lines", lines: lines(7), more: 9 })
    expect(html.match(/role="listitem"/g)).toHaveLength(5)
    expect(html).toContain("11 more")
    expect(picture({ kind: "lines", lines: lines(5) })).not.toContain("more")
    expect(picture({ kind: "rows", rows: lines(6).map(({ text }) => ({ cells: [text] })) })).toContain("1 more")
    expect(picture({ kind: "files", names: lines(8).map(({ text }) => text) })).toContain("3 more")
  })

  it("shows a sign on a line and says what it means", () => {
    const html = picture({ kind: "lines", lines: [{ text: "New", mark: "added" }, { text: "Gone", mark: "removed" }, { text: "As it was" }] })
    expect(html).toMatch(/aria-hidden="true"[^>]*>\+<\/span><span class="sr-only[^"]*">Added: <\/span>/)
    expect(html).toMatch(/aria-hidden="true"[^>]*>\u2212<\/span><span class="sr-only[^"]*">Removed: <\/span>/)
    expect(html.match(/Added: |Removed: /g)).toHaveLength(2)
  })

  it("is a table for a sheet, with what a cell said and says now", () => {
    const html = picture({ kind: "rows", header: ["Bug", "Hurts"], rows: [{ cells: ["Exports lose notes", { before: "2", after: "4" }] }, { cells: ["Old button", "1"], mark: "removed" }] })
    expect(html.match(/role="columnheader"/g)).toHaveLength(2)
    expect(html.match(/role="cell"/g)).toHaveLength(4)
    expect(read(html)).toBe("BugHurtsExports lose notes[2]{4}\u2212Old button1")
    // A cell that was empty has only what it says now.
    expect(read(picture({ kind: "rows", rows: [{ cells: ["Dates", { before: "", after: "Fixed" }] }] }))).toBe("Dates{Fixed}")
  })

  it("has as many cells in every row, so the columns line up", () => {
    const cells = (content: ChangePictureContent) => picture(content).split('role="row"').slice(1).map((row) => row.split(/role="(?:columnheader|cell)"/).length - 1)
    expect(cells({ kind: "rows", header: ["Bug", "Hurts", "Status"], rows: [{ cells: ["Exports lose notes"] }, { cells: ["Old button", "1", "Fixed"] }] })).toEqual([3, 3, 3])
    expect(cells({ kind: "rows", header: ["Bug"], rows: [{ cells: ["Exports lose notes", { before: "2", after: "4" }] }] })).toEqual([2, 2])
  })

  it("has room for its two first columns at any width", () => {
    const row = /role="row".*?class="(flex h-\[30px\][^"]*)"/.exec(picture({ kind: "rows", rows: [{ cells: ["Exports lose notes", "4"] }] }))![1]!
    const shares = [...row.matchAll(/basis-\[min\(\d+px,(\d+)%\)\]/g)].map((found) => Number(found[1]))
    expect(shares).toHaveLength(2)
    expect(shares[0]! + shares[1]!).toBeLessThanOrEqual(100)
  })

  it("counts a file's lines where they were counted, in signs and in words", () => {
    const html = picture({ kind: "files", names: [{ name: "list.ts", added: 1204, removed: 21 }, { name: "logo.png", added: null, removed: null }, "notes.md"] })
    expect(html).toContain("+1.2K")
    expect(html).toContain("1,204 lines added")
    expect(html).toContain("21 lines removed")
    expect(html.match(/data-slot="tag"/g)).toHaveLength(2)
  })

  it("draws two files of one name, and one without a name", () => {
    const html = picture({ kind: "files", names: ["index.ts", "index.ts", " "] })
    expect(html.match(/role="listitem"/g)).toHaveLength(3)
    expect(html).toContain("Untitled")
  })
})

describe("two pictures", () => {
  const image = (name: string) => createElement("img", { src: `/${name}.png`, alt: "" })

  it("stand beside each other with their names, or one has the whole width", () => {
    const both = picture({ kind: "pair", before: image("a"), after: image("b") })
    expect(both).toMatch(/Before.*After/s)
    expect(both).toContain("height:124px")
    const alone = picture({ kind: "pair", after: image("b"), labels: ["Before", "New"], height: 164, more: 2 })
    expect(alone).not.toContain("Before")
    expect(alone).toContain("New")
    expect(alone).toContain("2 more")
    expect(alone).toContain("height:164px")
  })

  it("have a long name on one line, cut like any other name", () => {
    const html = picture({ kind: "pair", after: image("b"), labels: ["Before", "Friday, December 25, 6:35 PM"] })
    expect(html).toMatch(/<span data-cut="" [^>]*class="[^"]*truncate[^"]*">Friday, December 25, 6:35 PM</)
  })

  it("keep their room while they load", () => {
    const html = picture({ kind: "pair", height: 164 })
    expect(html).toContain("height:164px")
    expect(html).not.toMatch(/Before|After|<img/)
  })
})

describe("a change someone asks about", () => {
  it("has a ring and moves nothing", () => {
    for (const content of [{ kind: "words", before: "", after: "New" }, { kind: "lines", lines: [{ text: "New" }] }, { kind: "pair" }] as const) {
      expect(picture(content)).not.toContain("outline-primary")
      const html = picture({ ...content, pointed: true })
      expect(html).toContain("outline-primary")
      expect(html).toContain("data-pointed")
    }
  })
})
