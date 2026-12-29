"use client"

import * as React from "react"
import { cn } from "cn"

import { pointedRing } from "@otterflo/ui/components/pointed"
import { Tag } from "@otterflo/ui/components/tag"
import { CUT, ONE_LINE, showCutText } from "@otterflo/ui/lib/cut-text"
import { lineCount, linesSaid } from "@otterflo/ui/lib/line-count"
import { thingName } from "@otterflo/ui/lib/thing-name"

type ChangeMark = "added" | "removed"

/** Some words of a line: as they were, new, or taken out. */
type ChangedWords = { text: string; mark?: ChangeMark }

/** A line of a page or of code. */
type ChangedLine = {
  text: string
  mark?: ChangeMark
  /** A heading of the page, in semibold. */
  heading?: boolean
}

/** A cell of a sheet, or what it said and says now. */
type ChangedCell = string | { before: string; after: string }

type ChangedRow = { cells: readonly ChangedCell[]; mark?: ChangeMark }

/** A file, with its lines where they were counted. */
type ChangedFile = { name: string; added?: number | null; removed?: number | null }

/** What there is to see of a change, small. Plain data: whoever makes it reads the files. */
type ChangePictureContent =
  /** The words of one line, in order. */
  | { kind: "words"; parts: readonly ChangedWords[] }
  /** The same from the whole line, twice: what both have at their ends stays, and what is between was taken out and put in. */
  | { kind: "words"; before: string; after: string }
  /** `code` keeps every space, in the code font. */
  | { kind: "lines"; lines: readonly ChangedLine[]; code?: boolean }
  | { kind: "rows"; rows: readonly ChangedRow[]; header?: readonly string[] }
  /** Pictures: an `<img>`, a drawn artboard. Alone one has the whole width, and with neither it is an empty box as high, for while they load. */
  | { kind: "pair"; before?: React.ReactNode; after?: React.ReactNode; height?: 124 | 164; labels?: readonly [before: string, after: string] }
  | { kind: "files"; names: readonly (string | ChangedFile)[] }

/** It is a glance, so what is over this is counted and not drawn. */
const MOST = 5

const SIGN = { added: "+", removed: "\u2212" } as const
const SAID = { added: "Added: ", removed: "Removed: " } as const

/** High contrast mode paints over the chips, so there what is new is underlined, as what is gone is struck through. */
const CHIP = {
  added: "bg-tag-green text-tag-green-foreground no-underline forced-colors:underline",
  removed: "bg-tag-red text-tag-red-foreground line-through",
} as const

/** The color of a whole line, of its sign, and of the hairline between two of them. */
const GROUND = {
  added: "[--ground:var(--diff-added)] [--sign:var(--tag-green-foreground)]",
  removed: "[--ground:var(--diff-removed)] [--sign:var(--tag-red-foreground)]",
} as const

/** Heard, and not in what someone copies. */
const Said = ({ mark }: { mark?: ChangeMark }) => (mark ? <span className="sr-only select-none">{SAID[mark]}</span> : null)

/** The words of a line, without the spaces between them: those are no difference. */
const wordsOf = (line: string): readonly string[] => line.match(/\S+/g) ?? []

function wordsBetween(before: string, after: string): ChangedWords[] {
  const [was, now] = [wordsOf(before), wordsOf(after)]
  const most = Math.min(was.length, now.length)
  let start = 0
  while (start < most && was[start] === now[start]) start++
  let end = 0
  while (end < most - start && was[was.length - 1 - end] === now[now.length - 1 - end]) end++
  // The space behind each part is what sets it apart from the next one.
  const said = (words: readonly string[]) => `${words.join(" ")} `
  const parts: ChangedWords[] = [
    { text: said(now.slice(0, start)) },
    { text: said(was.slice(start, was.length - end)), mark: "removed" },
    { text: said(now.slice(start, now.length - end)), mark: "added" },
    { text: said(now.slice(now.length - end)) },
  ]
  return parts.filter(({ text }) => text.trim() !== "")
}

/** One line of words with a chip on each that changed. It wraps, and a long chip goes on in the next line. */
function Words({ parts: given, more }: { parts: readonly ChangedWords[]; more: number }) {
  // Nothing to put on a chip where only a space came or went: a new one is a space, and one that went is gone.
  const parts = given.flatMap((part): ChangedWords[] => (part.text.trim() ? [part] : part.text && part.mark !== "removed" ? [{ text: part.text }] : []))
  // Six lines at most, and what is cut there would take the count with it, so long words have it under them.
  const long = parts.reduce((sum, { text }) => sum + text.length, 0) > 100
  const words = (
    // A chip that fills its line stands past the words by its own padding, which the cut to six lines would take.
    <p dir="auto" className="-my-0.5 line-clamp-6 pe-[7px] text-sm leading-7 wrap-anywhere">
      {parts.map(({ text, mark }, index) => {
        const before = parts[index - 1]
        const Chip = mark === "removed" ? "del" : "ins"
        // Real spaces, which go away where a line ends: 4 wide between what was and what is now, 8 beside anything else.
        const replaced = before?.mark === "removed" && mark === "added"
        const apart = before && text.trim() && ((before.mark && mark) || /\s$/.test(before.text) || /^\s/.test(text))
        const space = replaced ? <span> </span> : apart ? <span className="[word-spacing:4px]"> </span> : null
        return (
          <React.Fragment key={index}>
            {space}
            {mark ? (
              <Chip className={cn("rounded-sm box-decoration-clone px-[7px] pt-[3px] pb-1", before && !space && "ml-0.5", CHIP[mark])}>
                <Said mark={mark} />
                {text.trim()}
              </Chip>
            ) : (
              text.trim()
            )}
          </React.Fragment>
        )
      })}
      {more > 0 && !long ? <span className="text-muted-foreground"> {more} more</span> : null}
    </p>
  )
  return more > 0 && long ? (
    <>
      {words}
      <p className="mt-1.5 text-[12px] leading-4 text-muted-foreground">{more} more</p>
    </>
  ) : (
    words
  )
}

/** A line of the box, 30 high, with a hairline over every one but the first. */
const ROW = "flex min-h-[30px] min-w-0 items-center border-line-subtle not-first:min-h-[31px] not-first:border-t"

function MarkedRow({ mark, className, children, ...props }: React.ComponentProps<"div"> & { mark?: ChangeMark }) {
  return (
    <div className={cn(ROW, mark && [GROUND[mark], "border-[color-mix(in_oklab,var(--ground),var(--sign)_12%)] bg-(--ground)"], className)} onPointerEnter={showCutText} {...props}>
      <span aria-hidden className="w-[38px] shrink-0 text-center text-xs font-semibold text-(--sign)">
        {mark ? SIGN[mark] : null}
      </span>
      {children}
    </div>
  )
}

function Lines({ lines, code = false, more }: { lines: readonly ChangedLine[]; code?: boolean; more: number }) {
  return (
    <>
      <div role="list">
        {lines.map(({ text, mark, heading }, index) => (
          <MarkedRow key={index} role="listitem" mark={mark} className="pr-3.5">
            <Said mark={mark} />
            <span {...CUT} className={cn("min-w-0 flex-1 truncate", code ? "font-mono text-[12px] leading-5 [tab-size:2] whitespace-pre" : "text-sm", heading && "font-semibold")}>
              {text}
            </span>
          </MarkedRow>
        ))}
      </div>
      <More count={more} className="pl-[38px]" />
    </>
  )
}

/**
 * The cells of one row. The first column is what the row is called, so it is wider. Every row has the same
 * widths, and the columns with no room left go to a second line. The two first ones always have room: a
 * caller has what changed in the second.
 */
const CELLS = "flex h-[30px] min-w-0 flex-1 flex-wrap overflow-clip border-inherit [&>*]:flex [&>*]:h-[30px] [&>*]:min-w-0 [&>*]:grow-2 [&>*]:basis-[min(110px,30%)] [&>*]:items-center [&>*]:border-inherit [&>*]:px-3.5 [&>*:first-child]:grow [&>*:first-child]:basis-[min(170px,45%)] [&>*:first-child]:pl-0 [&>*:not(:first-child)]:border-l"

function Cell({ cell }: { cell: ChangedCell }) {
  if (typeof cell === "string") {
    return (
      <span {...CUT} className="min-w-0 truncate">
        {cell}
      </span>
    )
  }
  return (
    // From the bottom up, so when there isn't room for both, what it says now is on the first line.
    <span {...ONE_LINE} className="flex h-[30px] min-w-0 flex-1 flex-wrap-reverse content-end gap-x-1 overflow-clip">
      {(["removed", "added"] as const).map((mark) => {
        const text = mark === "removed" ? cell.before : cell.after
        const Chip = mark === "removed" ? "del" : "ins"
        return text.trim() === "" ? null : (
          <Chip key={mark} {...CUT} className={cn("my-[5px] max-w-full truncate rounded-sm px-1.5", CHIP[mark])}>
            <Said mark={mark} />
            {text}
          </Chip>
        )
      })}
    </span>
  )
}

function Rows({ rows, header, more }: { rows: readonly ChangedRow[]; header?: readonly string[]; more: number }) {
  // A row in a file can be shorter than its header. With empty cells at its end the columns still line up.
  const columns = Math.max(header?.length ?? 0, ...rows.map(({ cells }) => cells.length))
  const whole = <T,>(cells: readonly T[]): readonly (T | string)[] => [...cells, ...Array<string>(columns - cells.length).fill("")]
  return (
    <>
      <div role="table">
        {header ? (
          <MarkedRow role="row" className="bg-muted">
            <div {...ONE_LINE} className={CELLS}>
              {whole(header).map((name, index) => (
                <div key={index} role="columnheader" className="text-[12px] leading-4 text-muted-foreground">
                  <Cell cell={name} />
                </div>
              ))}
            </div>
          </MarkedRow>
        ) : null}
        {rows.map(({ cells, mark }, index) => (
          <MarkedRow key={index} role="row" mark={mark}>
            <div {...ONE_LINE} className={CELLS}>
              {whole(cells).map((cell, at) => (
                <div key={at} role="cell" className="text-sm">
                  {at === 0 ? <Said mark={mark} /> : null}
                  <Cell cell={cell} />
                </div>
              ))}
            </div>
          </MarkedRow>
        ))}
      </div>
      <More count={more} className="pl-[38px]" />
    </>
  )
}

function Files({ names, more }: { names: readonly (string | ChangedFile)[]; more: number }) {
  return (
    <>
      <div role="list">
        {names.map((file, index) => {
          const { name, added, removed }: ChangedFile = typeof file === "string" ? { name: file } : file
          return (
            // By its place: two folders may each have an index.ts.
            <div key={index} role="listitem" onPointerEnter={showCutText} className={cn(ROW, "gap-1 px-3.5 text-sm")}>
              <span {...CUT} className="mr-1.5 min-w-0 flex-1 truncate">
                {thingName(name)}
              </span>
              {added ? (
                <Tag tone="green" label={linesSaid(added, "added")}>
                  {`${SIGN.added}${lineCount(added)}`}
                </Tag>
              ) : null}
              {removed ? (
                <Tag tone="red" label={linesSaid(removed, "removed")}>
                  {`${SIGN.removed}${lineCount(removed)}`}
                </Tag>
              ) : null}
            </div>
          )
        })}
      </div>
      <More count={more} className="pl-3.5" />
    </>
  )
}

/** What is left out, under what is shown. */
const More = ({ count, className }: { count: number; className: string }) => (count > 0 ? <div className={cn(ROW, "text-[12px] leading-4 text-muted-foreground", className)}>{count} more</div> : null)

/** A word on a picture, on one line. */
const Label = ({ className, children }: { className: string; children: React.ReactNode }) => (
  <span {...CUT} className={cn("absolute max-w-[calc(100%-20px)] truncate rounded-sm bg-card px-2 text-[12px] leading-[22px] font-medium shadow-[0_0_0_1px_var(--line-subtle)]", className)}>
    {children}
  </span>
)

function Pair({ before, after, height = 124, labels = ["Before", "After"], more }: Omit<Extract<ChangePictureContent, { kind: "pair" }>, "kind"> & { more: number }) {
  const halves = [
    { side: "before", label: labels[0], picture: before },
    { side: "after", label: labels[1], picture: after },
  ].filter(({ picture }) => picture)
  return (
    <div className="relative flex gap-0.5 overflow-hidden rounded-[inherit]" style={{ height }}>
      {halves.length === 0 ? <div className="flex-1 bg-canvas" /> : null}
      {halves.map(({ side, label, picture }) => (
        <div
          key={side}
          onPointerEnter={showCutText}
          className="relative flex min-w-0 flex-1 items-center justify-center overflow-hidden bg-canvas [&>img]:max-h-full [&>img]:max-w-full [&>img]:object-contain"
        >
          {picture}
          <Label className="top-2.5 left-2.5">{label}</Label>
        </div>
      ))}
      {more > 0 ? <Label className="right-2.5 bottom-2.5">{more} more</Label> : null}
    </div>
  )
}

/** What is drawn for each kind, and how many of its lines don't fit. */
function draw(content: ChangePictureContent, more: number): React.ReactNode {
  switch (content.kind) {
    case "words":
      return <Words parts={"parts" in content ? content.parts : wordsBetween(content.before, content.after)} more={more} />
    case "lines":
      return <Lines lines={content.lines.slice(0, MOST)} code={content.code} more={more + Math.max(0, content.lines.length - MOST)} />
    case "rows":
      return <Rows rows={content.rows.slice(0, MOST)} header={content.header} more={more + Math.max(0, content.rows.length - MOST)} />
    case "files":
      return <Files names={content.names.slice(0, MOST)} more={more + Math.max(0, content.names.length - MOST)} />
    case "pair":
      return <Pair {...content} more={more} />
  }
}

/**
 * A change at a glance, under the line that says who made it: the changed words of a line, new and
 * removed lines, rows of a sheet, two pictures side by side, or the files. It draws at most five of them.
 * `more` is how many the caller left out already, and what is cut here is added to it. `pointed` is the
 * ring of a thing you ask about.
 *
 * It reads no files and knows nothing about them. The web app's `features/changes` makes its content.
 */
function ChangePicture({ more = 0, pointed = false, className, ...content }: ChangePictureContent & { more?: number; pointed?: boolean; className?: string }) {
  const { kind } = content
  const boxed = kind === "lines" || kind === "rows" || kind === "files"
  return (
    <div
      data-slot="change-picture"
      data-kind={kind}
      data-pointed={pointed ? "" : undefined}
      className={cn("relative min-w-0 text-left text-foreground", boxed && "overflow-hidden rounded-xl border border-line-raised bg-card", boxed && pointed && pointedRing, kind === "pair" && "rounded-xl", className)}
    >
      {draw(content, more)}
      {/* Words have no edge of their own. Pictures lie over a ring on theirs, and can have its color: a line of the page is between the two. */}
      {pointed && !boxed ? (
        <span aria-hidden className={cn("pointer-events-none absolute", kind === "pair" ? "inset-0 rounded-[inherit] shadow-[inset_0_0_0_3px_var(--background)]" : "-inset-x-2 -inset-y-1 rounded-md", pointedRing)} />
      ) : null}
    </div>
  )
}

export { ChangePicture }
export type { ChangedCell, ChangedFile, ChangedLine, ChangedRow, ChangedWords, ChangeMark, ChangePictureContent }
