"use client"

import type * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cn } from "cn"

import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { pointedRing } from "@otterflo/ui/components/pointed"
import { CUT, ONE_LINE, showCutText } from "@otterflo/ui/lib/cut-text"
import { thingName } from "@otterflo/ui/lib/thing-name"

/** What makes way for the card's ···. It keeps its room, so nothing moves. On a touch screen the two stand side by side. */
const UNDER_MENU =
  "group-hover/thing:opacity-0 group-has-[:focus-visible]/thing:opacity-0 group-has-[[aria-expanded=true]]/thing:opacity-0 pointer-coarse:opacity-100!"

/**
 * A thing named in a chat: a file, a design, a routine, a task. An icon, its name, a quiet `note` and its
 * tags, 46 high. With a `picture` it is taller and the note goes under the name, with the icon. It is a
 * link with `render`, a button with `onClick`, and otherwise just says what it is. Its `menu` lies over
 * the end of it and beside its link, so a click there never opens the thing.
 */
function ThingCard({
  icon,
  picture,
  title,
  note,
  tags,
  menu,
  pointed = false,
  className,
  render,
  ...props
}: Omit<useRender.ComponentProps<"button">, "title" | "children"> & {
  icon?: PartIcon
  /** A small picture of the thing, 64 × 64: an `img` or a preview, which fills the square. */
  picture?: React.ReactNode
  title: string
  /** Where it is, or when it runs: "Development", "Mondays at 9:00 AM". Without room for it beside the whole title it is only in the tooltip, and still read aloud. */
  note?: React.ReactNode
  /** `Tag`s, or the web app's `ChangeTags`. Never cut. */
  tags?: React.ReactNode
  /** ···, as a `DropdownMenu` on a `RowButton`: "See what changed", "Undo just this". It shows on hover, on keyboard focus and while it is open, and always on a touch screen. */
  menu?: React.ReactNode
  pointed?: boolean
}) {
  const leads = Boolean(render || props.onClick)
  const end = menu && tags ? <span className={cn("flex min-w-6 shrink-0 items-center justify-end [gap:inherit]", UNDER_MENU)}>{tags}</span> : tags
  const name = (
    <span {...CUT} className="min-w-0 flex-auto truncate font-medium text-foreground">
      {thingName(title)}
    </span>
  )
  const card = useRender({
    defaultTagName: "div",
    render: render ?? (leads ? <button type="button" /> : undefined),
    props: mergeProps<"button">(
      {
        className: cn(
          "flex w-full min-w-0 items-center rounded-lg border border-line-raised text-left text-sm outline-none",
          picture ? "min-h-[82px] gap-3 py-2 pr-3 pl-2" : "min-h-[46px] gap-2.5 px-3 py-1.5",
          leads && [
            "cursor-default transition-colors hover:bg-accent focus-visible:border-border-focus focus-visible:bg-accent active:bg-secondary-hover data-popup-open:bg-accent disabled:pointer-events-none disabled:opacity-50",
            // As in a row, a gray tag stays apart from that ground.
            "hover:[--chip:var(--secondary-hover)] focus-visible:[--chip:var(--secondary-hover)] data-popup-open:[--chip:var(--secondary-hover)]",
          ],
          menu && "group-hover/thing:bg-accent group-has-[:focus-visible]/thing:bg-accent group-has-[[aria-expanded=true]]/thing:bg-accent pointer-coarse:pr-12",
          pointed && pointedRing,
          !menu && className
        ),
        onPointerEnter: showCutText,
        children: picture ? (
          <>
            <span
              data-slot="thing-card-picture"
              className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-muted [&>img]:size-full [&>img]:object-cover"
            >
              {picture}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex min-w-0">{name}</span>
              {note ? (
                <span className="flex min-w-0 items-center gap-[5px] text-xs text-muted-foreground">
                  {icon ? <IconSlot icon={icon} size={14} /> : null}
                  <span {...CUT} className="min-w-0 truncate">
                    {note}
                  </span>
                </span>
              ) : null}
            </span>
            {end}
          </>
        ) : (
          <>
            {icon ? <IconSlot icon={icon} className="text-muted-foreground" /> : null}
            {note ? (
              // It gives way before the title does: with less than 48px left for it, it wraps to a second line, which doesn't show.
              <span {...ONE_LINE} className="flex h-lh min-w-0 flex-1 flex-wrap gap-x-2.5 overflow-clip">
                <span {...CUT} className="max-w-full truncate font-medium text-foreground">
                  {thingName(title)}
                </span>
                <span {...CUT} className="min-w-12 flex-1 basis-12 truncate text-right text-muted-foreground">
                  {note}
                </span>
              </span>
            ) : (
              name
            )}
            {end}
          </>
        ),
      },
      props
    ),
    state: { slot: "thing-card", pointed },
  })
  if (!menu) return card
  return (
    // Its width and its place are the frame's, or the menu would stand beside a narrower card.
    <div data-slot="thing-card-frame" className={cn("group/thing relative w-full min-w-0", className)}>
      {card}
      <span
        data-slot="thing-card-menu"
        className={cn(
          "pointer-events-none absolute inset-y-px right-px flex items-center rounded-r-lg pr-2.5 opacity-0 group-hover/thing:pointer-events-auto group-hover/thing:opacity-100 group-has-[:focus-visible]/thing:pointer-events-auto group-has-[:focus-visible]/thing:opacity-100 has-[[aria-expanded=true]]:pointer-events-auto has-[[aria-expanded=true]]:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:bg-none pointer-coarse:pr-2 pointer-coarse:opacity-100 [&_button]:size-6 pointer-coarse:[&_button]:size-8",
          // With no tags to make way for it, the end of the note fades out under it.
          !tags && "bg-[linear-gradient(to_right,transparent,var(--accent)_12px)] pl-4 forced-colors:bg-[Canvas]"
        )}
      >
        {menu}
      </span>
    </div>
  )
}

export { ThingCard }
