"use client"

import * as React from "react"
import { cn } from "cn"
import { ArrowDown01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons"

import { AskButton } from "@otterflo/ui/components/ask-button"
import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { PageRow, RowRing, type PageRowProps, type RowNote } from "@otterflo/ui/components/page-row"
import { splitAria } from "@otterflo/ui/lib/split-aria"
import { thingName } from "@otterflo/ui/lib/thing-name"

/** At the end of what opens in place. */
function OpenChevron({ open }: { open: boolean }) {
  return <IconSlot icon={open ? ArrowDown01Icon : ArrowRight01Icon} className="text-muted-foreground" />
}

/**
 * A row that opens in place: a changed file, a version. 56 high with the line under it, and what it holds
 * comes between the two. That is only there while the row is open, so a long list draws little. A click
 * anywhere on the row opens and closes it. "Ask about this" is for the row and what it holds, and so is
 * the ring.
 */
function OpenRow({
  title,
  file,
  icon,
  note,
  tags,
  time,
  open,
  onToggle,
  pointed = false,
  onAsk,
  className,
  children,
  ...props
}: Omit<PageRowProps, "render" | "onClick"> & {
  title: string
  /** The title is a file's name: without room for all of it, it keeps its end. */
  file?: boolean
  /** Before the note, drawn 14 wide. */
  icon?: PartIcon
  /** "customer-list.tsx", or several facts with a dot between them. */
  note?: RowNote
  /** `Tag`s, or the web app's `ChangeTags`. */
  tags?: React.ReactNode
  time?: string
  open: boolean
  onToggle: () => void
  onAsk?: () => void
  /** What it holds. */
  children?: React.ReactNode
}) {
  const content = React.useId()
  const { box, control } = splitAria(props)
  return (
    <div data-slot="open-row" data-open={open ? "" : undefined} data-pointed={pointed ? "" : undefined} className={cn("relative border-b border-line-subtle data-popup-open:*:data-[slot=page-row]:[--chip:var(--secondary-hover)] data-popup-open:*:data-[slot=page-row]:[--row:var(--accent)]", className)} {...box}>
      <PageRow
        title={thingName(title)}
        file={file}
        titleClassName="leading-[22px]"
        icon={icon}
        note={note}
        buttons={onAsk ? <AskButton place="line" onAsk={onAsk} /> : null}
        buttonsAt="before"
        side={
          tags || time ? (
            <>
              {tags ? <div className="flex items-center gap-1 empty:hidden">{tags}</div> : null}
              {time ? <div className="text-[12px] leading-4 whitespace-nowrap text-muted-foreground">{time}</div> : null}
            </>
          ) : null
        }
        end={<OpenChevron open={open} />}
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={open && children ? content : undefined}
        className="min-h-[55px] gap-2.5 pointer-coarse:min-h-[55px]"
        {...control}
      />
      {open && children ? (
        <div id={content} data-slot="open-row-content" className="px-1 pt-1 pb-4">
          {children}
        </div>
      ) : null}
      {pointed ? <RowRing /> : null}
    </div>
  )
}

export { OpenChevron, OpenRow }
