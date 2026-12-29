import type * as React from "react"
import { cn } from "cn"

import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { CUT } from "@otterflo/ui/lib/cut-text"

/**
 * - `green`: it worked. Added, merged, sent.
 * - `red`: it is gone or it failed. Removed, didn't work.
 * - `blue`: it changed.
 * - `amber`: it waits for the person reading, and nothing else.
 * - `gray`: a state with nothing to do about it. In review, paused.
 */
type TagTone = "green" | "red" | "blue" | "amber" | "gray"

const TONES: Record<TagTone, string> = {
  green: "bg-tag-green text-tag-green-foreground",
  red: "bg-tag-red text-tag-red-foreground",
  blue: "bg-tag-blue text-tag-blue-foreground",
  amber: "bg-tag-amber text-tag-amber-foreground",
  gray: "bg-chip text-chip-foreground",
}

/**
 * A status: a word or a count on its own soft color, so it reads apart from the text beside it.
 * `row` is for a second line in the side panel, `page` for everything else. It is never cut. In a
 * side panel under 260px wide (`@container/panel`), a `row` tag with an icon shows only the icon;
 * screen readers and the row's tooltip keep the words. Without one it stays whole. On a touch
 * screen that starts at 340px: a row's ··· always stands beside the tag there, and the name needs
 * the room more.
 */
function Tag({
  tone,
  size = "page",
  icon,
  label,
  className,
  children,
  ...props
}: React.ComponentProps<"span"> & {
  tone: TagTone
  size?: "row" | "page"
  icon?: PartIcon
  /** What a screen reader hears where the sign alone doesn't say it: "64 lines added" for `+64`. */
  label?: string
}) {
  const row = size === "row"
  const narrow = row && Boolean(icon)
  return (
    <span
      data-slot="tag"
      data-tone={tone}
      data-size={size}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap",
        row ? "min-h-3.5 rounded-[4px] px-[5px] text-[10px] leading-3.5" : "min-h-5 gap-1 rounded-sm px-1.5 text-[12px] leading-4",
        narrow && "@max-[260px]/panel:px-0.5 pointer-coarse:@max-[340px]/panel:px-0.5",
        TONES[tone],
        className
      )}
      {...props}
    >
      {icon ? <IconSlot icon={icon} size={row ? 10 : 12} className={cn(row && "hidden @max-[260px]/panel:flex pointer-coarse:@max-[340px]/panel:flex")} /> : null}
      <span {...CUT} aria-hidden={label ? true : undefined} className={cn(narrow && "@max-[260px]/panel:sr-only pointer-coarse:@max-[340px]/panel:sr-only")}>
        {children}
      </span>
      {label ? <span className="sr-only">{label}</span> : null}
    </span>
  )
}

export { Tag }
export type { TagTone }
