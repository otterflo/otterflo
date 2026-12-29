import * as React from "react"
import { cn } from "cn"
import { COLOR_ICONS, type ColorIconName } from "@otterflo/ui/lib/color-icons"
import { paint } from "@otterflo/ui/lib/color-pair"
import { cropBox, cropFor, slotOf } from "@otterflo/ui/lib/icon-crop"

/*
 * One of Otterflo's colorful icons (lib/color-icons.ts). It draws light and dark by itself, so it
 * takes no color from the text around it.
 *
 * A drawing is 32 units wide with air around it, and only the middle of it fills the slot. In a
 * row the icon reaches a little past its slot, as designed: the svg overflows on purpose, and
 * nothing right around it may clip it.
 */

// The shapes never change, so each drawing's elements are made once and shared by every copy.
const shapes = new Map<ColorIconName, React.ReactNode>()

function shapesOf(name: ColorIconName): React.ReactNode {
  let drawn = shapes.get(name)
  if (!drawn) {
    const icon = COLOR_ICONS[name]
    drawn = icon.shapes.map(([tag, { fill, stroke, ...attributes }], index) =>
      React.createElement(tag, {
        key: index,
        ...attributes,
        ...paint({
          fill: fill === undefined ? undefined : icon.colors[fill],
          stroke: stroke === undefined ? undefined : icon.colors[stroke],
        }),
      })
    )
    shapes.set(name, drawn)
  }
  return drawn
}

function ColorIcon({
  name,
  size = 16,
  crop,
  label,
  className,
  style,
  ...props
}: Omit<React.ComponentProps<"svg">, "children" | "name"> & {
  name: ColorIconName
  /** The slot's side in pixels. A size class (`size-3.5`) wins over it. */
  size?: number
  /** How many of the drawing's 32 units fill the slot, when its size shouldn't say: fewer draws it larger. */
  crop?: number
  /** For screen readers; decorative when left out. */
  label?: string
}) {
  const slot = slotOf(className) ?? size
  return (
    <svg
      viewBox={cropBox(32, crop ?? cropFor(slot))}
      fill="none"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-slot="color-icon"
      data-name={name}
      className={cn("shrink-0 overflow-visible", className)}
      // Inline, so that a parent's rule for the icons in it (`[&_svg]:size-4`) can't change the size
      // without the crop.
      style={{ width: slot, height: slot, ...style }}
      {...props}
    >
      {shapesOf(name)}
    </svg>
  )
}

export { ColorIcon }
