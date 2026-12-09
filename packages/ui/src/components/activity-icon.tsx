import * as React from "react"
import { cn } from "cn"
import type { IconSvgElement } from "@hugeicons/react"
import {
  ACTIVITY_ICON_DOT_SCALE,
  ACTIVITY_ICON_STROKE,
  ACTIVITY_ICONS,
  type ActivityIconName,
  type ActivityIconWeight,
} from "@otterflo/ui/lib/activity-icons"

/*
 * One of Otterflo's own left-bar icons (lib/activity-icons.ts) in `currentColor`. Regular (1.5
 * stroke) everywhere, Bold (2.1) at 16px. `open` is the open activity's look from the Paper
 * board: the outline filled with a light tint of the same color (10% of it), strokes unchanged,
 * so the open item reads at a glance without changing shape or weight.
 */

const OPEN_FILL = "color-mix(in oklab, currentColor 10%, transparent)"

function ActivityIcon({
  icon,
  weight = "regular",
  open = false,
  size = 24,
  strokeScale = 1,
  className,
  ...props
}: Omit<React.ComponentProps<"svg">, "children"> & {
  /** A name from the set, or the icon's own shape. */
  icon: ActivityIconName | IconSvgElement
  weight?: ActivityIconWeight
  /** The open activity: the tint fill. */
  open?: boolean
  size?: number
  /**
   * Thickens strokes and dots alike, for an icon drawn small as an item's mark (a design's palette
   * at 16px beside Hugeicons rows): the weight's lines would read thin there.
   */
  strokeScale?: number
}) {
  const shape = typeof icon === "string" ? ACTIVITY_ICONS[icon] : icon
  const stroke = ACTIVITY_ICON_STROKE[weight] * strokeScale
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      data-slot="activity-icon"
      data-open={open ? "" : undefined}
      className={cn("shrink-0", className)}
      {...props}
    >
      {shape.map(([tag, attrs]) => {
        const { key, "data-body": body, "data-dot": dot, ...rest } = attrs
        const width = dot !== undefined ? Math.round(Number(dot) * ACTIVITY_ICON_DOT_SCALE[weight] * strokeScale * 100) / 100 : stroke
        return React.createElement(tag, {
          ...rest,
          key: String(key),
          strokeWidth: width,
          fill: body && open ? OPEN_FILL : undefined,
        })
      })}
    </svg>
  )
}

export { ActivityIcon }
