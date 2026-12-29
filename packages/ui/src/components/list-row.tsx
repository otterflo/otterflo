"use client"

import type * as React from "react"
import { cn } from "cn"

import { AskButton } from "@otterflo/ui/components/ask-button"
import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { PageRow, UNDER_BUTTONS, type PageRowProps, type RowNote } from "@otterflo/ui/components/page-row"
import { WorkingDots } from "@otterflo/ui/components/working-dots"
import { CUT } from "@otterflo/ui/lib/cut-text"
import { thingName } from "@otterflo/ui/lib/thing-name"

/**
 * A row on a page that leads to a thing: what changed, a run, a project. 54 high with the line under it:
 * a picture, the title, a quiet second line, and at the right how it stands, the team folder it is in and
 * when. "Ask about this" and `menu` show over the time.
 *
 * The page is an `@container/page`. Under 700 wide the folder is only its icon, and under 560 the time
 * stands over the tags. The title and the second line are cut, nothing else is.
 *
 * Where a picture stands under each row, as in History, `divided={false}` leaves the line out. For the
 * row's buttons to show while the pointer is on that picture, put `group/row` on what holds the two.
 */
function ListRow({
  title,
  picture,
  icon,
  tags,
  place,
  time,
  working = false,
  divided = true,
  onAsk,
  menu,
  className,
  ...props
}: PageRowProps & {
  /** 28 wide: a `Face`, an `OtterFace`, a `ColorIcon`. With the person's name in the note, `aria-hidden`. */
  picture?: React.ReactNode
  title: string
  /** Before the note, drawn 14 wide: `<ColorIcon name="repo" size={14} />`. */
  icon?: PartIcon
  /** `["acme-app", "Riley Moore"]`: facts, with a dot between them. A link in it works by itself. */
  note?: RowNote
  /** `Tag`s, or the web app's `ChangeTags`. */
  tags?: React.ReactNode
  /** The team folder it is in. The folders of a list stand under each other. */
  place?: { icon?: PartIcon; name: string }
  /** "8:12 AM", "Sun 4:40 PM", "4m 12s". A row with buttons keeps its room also without one. */
  time?: string
  /** An agent is working on it: the dots stand in the picture's place. Words say more ("Otterflo is writing this"). */
  working?: boolean | string
  /** The line under it. Without it the row is 38 high. */
  divided?: boolean
  /** Shows "Ask about this". Put it into `menu` too: on a touch screen only that shows. */
  onAsk?: () => void
  /** Buttons that say what they do, 28 high, between the words and the folder: "Undo just this". Shown like `menu`, their room always kept. */
  actions?: React.ReactNode
  /** ···, as a `DropdownMenu` on a `RowButton`. */
  menu?: React.ReactNode
}) {
  const buttons = Boolean(onAsk || menu)
  // What never ran has no time. Its buttons take the time's room, or its folder would stand beside the others'.
  const end = Boolean(time || (buttons && (tags || place)))
  return (
    <PageRow
      data-slot="list-row"
      lead={
        picture || working ? (
          <span className="flex size-7 items-center justify-center">
            {working ? <WorkingDots size={20} label={typeof working === "string" ? working : undefined} /> : picture}
          </span>
        ) : null
      }
      leadSpeaks={Boolean(working)}
      title={thingName(title)}
      icon={icon}
      side={
        tags || place || time ? (
          // In a narrow page two lines, each on the line of the words beside it.
          <div className="flex items-center gap-3 @max-[560px]/page:flex-col-reverse @max-[560px]/page:items-end @max-[560px]/page:gap-0">
            {tags || place ? (
              <div className="flex items-center gap-3 @max-[560px]/page:h-4 @max-[560px]/page:gap-2">
                {tags ? <div className="flex items-center gap-1 empty:hidden">{tags}</div> : null}
                {place ? (
                  <div className="flex w-32 items-center gap-1.5 text-[12px] leading-4 text-muted-foreground @max-[700px]/page:w-auto">
                    <IconSlot icon={place.icon} size={14} />
                    <span {...CUT} className="min-w-0 truncate @max-[700px]/page:sr-only">
                      {place.name}
                    </span>
                  </div>
                ) : null}
              </div>
            ) : null}
            {end ? (
              // As wide as the longest time, "Wed 10:44 AM", so that tags and folders line up from row to row. In a
              // narrow page as wide as the buttons over it, or they'd reach the end of the title.
              <div data-slot="row-time" className={cn("min-w-[84px] text-right text-[12px] leading-4 whitespace-nowrap text-muted-foreground @max-[560px]/page:h-5 @max-[560px]/page:leading-5", buttons ? ["@max-[560px]/page:min-w-[50px]", UNDER_BUTTONS] : "@max-[560px]/page:min-w-0")}>
                {time}
              </div>
            ) : null}
          </div>
        ) : null
      }
      buttons={
        buttons ? (
          <>
            {onAsk ? <AskButton place="line" onAsk={onAsk} className={cn(Boolean(menu) && "pointer-coarse:hidden")} /> : null}
            {menu}
          </>
        ) : null
      }
      buttonsAt={end ? "over" : "end"}
      className={cn(divided ? "min-h-[54px] border-b border-line-subtle pointer-coarse:min-h-[54px]" : "min-h-[38px] before:-inset-y-1.5", className)}
      {...props}
    />
  )
}

export { ListRow }
