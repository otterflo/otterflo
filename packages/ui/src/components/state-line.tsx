"use client"

import * as React from "react"
import { cn } from "cn"
import { Cancel01Icon, MinusSignIcon, Tick02Icon } from "@hugeicons/core-free-icons"

import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { OpenChevron } from "@otterflo/ui/components/open-row"
import { PageRow, type PageRowProps } from "@otterflo/ui/components/page-row"
import { Spinner } from "@otterflo/ui/components/spinner"
import { splitAria } from "@otterflo/ui/lib/split-aria"

/** How it went. `quiet`: nothing to say about it, such as checks that couldn't be read. */
type StateMark = "ok" | "fail" | "running" | "quiet"

const sign = (icon: PartIcon) => <IconSlot icon={icon} size={14} className="[&_path]:stroke-[2.4]" />

const MARKS: Record<StateMark, { says?: string; className: string; sign: React.ReactNode }> = {
  ok: { says: "Done", className: "bg-tag-green text-tag-green-foreground", sign: sign(Tick02Icon) },
  fail: { says: "Failed", className: "bg-tag-red text-tag-red-foreground", sign: sign(Cancel01Icon) },
  running: { says: "Running", className: "bg-chip text-chip-foreground", sign: <Spinner variant="current" role={undefined} aria-label={undefined} aria-hidden className="size-3.5" /> },
  quiet: { className: "bg-chip text-chip-foreground", sign: sign(MinusSignIcon) },
}

/**
 * One line that says how something went: checks, a routine's result, a reviewer. 32 high, with a round
 * mark whose sign says as much as its color does. `running` is a check or a build at work, not an agent,
 * so it isn't the halftone. With `onToggle` the line opens what is behind it, and with `render` or
 * `onClick` it leads to the thing it is about.
 */
function StateLine({
  mark,
  icon,
  text,
  tags,
  time,
  open = false,
  onToggle,
  onClick,
  className,
  children,
  ...props
}: Omit<PageRowProps, "pointed"> & {
  mark: StateMark
  /** In place of the sign of a `quiet` line that is about a thing: comments, the task it came from. */
  icon?: PartIcon
  /** "All 6 checks passed". */
  text: string
  /** `Tag`s, before the time. */
  tags?: React.ReactNode
  time?: string
  open?: boolean
  onToggle?: () => void
  children?: React.ReactNode
}) {
  const content = React.useId()
  const { says, sign, className: ground } = MARKS[mark]
  const { box, control } = splitAria(props)
  return (
    <div data-slot="state-line" data-mark={mark} className={className} {...box}>
      <PageRow
        lead={
          <span className={cn("flex size-6 items-center justify-center rounded-full", ground)}>
            {mark === "quiet" && icon ? <IconSlot icon={icon} size={14} /> : sign}
            {says ? <span className="sr-only">{says}</span> : null}
          </span>
        }
        leadSpeaks={Boolean(says)}
        title={text}
        titleClassName="leading-[22px]"
        side={
          tags || time ? (
            <>
              {tags}
              {time ? <div className="text-xs whitespace-nowrap text-muted-foreground">{time}</div> : null}
            </>
          ) : null
        }
        end={onToggle ? <OpenChevron open={open} /> : null}
        onClick={onToggle ?? onClick}
        aria-expanded={onToggle ? open : undefined}
        aria-controls={onToggle && open && children ? content : undefined}
        className="min-h-8 gap-2.5"
        {...control}
      />
      {open && children ? (
        <div id={content} data-slot="state-line-content" className="pt-1 pr-1 pb-2 pl-[38px]">
          {children}
        </div>
      ) : null}
    </div>
  )
}

export { StateLine }
export type { StateMark }
