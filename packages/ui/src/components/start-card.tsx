"use client"

import * as React from "react"
import { cn } from "cn"

import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"

/**
 * One of a few first things to ask for, as a picture of what would come out: a page, a design, a sheet.
 * Choosing it puts its words in the message box, and nothing is sent. The chosen one has the main color
 * round its picture. A click on it again is a choice too, so its words can come back after someone
 * changed them.
 *
 * It is as wide as its place. Side by side three of them are 268 each, 18 apart: the ground under the
 * pointer and the keyboard reaches 8px past the card, as a row's does.
 */
function StartCard({
  picture,
  icon,
  title,
  why,
  chosen = false,
  onChoose,
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "title" | "children" | "onClick"> & {
  /** 128 high, and as wide as the card: a drawing with a ground of its own, or on the card's. It only decorates. */
  picture: React.ReactNode
  /** What comes out: `<ColorIcon name="designs" />`. */
  icon?: PartIcon
  /** "Write a help article". It wraps, it is never cut. */
  title: string
  /** Why this one, for you: "With your logo and colors". */
  why?: string
  chosen?: boolean
  onChoose: () => void
}) {
  const id = React.useId()
  return (
    <div
      data-slot="start-card"
      className={cn(
        "group/start relative isolate flex w-full min-w-0 flex-col gap-[9px] [--start-card:transparent] before:absolute before:-inset-2 before:-z-1 before:rounded-[20px] before:bg-(--start-card) hover:[--start-card:var(--accent)] has-[:focus-visible]:[--start-card:var(--accent)] has-[button:active]:[--start-card:var(--selected-row)]",
        // High contrast mode paints over the ground: its line says where the keyboard is, and the picture's edge which one is chosen.
        "forced-colors:has-[:focus-visible]:before:outline-2 forced-colors:has-[:focus-visible]:before:outline-[Highlight]",
        className
      )}
      {...props}
    >
      <div
        aria-hidden
        data-slot="start-card-picture"
        className={cn(
          // The edge lies over the picture, so it can get wider without moving anything in it.
          "relative h-32 w-full overflow-hidden rounded-xl bg-card after:pointer-events-none after:absolute after:inset-0 after:rounded-xl",
          chosen
            ? "after:border-2 after:border-primary group-hover/start:after:border-primary-hover group-has-[:focus-visible]/start:after:border-primary-hover"
            : "after:border after:border-border group-hover/start:after:border-border-focus group-has-[:focus-visible]/start:after:border-border-focus"
        )}
      >
        {picture}
      </div>
      <div className="flex gap-2 px-1">
        {icon ? <IconSlot icon={icon} className="h-5! text-muted-foreground" /> : null}
        <div className="min-w-0 flex-1 wrap-anywhere">
          <button
            type="button"
            dir="auto"
            data-slot="start-card-control"
            aria-pressed={chosen}
            aria-describedby={why ? `${id}-why` : undefined}
            onClick={onChoose}
            className="block w-full cursor-default text-left text-sm font-medium text-foreground outline-none after:absolute after:-inset-2 after:rounded-[20px] forced-colors:outline-none!"
          >
            {title}
          </button>
          {why ? (
            <div id={`${id}-why`} dir="auto" className="text-left text-[12px] leading-[18px] text-muted-foreground">
              {why}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

export { StartCard }
