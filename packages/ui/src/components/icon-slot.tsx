import * as React from "react"
import { cn } from "cn"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { MoreHorizontalIcon } from "@hugeicons/core-free-icons"

import { ColorIcon } from "@otterflo/ui/components/color-icon"

/**
 * What a shared part takes as its icon: a Hugeicon (`icon={Search01Icon}`), which the part draws at
 * its own size and stroke, a `ColorIcon`, which takes the part's size too unless it has one, or an
 * element that draws itself at that size (a logo, a task's status).
 */
type PartIcon = IconSvgElement | React.ReactNode

const isHugeicon = (icon: PartIcon): icon is IconSvgElement => Array.isArray(icon) && Array.isArray(icon[0])

/** A colorful icon is drawn anew for each size, so one that was made for a row is too large in a smaller slot. */
const sized = (icon: React.ReactNode, size: number) =>
  React.isValidElement<React.ComponentProps<typeof ColorIcon>>(icon) && icon.type === ColorIcon && icon.props.size === undefined ? React.cloneElement(icon, { size }) : icon

/**
 * A line stays about a pixel thick when the icon gets smaller (lib/icons.ts). The three dots of ···
 * are small rings, which a line of that size makes heavier than any other icon, so theirs is thin.
 */
const strokeFor = (icon: IconSvgElement, size: number) => (icon === MoreHorizontalIcon ? 1 : size >= 16 ? 1.5 : size >= 14 ? 1.75 : size >= 12 ? 2 : 2.5)

/**
 * The square a part keeps for its icon, so rows with and without one line up. It never clips: a
 * colorful icon reaches a little past it on purpose. Parts with an `icon` prop draw it themselves.
 */
function IconSlot({ icon, size = 16, className, style, ...props }: Omit<React.ComponentProps<"span">, "children"> & { icon?: PartIcon; /** The side in pixels. */ size?: number }) {
  return (
    <span
      data-slot="icon-slot"
      className={cn(
        "flex shrink-0 items-center justify-center [&>img:not([class*='size-'])]:size-full [&>svg:not([data-slot],[class*='size-'])]:size-full",
        className
      )}
      style={{ width: size, height: size, ...style }}
      {...props}
    >
      {isHugeicon(icon) ? <HugeiconsIcon icon={icon} strokeWidth={strokeFor(icon, size)} aria-hidden /> : sized(icon, size)}
    </span>
  )
}

export { IconSlot }
export type { PartIcon }
