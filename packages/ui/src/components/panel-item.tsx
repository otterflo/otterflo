"use client"

import * as React from "react"
import { cn } from "cn"
import { PinIcon } from "@hugeicons/core-free-icons"

import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { RowFrame, type RowProps } from "@otterflo/ui/components/panel-row"
import { WorkingDots } from "@otterflo/ui/components/working-dots"
import { CUT } from "@otterflo/ui/lib/cut-text"
import { thingName } from "@otterflo/ui/lib/thing-name"

/** What a thing in the panel is about: a file, a folder, who said what last, and how it stands. */
type PanelItemLine = {
  /** Drawn 11 wide: `<ColorIcon name="repo" size={11} />`, or a Hugeicon. */
  icon?: PartIcon
  /** In the icon's place, for a line that is somebody's words: `<Face size={14} … />`. */
  face?: React.ReactNode
  text?: string
  /** `Tag size="row"`s. Never cut. */
  tags?: React.ReactNode
}

/**
 * A row of the side panel with two lines: a chat, a card in the Inbox, a routine. 48 high. Its title
 * starts under the name of its section, and in a list of faces 28 in, behind its own. Like every row of
 * the panel it is one link or one button (`render`, `onClick`), and `menu` shows over the time.
 *
 * Without a `line` the title stands in the middle. While the line loads pass `line={{}}`, which keeps its
 * room. When the panel gets narrow the tags with an icon keep only the icon, then the time goes, then
 * the line's words; screen readers still hear them all.
 */
function PanelItem({
  face,
  title,
  time,
  working = false,
  unread = false,
  pinned = false,
  muted = false,
  line,
  endIcon,
  className,
  ...props
}: Omit<RowProps, "title"> & {
  /** 20 wide, at the left edge: `<Face size={20} … />`, an `OtterFace`. For a list whose rows all have one: the others would start elsewhere. */
  face?: React.ReactNode
  title: string
  /** "8:41 AM", "Fri" (`rowTime`). */
  time?: string
  /** An agent is working on it, shown in the time's place; words say more ("Otterflo is writing this"). */
  working?: boolean | string
  /** Something in it is new to the reader. */
  unread?: boolean
  pinned?: boolean
  /** It rests, such as a paused routine: the title is quiet. */
  muted?: boolean
  line?: PanelItemLine
  /** At the right end of the second line, 11 wide: the icon of its team folder, or of several. */
  endIcon?: React.ReactNode
}) {
  const two = Boolean(line || endIcon)
  return (
    <RowFrame
      data-slot="panel-item"
      name={thingName(title)}
      labelClassName={cn(muted && "text-muted-foreground")}
      lead={
        <>
          {unread ? <span className="sr-only">New, </span> : null}
          {face ? <span className="absolute inset-y-0 left-1 flex w-5 items-center justify-center">{face}</span> : null}
        </>
      }
      trailing={
        unread || pinned || working || time ? (
          <>
            {unread ? <span aria-hidden data-slot="unread" className="size-[7px] rounded-full bg-primary" /> : null}
            {pinned ? (
              <>
                <IconSlot icon={PinIcon} size={12} className="text-muted-foreground" />
                <span className="sr-only">Pinned</span>
              </>
            ) : null}
            {working ? (
              <WorkingDots label={typeof working === "string" ? working : undefined} />
            ) : time ? (
              <span className="text-[10px] leading-3.5 text-muted-foreground @max-[230px]/panel:sr-only">{time}</span>
            ) : null}
          </>
        ) : null
      }
      below={
        two ? (
          <span data-slot="panel-item-line" className="flex min-h-3.5 items-center gap-2">
            <span className="flex min-w-0 flex-1 items-center gap-[5px]">
              {line?.face}
              {line?.icon ? <IconSlot icon={line.icon} size={11} className="text-muted-foreground" /> : null}
              {line?.text ? (
                <span {...CUT} className="min-w-0 truncate text-[10px] leading-3.5 text-muted-foreground @max-[210px]/panel:sr-only">
                  {line.text}
                </span>
              ) : null}
              {line?.tags}
            </span>
            {endIcon ? <span className="flex h-3.5 shrink-0 items-center gap-2">{endIcon}</span> : null}
          </span>
        ) : null
      }
      className={cn(
        "min-h-12 rounded-[9px] pointer-coarse:min-h-12 [--row-gap:8px]",
        face ? "pl-7" : "pl-1.5",
        // The menu stands where the time was, on the title's line and not between the two.
        two && "not-pointer-coarse:[&_[data-slot=row-menu]]:top-[7px] not-pointer-coarse:[&_[data-slot=row-menu]]:bottom-auto not-pointer-coarse:[&_[data-slot=row-menu]]:h-5",
        // A face without a picture is as gray as a selected row, so there it is a step darker.
        props.selected && "[--face-foreground:color-mix(in_oklab,var(--muted-foreground),var(--foreground)_35%)] [--face:color-mix(in_oklab,var(--row-picked),var(--muted-foreground)_17%)]",
        className
      )}
      {...props}
    />
  )
}

export { PanelItem }
export type { PanelItemLine }
