"use client"

import * as React from "react"
import { useRender } from "@base-ui/react/use-render"
import { cn } from "cn"

import { FileName } from "@otterflo/ui/components/file-name"
import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { pointedRing } from "@otterflo/ui/components/pointed"
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text"
import { QUIET_LINKS } from "@otterflo/ui/lib/quiet-links"
import { ROW_CHIPS } from "@otterflo/ui/lib/row-chips"
import { splitAria } from "@otterflo/ui/lib/split-aria"

/*
 * What the rows of a page share: a thing with a page of its own (`ListRow`), one that opens in place
 * (`OpenRow`), one line about how something went (`StateLine`), one thing left to do (`SetupRow`).
 *
 * A row is one link or one button: its title, laid over the whole row. Everything else in it that can be
 * pressed (a link in the second line, "Ask about this", ···) lies beside that link and above it, so a
 * click there never opens the row, and ⌘-click, a middle click and a right click are the link's own.
 * Screen readers hear the title as the link's name and the rest of the row after it.
 *
 * The ground under the pointer and the ring reach 8px past the row on both sides, where a page has its
 * margin, so what is in the row lines up with the titles above it.
 */

type PageRowProps = Omit<React.ComponentProps<"div">, "title" | "children" | "onClick" | "onToggle"> & {
  /** Where the row leads, as an element that gets its props: `<Link to="/tasks" />`. */
  render?: useRender.ComponentProps<"button">["render"]
  /** Without `render`, makes the row a button. */
  onClick?: React.MouseEventHandler<HTMLElement>
  /** The ring round the thing you asked about. */
  pointed?: boolean
}

/** What is in the second line of a row: one fact, or several with a dot between them. */
type RowNote = React.ReactNode | readonly React.ReactNode[]

/** The ring of a row, as wide as its ground. */
function RowRing() {
  return <span aria-hidden data-slot="row-ring" className={cn("pointer-events-none absolute inset-y-0 -inset-x-2 rounded-lg", pointedRing)} />
}

/** Shows on hover, on keyboard focus and while a menu in it is open. On a touch screen, where nothing hovers, it is always there. */
const ON_HOVER =
  "pointer-events-none opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-has-[:focus-visible]/row:pointer-events-auto group-has-[:focus-visible]/row:opacity-100 has-[[aria-expanded=true]]:pointer-events-auto has-[[aria-expanded=true]]:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100"

/** Beside a chat the words need the room, so the row's own buttons take it only while they show. */
const ROOM_WHEN_SHOWN =
  "@min-[560px]/page:@max-[860px]/page:pointer-fine:group-[:not(:hover,:has(:focus-visible))]/row:not-has-[[aria-expanded=true]]:w-0"

/** What makes way for the buttons over it. It keeps its room, so nothing moves. */
const UNDER_BUTTONS =
  "group-hover/row:opacity-0 group-has-[:focus-visible]/row:opacity-0 group-has-[[data-slot=row-buttons]_[aria-expanded=true]]/row:opacity-0 pointer-coarse:opacity-100!"

/** For `side`: what in it can be pressed, or says more in a tooltip, lies over the row's own link. */
const OVER_LINK = "[&_:is(a,button,[title],[data-slot=tooltip-trigger])]:relative [&_:is(a,button,[title],[data-slot=tooltip-trigger])]:z-10"

const isThere = (fact: React.ReactNode) => fact !== null && fact !== undefined && typeof fact !== "boolean" && (typeof fact !== "string" || fact.trim() !== "")

const marked = (fact: React.ReactNode, mark: "data-whole" | "data-wide") => React.isValidElement<Record<string, unknown>>(fact) && fact.props[mark] !== undefined

/**
 * The facts of a second line, each read in its own direction. When there is no room the first is cut first: it is
 * what the others are about, and often in the title too. A letter of it stays, in as little room as "File" takes.
 * One in an element with `data-whole` is never cut: a number that people quote. On a phone what comes after it
 * is only read out, for there is no room for more than a dot of it, and so is one with `data-wide` before it.
 */
function Facts({ facts }: { facts: readonly React.ReactNode[] }) {
  const whole = facts.findIndex((fact) => marked(fact, "data-whole"))
  return facts.map((fact, index) => {
    const quiet = marked(fact, "data-wide") || (whole >= 0 && index > whole)
    const dotless = quiet || (index > 0 && marked(facts[index - 1], "data-wide"))
    return (
      <React.Fragment key={index}>
        {index > 0 ? (
          <>
            <span className="sr-only">, </span>
            <span aria-hidden className={cn("size-[3px] shrink-0 rounded-full bg-current opacity-50", dotless && "@max-[460px]/page:hidden")} />
          </>
        ) : null}
        <span
          {...CUT}
          className={cn(
            "min-w-0 truncate has-[>[data-whole]]:shrink-0",
            index === 0 && facts.length > 1 && "min-w-5 shrink-[9999]",
            index === 0 && whole > 0 && "@max-[460px]/page:min-w-0",
            quiet && "@max-[460px]/page:sr-only"
          )}
        >
          {fact}
        </span>
      </React.Fragment>
    )
  })
}

/**
 * The frame of such a row. Everything a caller passes goes to the row's box (a context menu, dragging),
 * except `aria-*`, which goes to the link or button in it.
 */
function PageRow({
  lead,
  leadSpeaks = false,
  title,
  file = false,
  titleClassName,
  icon,
  note,
  actions,
  side,
  buttons,
  buttonsAt = "end",
  end,
  pointed = false,
  render,
  onClick,
  className,
  onPointerEnter,
  ...props
}: PageRowProps & {
  /** Before the words: a picture, a mark. */
  lead?: React.ReactNode
  /** It says something the words don't, so it is read with them. */
  leadSpeaks?: boolean
  title: string
  /** The title is a file's name: without room for all of it, it keeps its end. */
  file?: boolean
  titleClassName?: string
  /** Before the note, 14 wide. */
  icon?: PartIcon
  note?: RowNote
  /** Buttons with words between the note and `side`. Their room is always kept. In a narrow page they stand under the words, and always show. */
  actions?: React.ReactNode
  /** At the right, and read with the title: tags, a place, a time. A link or a tag with a tooltip in it is a control of its own. */
  side?: React.ReactNode
  /** Small buttons: at the end, over the end of `side` (which needs `UNDER_BUTTONS`, and in a narrow page is its first line), or before it. */
  buttons?: React.ReactNode
  buttonsAt?: "end" | "over" | "before"
  /** The last thing in the row: a chevron. */
  end?: React.ReactNode
}) {
  const id = React.useId()
  const { box, control } = splitAria(props)

  const facts = (Array.isArray(note) ? (note as readonly React.ReactNode[]) : [note as React.ReactNode]).filter(isThere)
  const second = Boolean(icon) || facts.length > 0
  const leads = Boolean(render || onClick)
  const heard = [leadSpeaks && lead ? `${id}-lead` : "", second ? `${id}-note` : "", side ? `${id}-side` : ""].filter(Boolean).join(" ")

  const name = useRender({
    defaultTagName: "span",
    render: render ?? (onClick ? <button type="button" /> : undefined),
    props: {
      "data-slot": leads ? "row-control" : undefined,
      "aria-describedby": leads && heard ? heard : undefined,
      "aria-label": file && leads ? title : undefined,
      ...CUT,
      className: cn(
        "block min-h-5 max-w-full truncate text-left text-foreground outline-none",
        titleClassName,
        // Over what only says something, tags too, and under the controls.
        leads && "after:absolute after:inset-y-0 after:-inset-x-2 after:z-1 after:rounded-lg"
      ),
      onClick,
      ...control,
      children: file ? <FileName name={title} /> : title,
    },
  })

  const small = buttons ? (
    <div
      data-slot="row-buttons"
      className={cn(
        "z-10 flex shrink-0 items-center gap-0.5 [&_button]:size-6 pointer-coarse:[&_button]:size-8",
        buttonsAt === "over" ? "absolute inset-y-0 right-0 @max-[560px]/page:bottom-auto @max-[560px]/page:h-5 pointer-coarse:relative pointer-coarse:right-auto" : "relative",
        ON_HOVER
      )}
    >
      {buttons}
    </div>
  ) : null

  const last = side ? (
    <div id={`${id}-side`} data-slot="row-side" className={cn("flex shrink-0 items-center gap-3", OVER_LINK)}>
      {side}
    </div>
  ) : null

  return (
    <div
      data-slot="page-row"
      {...box}
      data-pointed={pointed ? "" : undefined}
      onPointerEnter={(event) => {
        onPointerEnter?.(event)
        showCutText(event)
      }}
      className={cn(
        "group/row relative isolate flex min-w-0 items-center gap-3 px-1 text-left text-[15px] leading-5 [--row:transparent]",
        "before:absolute before:inset-y-0 before:-inset-x-2 before:-z-1 before:rounded-lg before:bg-(--row)",
        leads && [
          // 44 for a finger. A part that is higher says its height for one too, or it would go down to that.
          "hover:[--row:var(--accent)] has-[:focus-visible]:[--row:var(--accent)] has-[[data-popup-open]]:[--row:var(--accent)] data-popup-open:[--row:var(--accent)] has-[[data-slot=row-control]:active]:[--row:var(--selected-row)] pointer-coarse:min-h-11",
          ROW_CHIPS,
        ],
        Boolean(actions) && "@max-[560px]/page:flex-wrap @max-[560px]/page:gap-y-1.5 @max-[560px]/page:pt-2",
        className
      )}
    >
      {lead ? (
        <span id={`${id}-lead`} data-slot="row-lead" className="flex shrink-0 items-center justify-center">
          {lead}
        </span>
      ) : null}
      <div className="min-w-0 flex-1">
        {name}
        {second ? (
          <div
            id={`${id}-note`}
            data-slot="row-note"
            className={cn("flex min-w-0 items-center gap-[5px] text-[12px] leading-4 text-muted-foreground [&_:is(a,button)]:relative [&_:is(a,button)]:z-10", QUIET_LINKS)}
          >
            {icon ? <IconSlot icon={icon} size={14} /> : null}
            <Facts facts={facts} />
          </div>
        ) : null}
      </div>
      {actions ? (
        <div
          data-slot="row-actions"
          className={cn(
            "relative z-10 flex shrink-0 items-center gap-2",
            ON_HOVER,
            ROOM_WHEN_SHOWN,
            "@max-[560px]/page:pointer-events-auto @max-[560px]/page:order-last @max-[560px]/page:basis-full @max-[560px]/page:pb-2 @max-[560px]/page:opacity-100",
            // Under the title, which stands after the picture where there is one.
            Boolean(lead) && "@max-[560px]/page:pl-10 @max-[340px]/page:pl-0",
            "@max-[560px]/page:flex-wrap"
          )}
        >
          {actions}
        </div>
      ) : null}
      {buttonsAt === "before" ? small : null}
      {buttonsAt === "over" && small ? (
        <div className="relative flex shrink-0 items-center gap-3">
          {last}
          {small}
        </div>
      ) : (
        last
      )}
      {buttonsAt === "end" ? small : null}
      {end}
      {pointed ? <RowRing /> : null}
    </div>
  )
}

export { PageRow, RowRing, UNDER_BUTTONS }
export type { PageRowProps, RowNote }
